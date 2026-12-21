// The stage A turn service. It turns one typed or spoken English turn plus the compact meal context into checked,
// proposed changes. The server keeps no copy of the meal: everything it knows arrives in the envelope, and nothing
// it returns is trusted until the phone's dispatcher re-checks it against the current meal (rebase.ts, reduce.ts).
//
// Order of work: validate the envelope and versions, call stage A, Zod-parse the reply, apply the coverage check,
// resolve phrases with policy, mint entity ids into idMap, project the facts into changes, return the response.
import { createHash } from "node:crypto";
import { z } from "zod/v4";
import { DISH_BY_ID, MENU, jainOk, jainVersion, type Dish } from "../../../data/menu";
import { notEnglish } from "../../language";
import { checkQty, closestAlternatives, eligible, isOtherGroup, matchScore, notOnMenuLine, resolvePhrase } from "../policy";
import { isCandidate, type CompactContext } from "../project";
import type { Change } from "../rebase";
import { MENU_VERSION, REGISTRY_VERSION } from "../fresh";
import type { Audience, Constraint, Rule, Source, Task, ViewIntent } from "../types";
import { coverage, normalizeAllergen } from "./coverage";
import { dietAudience, dietCounts, dietTaskOps, heatOp, type DietCounts, type DietNext, type DietRowKey } from "../dietmix";
import { STAGE_A_INSTRUCTION, stageAMessage } from "./prompt";
import { SINGLE_RULES, SINGLE_SYSTEM_TAIL, cleanProgram, rewriteRefs } from "./stageb";
import { CONSTRAINT_TYPES, INTENTS, RULES, changeProblem, readStageA, type StageAChange, type StageAReply } from "./schema";

// ---------- the envelope ----------

/** The three arms of the phase 4 experiment. */
export const COMPOSE_MODES = ["a+b", "a+composer", "single"] as const;
export type ComposeMode = (typeof COMPOSE_MODES)[number];

const id = z.string().min(1).max(80);
const Relation = z.union([
  z.object({ kind: z.literal("root") }),
  z.object({ kind: z.literal("partition"), of: id }),
  z.object({ kind: z.enum(["subset", "intersection"]), of: z.array(id).min(1).max(4) }),
]);
const Context = z.object({
  audiences: z.array(z.object({ id, count: z.number().int().min(0).max(60).nullable(), relation: Relation, rules: z.array(z.enum(RULES)).max(5) })).max(20),
  restrictions: z.array(z.object({ id, subject: z.unknown(), type: z.enum(CONSTRAINT_TYPES), value: z.unknown(), confirmed: z.boolean() })).max(30),
  budgetPaise: z.number().int().min(0).nullable(),
  partyTotal: z.number().int().min(1).max(60).nullable(),
  tasks: z
    .array(
      z.object({
        id,
        audienceIds: z.array(id).max(6),
        purpose: z.enum(["suggest", "compare", "explain"]),
        course: z.string().max(24).nullable(),
        status: z.enum(["open", "clarify", "fulfilled", "deferred", "declined"]),
        shown: z.array(id).max(60),
        visible: z.array(id).max(60).optional(),
        prefs: z.object({ taste: z.string().max(40).optional(), ingredient: z.string().max(40).optional() }).optional(),
        rejected: z.array(id).max(60),
        pendingQuestionId: id.optional(),
      }),
    )
    .max(20),
  hasPending: z.boolean().optional(),
  askingParty: z.boolean().optional(),
  pendingOrders: z.array(z.object({ id, dishId: id })).default([]),
  lastView: z.array(id).max(30),
  draftRoundId: id.nullable(),
  pendingQuestion: z.object({ taskId: id, questionId: id }).nullable(),
  dietMix: z.object({
    id,
    confirmed: z.boolean(),
    rows: z.array(z.enum(["jain", "vegan"])).max(2),
    next: z.object({
      suggest: z.boolean(),
      course: z.string().max(24).nullable(),
      taste: z.string().max(40).optional(),
      ingredient: z.string().max(40).optional(),
      spice: z.enum(["ask", "none", "mild", "medium", "hot"]).nullable(),
    }),
  }).nullable().default(null),
  lines: z
    .array(
      z.object({ lineId: id, dishId: id, qty: z.number().int().min(1).max(40), ver: z.number().int().min(0), audienceIds: z.array(id).max(6), status: z.enum(["proposed", "saved", "held"]), roundId: id }),
    )
    .max(40),
  history: z.array(z.object({ turnId: id, kind: z.string().max(10) })).max(6),
});

export const TurnEnvelope = z.object({
  contractVersion: z.literal(1),
  eventId: z.string().min(8).max(80),
  mealId: id,
  baseRev: z.number().int().min(0),
  seq: z.number().int().min(0),
  menuVersion: z.string().max(40),
  registryVersion: z.string().max(40),
  locale: z.literal("en"),
  input: z.union([
    z.object({ text: z.string().trim().min(1).max(600) }).strict(),
    z.object({ audio: z.literal(true) }).strict(),
    z.object({ action: z.object({ actionId: id, taskId: id.optional(), dishId: id.optional(), qty: z.number().int().optional() }) }).strict(),
  ]),
  correctsTurnId: id.optional(),
  /** Which arm composes the turn. Honoured only on evaluation builds; elsewhere TABLESAY_COMPOSE_MODE decides. */
  compose: z.enum(COMPOSE_MODES).optional(),
  context: Context,
});
export type TurnEnvelope = z.infer<typeof TurnEnvelope>;

// ---------- the response ----------

/** Something the guest has to answer before a change can go in. Pending changes apply only on the guest's tap. */
export type Question =
  | { id: string; kind: "which_dish"; phrase: string; options: string[]; qty: number | null; audienceIds: string[] }
  | { id: string; kind: "missing_dish"; phrase: string; closest: string | null }
  | { id: string; kind: "refused"; phrase: string; dishId: string; problem: string; audienceId: string | null }
  | { id: string; kind: "which_audience"; phrase: string; dishId: string; qty: number; options: string[]; rest?: Change; line: Change }
  | { id: string; kind: "confirm_qty"; dishId: string; said: number; suggest: number; change: Change }
  | { id: string; kind: "which_line"; op: "set_qty" | "step" | "remove" | "replace"; phrase: string | null; qty: number | null; options: string[] }
  | { id: string; kind: "which_task"; selected?: string[]; op: "decline" | "defer" | "more" | "neither"; options: string[] }
  | { id: string; kind: "confirm_relax"; change: Change }
  | { id: string; kind: "coverage"; terms: string[] }
  | { id: string; kind: "diet_mix"; next: DietNext; rows: ("jain" | "vegan")[]; confirmed?: boolean; advanced?: boolean; note?: string }
  | { id: string; kind: "party_size"; adults: number; kids: number; plan?: boolean }
  | { id: string; kind: "spice_level"; next?: DietNext; audienceId?: string; level?: Exclude<DietNext["spice"], "ask" | null> }
  | { id: string; kind: "budget_picker"; mode: "head" | "table"; tier: 0 | 1 | 2 };

export interface TurnResponse {
  seq: number;
  eventId: string;
  status: "ok" | "no_speech" | "unclear" | "error";
  transcript?: string;
  unclear?: boolean;
  /** ≤ 80 characters, no numbers or prices. Shown only beside the checked facts. */
  ack?: string;
  changes: Change[];
  idMap: Record<string, string>;
  intents: ViewIntent[];
  conflict?: { about: string; claims: string[] };
  questions: Question[];
  /** Set when the coverage check found safety words the reply didn't account for: show, ask, don't auto-commit. */
  hold?: { terms: string[] };
  next?: StageAReply["next"];
  correctsTurnId?: string;
  /** Why there are no changes, for an error. Never a hidden fallback to the old parsers. */
  reason?: string;
  /** Changes the reply proposed that broke their op's rules and were left out. */
  dropped?: number;
  provenance: { a: { model: string; ms: number; tokens?: Tokens }; compose?: ComposeMode };
  /** Dishes the guest asked about or wants compared, resolved from the reply by the catalogue. At most two. */
  focus?: string[];
  /** Taste/ingredient prefs the guest stated this turn, for scoring a compare's Best match. Absent when none were stated. */
  prefs?: { taste?: string; ingredient?: string };
  /** The guest asked about a dish that is not on the menu: their phrase and the closest real alternatives (at most two). */
  notOnMenu?: { phrase: string; alternatives: string[] };
  /** The single arm only: the program written in the same call, its task refs already rewritten to minted ids. Checked on the phone like any other. */
  program?: string | null;
  /** Evaluation builds only: the provider's error message (never guest data). */
  detail?: string;
  /** Evaluation builds only: the parsed stage A reply, for recordings. Never logged. */
  stageA?: StageAReply;
}

export interface StageACall {
  system: string;
  user: string;
  audio: Uint8Array | null;
  /** The single arm: the reply also carries a program, so the provider schema has one more field. */
  single?: boolean;
}
export interface Tokens {
  in: number;
  out: number;
}
export type StageAResult = { ok: true; raw: string; ms: number; tokens?: Tokens } | { ok: false; reason: "timeout" | "provider" | "quota" | "cancelled"; ms: number; detail?: string };
export interface ServeDeps {
  callA: (c: StageACall) => Promise<StageAResult>;
  model: string;
  /** Include the parsed reply in the response (evaluation builds only). */
  debug?: boolean;
  /** The arm, already decided by the route. */
  compose?: ComposeMode;
}

export type Served = { http: number; body: TurnResponse } | { http: number; error: string };

// ---------- helpers ----------

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
/** An ack says what was understood, never how many or how much: no digits, number words or prices. */
const SAFE_ACK = /^(?![\s\S]*\b(?:rejecting|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|dozen|half|couple|pair|rupees?)\b)[^\d₹$]*$/i;

function baseResponse(env: TurnEnvelope, model: string, ms: number): TurnResponse {
  return { seq: env.seq, eventId: env.eventId, status: "ok", changes: [], idMap: {}, intents: [], questions: [], provenance: { a: { model, ms } }, ...(env.correctsTurnId ? { correctsTurnId: env.correctsTurnId } : {}) };
}

const ROOT_WORDS = new Set(["root", "table", "everyone", "all", "us", "whole_table"]);
const HEATS = new Set(["none", "mild", "medium", "hot"]);
const HEAT_WORDS: Record<string, string> = { "not spicy": "none", "no spice": "none", "non spicy": "none", "less spicy": "mild", spicy: "hot", "very spicy": "hot", "extra spicy": "hot" };

/**
 * Serves one turn. Pure apart from the stage A call, which is passed in, so tests run on recorded replies.
 */
export async function serveTurn(raw: unknown, audio: Uint8Array | null, deps: ServeDeps): Promise<Served> {
  const parsed = TurnEnvelope.safeParse(raw);
  if (!parsed.success) return { http: 400, error: "envelope" };
  const env = parsed.data;
  if (env.menuVersion !== MENU_VERSION) return { http: 409, error: "menu_version" };
  if (env.registryVersion !== REGISTRY_VERSION) return { http: 409, error: "registry_version" };
  if ("action" in env.input) return { http: 400, error: "unsupported_input" };
  if ("audio" in env.input && !audio) return { http: 400, error: "audio_missing" };
  if ("text" in env.input && audio) return { http: 400, error: "audio_unexpected" };

  const typed = "text" in env.input ? env.input.text : null;
  if (typed !== null && notEnglish(typed)) return { http: 200, body: { ...baseResponse(env, deps.model, 0), status: "unclear", transcript: typed, reason: "not_english" } };

  const single = deps.compose === "single";
  const call = await deps.callA(
    single
      ? { system: `${STAGE_A_INSTRUCTION}\n\n${SINGLE_RULES}\n\n${SINGLE_SYSTEM_TAIL}`, user: `${stageAMessage(env.context, typed)}\n\nMENU (id|course|diet|heat|textures):\n${MENU_SLICE}`, audio, single: true }
      : { system: STAGE_A_INSTRUCTION, user: stageAMessage(env.context, typed), audio },
  );
  if (!call.ok) return { http: call.reason === "cancelled" ? 499 : 200, body: { ...baseResponse(env, deps.model, call.ms), status: "error", reason: call.reason, ...(deps.debug && call.detail ? { detail: call.detail } : {}) } };
  const reply = readStageA(call.raw);
  const out = baseResponse(env, deps.model, call.ms);
  if (call.tokens) out.provenance.a.tokens = call.tokens;
  if (deps.compose) out.provenance.compose = deps.compose;
  if (!reply) return { http: 200, body: { ...out, status: "error", reason: "unreadable" } };
  if (deps.debug) out.stageA = reply;

  const transcript = typed ?? reply.transcript.trim();
  if (reply.status !== "ok") return { http: 200, body: { ...out, status: reply.status, ...(transcript ? { transcript } : {}) } };
  if (notEnglish(transcript)) return { http: 200, body: { ...out, status: "unclear", transcript, reason: "not_english" } };

  project(env, reply, transcript, out);
  if (single) out.program = programOf(call.raw, out.idMap);
  return { http: 200, body: out };
}

/** The single arm's program, read from the same reply: plain text, task refs rewritten, or null. */
function programOf(raw: string, idMap: Record<string, string>): string | null {
  try {
    const p = (JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "")) as { program?: unknown }).program;
    return typeof p === "string" && p.trim() ? rewriteRefs(cleanProgram(p), idMap).slice(0, 8000) : null;
  } catch {
    return null;
  }
}

/** The whole menu, one compact line a dish, for the single arm: no names, prices or descriptions, only what decides fit. */
const MENU_SLICE = MENU.filter((d) => d.available && !d.alcohol)
  .map((d) => `${d.id}|${d.course}|${[d.veg === "yes" ? "veg" : "nonveg", d.jain === "yes" ? "jain" : "", d.vegan === "yes" ? "vegan" : ""].filter(Boolean).join(",")}|${d.spice}|${d.textures.slice(0, 3).join(",")}`)
  .join("\n");

/**
 * Whether a language turn gets a model composition (stage B), decided mechanically from what it changed: it opens a
 * task, changes a task's candidates or pending question, asks to compare or explain, or touches more than one task.
 * Never for a turn that only changes state (the party, the order, a decline).
 */
export function needsStageB(r: Pick<TurnResponse, "status" | "changes" | "questions" | "intents">, openTasks: number): boolean {
  if (r.status !== "ok") return false;
  const kinds = r.changes.map((c) => c.op.kind);
  if (kinds.includes("openTask") || kinds.includes("browse")) return true;
  if (openTasks > 0 && (kinds.includes("constraint") || kinds.includes("audience"))) return true;
  if (r.intents.includes("compare") || r.intents.includes("explain")) return true;
  if (r.questions.some((q) => q.kind === "which_task")) return true;
  const touched = new Set(r.changes.flatMap((c) => ("taskId" in c.op ? [c.op.taskId] : [])));
  return touched.size > 1;
}

// ---------- projection: checked facts → proposed changes ----------

const preferences = (c: StageAChange) => ({ ...(c.taste ? { taste: c.taste } : {}), ...(c.ingredient ? { ingredient: c.ingredient } : {}) });
const subset = (a: string[], b: string[]) => a.every((id) => b.includes(id));
const turnsDown = (evidence: string) => /\b(?:neither|none|not those|something else|anything else|other)\b/i.test(evidence);

function matchingTask(ctx: CompactContext, facts: { audiences: Audience[]; constraints: Constraint[] }, target: string[], dish: Dish) {
  const wholeTable = target.some((id) => facts.audiences.some((a) => a.id === id && a.relation.kind === "root"));
  const matches = ctx.tasks.filter((t) => {
    if (t.purpose !== "suggest" || (t.status !== "open" && t.status !== "clarify")) return false;
    // Keep the existing course/candidate rule, including nested audience sets.
    const covers = subset(t.audienceIds, target);
    if ((covers || subset(target, t.audienceIds)) && (t.course === dish.course || isCandidate(facts, t, dish))) return true;
    // A named order can satisfy a preference even outside the displayed course.
    // A shared plate must still suit the request's diners.
    return (wholeTable || covers) && matchScore(dish, t.prefs ?? {}) > 0 &&
      eligible(dish, t.audienceIds, facts, { purpose: "suggest" }).ok;
  });
  if (matches.length === 1) return matches[0].id;
  const preferred = matches.filter(({ prefs }) => matchScore(dish, prefs ?? {}) > 0);
  // If two requests still fit equally well, the dish goes in without closing either.
  return preferred.length === 1 ? preferred[0].id : undefined;
}

function project(env: TurnEnvelope, reply: StageAReply, transcript: string, out: TurnResponse) {
  // Stage A can echo the plural a guest used. Only canonicalise known
  // catalogue courses so a saved DietMix follow-up matches the same menu.
  const changes = reply.changes.map((c) => {
    if (c.op !== "suggest" || !c.course) return c;
    const course = c.course.trim().toLowerCase().replace(/^(starter|snack|main|bread|side|drink|bar|dessert)s$/, "$1");
    return { ...c, course };
  });
  reply = { ...reply, changes };
  const ctx = env.context;
  const turnId = `turn_${env.eventId}`;
  const source = (evidence: string): Source => ({ kind: "model", turnId, evidence: evidence.slice(0, 200) });
  const mint = (kind: string, key: string) => `${kind}_${hash(`${env.eventId}:${key}`)}`;
  out.transcript = transcript;
  if ("audio" in env.input && reply.unclear) out.unclear = true;
  if (reply.ack && reply.ack.length <= 80 && SAFE_ACK.test(reply.ack)) out.ack = reply.ack;
  if (reply.conflict) out.conflict = reply.conflict;
  out.next = reply.next;
  const intents = new Set<ViewIntent>(reply.intents.filter((i): i is ViewIntent => (INTENTS as readonly string[]).includes(i)));
  type Ask = Question extends infer Q ? (Q extends Question ? Omit<Q, "id"> : never) : never;
  const ask = (q: Ask) => out.questions.push({ ...q, id: mint("q", `${q.kind}:${out.questions.length}`) } as Question);

  // Facts as the server sees them: the context plus what this turn adds, for policy checks only.
  const root = ctx.audiences.find((a) => a.relation.kind === "root")?.id ?? "aud_table";
  const audiences: Audience[] = ctx.audiences.map((a) => ({ ...a, relation: a.relation as Audience["relation"], rules: [...a.rules] as Rule[], source: { kind: "guest" } }));
  const constraints: Constraint[] = ctx.restrictions.map((c) => ({ id: c.id, subject: c.subject as Constraint["subject"], type: c.type, value: c.value, strength: "restriction", confirmed: c.confirmed, source: { kind: "guest" } }));
  if (ctx.budgetPaise !== null) constraints.push({ id: "ctx_budget", subject: "meal", type: "budget", value: ctx.budgetPaise, strength: "restriction", confirmed: true, source: { kind: "guest" } });

  const refMap = new Map<string, string>(audiences.map((a) => [a.id, a.id]));
  const changeOf = new Map<string, string>(); // minted id → the change that creates it
  const audienceId = (ref: string): string | null => (ROOT_WORDS.has(ref.toLowerCase()) ? root : refMap.get(ref) ?? null);
  const deps = (ids: string[], extra: string[] = []) => [...new Set([...ids.map((x) => changeOf.get(x)).filter((x): x is string => !!x), ...extra])];
  const push = (c: Change) => out.changes.push(c);

  // ---------- DietMix elicitation ----------
  // Handle explicit dietary needs first. A group size on its own can start planning
  // once the rest of the turn has been checked for requests and questions.
  // The host decides from the transcript and the checked reply; stage B never invents counts.
  const rootAud = audiences.find((a) => a.id === root);
  const countByRule = (rule: string, exclude: string[] = []) =>
    audiences.find((a) => a.relation.kind !== "root" && a.rules.includes(rule as Rule) && !exclude.some((r) => a.rules.includes(r as Rule)))?.count ?? null;
  const knownVeg = countByRule("veg", ["jain", "vegan"]);
  const knownNonveg = countByRule("nonveg_ok");
  // A reply that already states the mix ("We're 8, all veg, half Jain") needs no editor.
  const replyRootRules = reply.audiences.filter((a) => a.relation === "root").flatMap((a) => a.rules);
  const replyCount = (rule: string, exclude: string[] = []) =>
    reply.audiences.find((a) => a.relation !== "root" && a.rules.includes(rule as never) && !exclude.some((r) => a.rules.includes(r as never)))?.count ?? null;
  const replyVeg = replyCount("veg", ["jain", "vegan"]);
  const replyNonveg = replyCount("nonveg_ok");
  const replyDietKnown =
    replyRootRules.some((r) => r === "veg" || r === "jain" || r === "vegan") ||
    (reply.partyTotal !== null && replyVeg !== null && replyNonveg !== null && replyVeg + replyNonveg === reply.partyTotal);
  const dietKnown =
    replyDietKnown ||
    !!ctx.dietMix?.confirmed ||
    !!rootAud?.rules.some((r) => r === "veg" || r === "jain" || r === "vegan") ||
    (ctx.partyTotal !== null && knownVeg !== null && knownNonveg !== null && knownVeg + knownNonveg === ctx.partyTotal);
  const plural = /\b(?:we|us|everyone|everybody|group|table|all of us)\b/i.test(transcript);
  const single = /^\s*i\b|\bi (?:want|would|feel|am craving)\b/i.test(transcript) && !plural;
  const hasOrder = reply.changes.some((c) => c.op === "order");
  const suggestChanges = reply.changes.filter((c) => c.op === "suggest");
  const mentionedRows: ("jain" | "vegan")[] = [
    ...(/\bjain\b/i.test(transcript) || reply.audiences.some((a) => a.rules.includes("jain")) ? ["jain" as const] : []),
    ...(/\bvegan\b/i.test(transcript) || reply.audiences.some((a) => a.rules.includes("vegan")) ? ["vegan" as const] : []),
  ];
  const planning = !hasOrder && !intents.has("explain") && !intents.has("compare");
  const diets = /\b(?:jain|vegan|veg|non-?veg|vegetarian)s?\b/i.test(transcript) ||
    reply.audiences.some((a) => a.rules.some((r) => r !== "kids")) || reply.changes.some((c) => c.constraintType === "diet");
  const allergyMention = /\ballerg/i.test(transcript) || reply.changes.some((c) => c.constraintType === "allergy");
  const exactCap =
    /(?:₹|rs\.?|under|budget(?: of| is)?)\s*\d|\d\s*(?:rupees|per head)|\b\d{3,}\b/i.test(transcript) ||
    /\b(?:hundred|thousand|lakh)\b/i.test(transcript);
  const budget = planning && !exactCap && (reply.next.ask === "budget_picker" || /\b(?:cheap|budget)\b/i.test(transcript));
  const needsCount = planning && !ctx.partyTotal && !reply.partyTotal &&
    (budget || ctx.askingParty && diets || reply.next.ask === "party_size" || /\b(?:plan (?:a|our|the) (?:round|meal)|how (?:much|many) (?:food|portions|plates|should)|enough for (?:everyone|us|the table))\b/i.test(transcript));
  const dietMention = diets || needsCount && (ctx.audiences.some((a) => a.rules.some((rule) => rule !== "kids")) ||
    ctx.restrictions.some((c) => c.type === "diet"));
  const clearHeat: DietNext["spice"] = /\b(?:not spicy|no (?:heat|spice)|non[- ]spicy)\b/i.test(transcript) ? "none"
    : /\b(?:very|extra|really) spicy\b|\bhot\b/i.test(transcript) ? "hot"
    : /\bmild\b|\bless spicy\b/i.test(transcript) ? "mild"
    : /\bmedium\b/i.test(transcript) ? "medium" : null;
  const vagueHeat = planning && !clearHeat && (reply.next.ask === "spice_level" || /\bspicy\b/i.test(transcript));
  let suppressSuggest = false;
  let suppressHeat = false;
  let suppressDietRestrict = false;
  const pushCanonical = (counts: DietCounts, rows: ("jain" | "vegan")[], evidence: string) => {
    const keys: DietRowKey[] = ["veg", ...rows, "nonveg"];
    for (const key of keys) {
      const aud = dietAudience(key, counts[key], source(evidence));
      const at = audiences.findIndex((a) => a.id === aud.id);
      if (at >= 0) audiences[at] = aud; else audiences.push(aud);
      refMap.set(aud.id, aud.id);
      push({ id: `dietmix:${key}`, op: { kind: "audience", audience: aud }, refs: [aud.id], dependsOn: [], evidence });
      changeOf.set(aud.id, `dietmix:${key}`);
    }
  };
  const advanceChanges = (counts: DietCounts, next: DietNext, evidence: string) => {
    if (!next.suggest || next.spice === "ask") return;
    if (next.spice) push({ id: "dietmix:heat", op: heatOp(next.spice, source(evidence)), refs: [], dependsOn: [], evidence });
    dietTaskOps(counts, next, mint("task", "dietmix")).forEach((op, i) => {
      if (op.kind !== "openTask") return;
      push({ id: `dietmix:task:${i}`, op, refs: [op.task.id, ...op.task.audienceIds], dependsOn: deps(op.task.audienceIds), evidence });
    });
  };

  // A spoken/typed answer while the editor is open: counts are checked by the host, and an
  // inconsistent answer re-asks without touching the audiences already on the meal.
  let dietAnswer = false;
  if (ctx.dietMix && !ctx.dietMix.confirmed) {
    const said: Partial<Record<DietRowKey, number>> = {};
    for (const a of reply.audiences) {
      if (a.count === null) continue;
      const key: DietRowKey | null = a.rules.includes("jain") ? "jain"
        : a.rules.includes("vegan") ? "vegan"
        : a.rules.includes("veg") ? "veg"
        : a.rules.includes("nonveg_ok") || (a.relation === "partition" && !a.rules.length) ? "nonveg" : null;
      if (key) said[key] = a.count;
    }
    const attempt = Object.keys(said).length > 0;
    if (attempt) {
      dietAnswer = true;
      suppressSuggest = true;
      suppressDietRestrict = true;
      const total = reply.partyTotal ?? ctx.partyTotal;
      const veg = said.veg ?? (total !== null && said.nonveg !== undefined ? total - said.nonveg : undefined);
      const nonveg = said.nonveg ?? (total !== null && veg !== undefined ? total - veg : undefined);
      const counts: DietCounts = { veg: veg ?? 0, jain: said.jain ?? 0, vegan: said.vegan ?? 0, nonveg: nonveg ?? 0 };
      const sum = counts.veg + counts.nonveg;
      const valid = veg !== undefined && nonveg !== undefined && sum > 0 &&
        (total === null || sum === total) && counts.jain + counts.vegan <= counts.veg &&
        counts.veg >= 0 && counts.nonveg >= 0;
      // The reply's own audience/party facts are replaced by the checked canonical ones (or dropped).
      reply.audiences = [];
      if (valid) {
        if (ctx.partyTotal === null) reply.partyTotal = sum;
        const rows = [...new Set([...ctx.dietMix.rows, ...(counts.jain ? ["jain" as const] : []), ...(counts.vegan ? ["vegan" as const] : [])])];
        pushCanonical(counts, rows, transcript);
        out.questions.push({ id: ctx.dietMix.id, kind: "diet_mix", next: ctx.dietMix.next, rows, confirmed: true, advanced: true });
        if (ctx.dietMix.next.spice === "ask")
          out.questions.push({ id: `q_spice_${ctx.dietMix.id}`, kind: "spice_level", next: ctx.dietMix.next });
        else advanceChanges(counts, ctx.dietMix.next, transcript);
        out.ack = ctx.dietMix.next.spice === "ask" ? "Got it. How spicy should it be?" : "Got it, thank you.";
      } else {
        reply.partyTotal = null;
        out.questions.push({
          id: ctx.dietMix.id, kind: "diet_mix", next: ctx.dietMix.next, rows: ctx.dietMix.rows,
          note: "Those numbers don't add up yet. Could you check them?",
        });
        out.ack = "Let me check those numbers with you.";
      }
    }
  }

  let dietAsked = false;
  if (!dietAnswer && !ctx.dietMix && planning && (!dietKnown || needsCount && dietMention)) {
    const spicy = vagueHeat || !!clearHeat;
    const specificSpice = clearHeat ?? (vagueHeat ? "ask" : null);
    const groupContext = plural || (reply.partyTotal ?? ctx.partyTotal ?? 0) > 1 ||
      reply.audiences.some((a) => a.relation !== "root") || ctx.askingParty ||
      /\bplan (?:a|our|the) (?:round|meal)\b/i.test(transcript);
    // A refinement for an existing diet audience ("corn for the vegans") is not a new mix to ask about.
    const tableSuggest = suggestChanges.some((c) =>
      !c.for.length || c.for.every((f) => ROOT_WORDS.has(f.toLowerCase()) || f === root));
    if ((diets || allergyMention) && groupContext &&
        (tableSuggest || (!suggestChanges.length && (reply.partyTotal !== null || needsCount || allergyMention)))) {
      dietAsked = true;
      const first = suggestChanges[0];
      const next: DietNext = !first
        ? { suggest: false, course: null, spice: null }
        : {
            suggest: true,
            course: first.course ?? null,
            ...(first.taste ? { taste: first.taste } : specificSpice === "hot" ? { taste: "spicy" } : {}),
            ...(first.ingredient ? { ingredient: first.ingredient } : {}),
            spice: specificSpice,
          };
      suppressSuggest = true;
      suppressHeat = !!first && spicy;
      suppressDietRestrict = diets;
      const jain = countByRule("jain") ?? 0;
      const vegan = countByRule("vegan") ?? 0;
      const counts: DietCounts = {
        veg: Math.max(knownVeg ?? 0, jain + vegan),
        jain,
        vegan,
        nonveg: knownNonveg ?? 0,
      };
      const rows = [...new Set([...mentionedRows, ...(jain ? ["jain" as const] : []), ...(vegan ? ["vegan" as const] : [])])];
      // Empty editor rows are not dietary declarations. Creating a zero-count
      // veg audience here would silently restrict the entire table on Skip.
      if (counts.veg || counts.nonveg) pushCanonical(counts, rows, transcript);
      ask({ kind: "diet_mix", next, rows });
      out.ack = "First, who eats what?";
      intents.add("clarify");
    }
  }

  // A clear level the model did not also send as a restriction still lands as the heat cap,
  // unless DietMix is carrying it to Done.
  if (!dietAsked && planning && clearHeat && suggestChanges.length &&
      !reply.changes.some((c) => c.constraintType === "heat"))
    push({ id: "heat:clear", op: heatOp(clearHeat, source(transcript)), refs: [], dependsOn: [], evidence: transcript });

  if (needsCount && !ctx.askingParty && !ctx.dietMix && !out.questions.some((q) => q.kind === "diet_mix"))
    ask({ kind: "party_size", adults: 4, kids: 0, plan: true });
  if (budget) ask({ kind: "budget_picker", mode: "head", tier: 0 });
  // Party total.
  if (reply.partyTotal !== null && reply.partyTotal !== ctx.partyTotal) {
    const ev = reply.audiences.find((a) => a.relation === "root")?.evidence || transcript;
    push({ id: "party", op: { kind: "party", total: reply.partyTotal, source: source(ev) }, refs: [], dependsOn: [], evidence: ev });
  }

  const otherGroup = (count: number) => audiences.find((a) => isOtherGroup(a, root, count));
  const restIds = new Map<number, string>();
  const remainder = /\b(?:the others|the rest|everyone else)\b/i;

  // Audiences: edits keep every existing rule (dropping one is a relax, which the guest confirms); new groups get ids.
  for (const a of reply.audiences) {
    const isRoot = a.relation === "root" || ROOT_WORDS.has(a.ref.toLowerCase()) || a.ref === root;
    const existing = audiences.find((x) => x.id === (isRoot ? root : a.ref));
    if (isRoot) {
      // "All veg" is a rule for the whole table. Its size is the party total, set above.
      if (!existing) continue;
      const rules = [...new Set([...existing.rules, ...a.rules])] as Rule[];
      if (rules.length === existing.rules.length) continue;
      const next: Audience = { ...existing, rules, source: source(a.evidence) };
      Object.assign(existing, next);
      push({ id: "aud:root", op: { kind: "audience", audience: next }, refs: [root], target: { id: root }, dependsOn: out.changes.some((c) => c.id === "party") ? ["party"] : [], evidence: a.evidence });
      continue;
    }
    if (existing) {
      const rules = [...new Set([...existing.rules, ...a.rules])] as Rule[];
      const count = a.count ?? existing.count;
      if (rules.length === existing.rules.length && count === existing.count) continue;
      const next: Audience = { ...existing, rules, count, source: source(a.evidence) };
      Object.assign(existing, next);
      push({ id: `aud:${a.ref}`, op: { kind: "audience", audience: next }, refs: [next.id], target: { id: next.id }, dependsOn: [], evidence: a.evidence });
      continue;
    }
    const newId = mint("aud", a.ref);
    const parents = a.of.map((r) => audienceId(r)).filter((x): x is string => !!x && x !== newId);
    const relation: Audience["relation"] =
      a.relation === "partition" ? { kind: "partition", of: parents[0] ?? root } : { kind: a.relation as "subset" | "intersection", of: parents.length ? parents : [root] };
    // A follow-up may describe the same remainder under a fresh model ref.
    if (a.count && isOtherGroup({ ...a, relation }, root, a.count) && /\b(?:others?|rest|everyone else)\b/i.test(a.evidence)) {
      const prior = otherGroup(a.count);
      if (prior) {
        refMap.set(a.ref, prior.id);
        out.idMap[a.ref] = prior.id;
        continue;
      }
    }
    const aud: Audience = { id: newId, count: a.count, relation, rules: [...new Set(a.rules)] as Rule[], source: source(a.evidence) };
    const parentIds = relation.kind === "partition" ? [relation.of] : relation.of;
    refMap.set(a.ref, newId);
    out.idMap[a.ref] = newId;
    audiences.push(aud);
    const cid = `aud:${a.ref}`;
    push({ id: cid, op: { kind: "audience", audience: aud }, refs: [newId, ...parentIds], dependsOn: deps(parentIds), evidence: a.evidence });
    changeOf.set(newId, cid);
  }

  const valid: StageAChange[] = [];
  for (const c of reply.changes) {
    if (changeProblem(c)) out.dropped = (out.dropped ?? 0) + 1;
    else valid.push(c);
    // "Spicy starters under 1,500" can come back as one suggestion that carries the limit: the limit is still a
    // limit the guest set, so it becomes its own restriction alongside the suggestion.
    if (c.op === "suggest" && c.constraintType && c.value) {
      const limit: StageAChange = { ...c, ref: `${c.ref}_limit`, op: "restrict", dependsOn: [] };
      if (!changeProblem(limit)) valid.push(limit);
    }
  }
  if (out.dropped) intents.add("clarify");
  const forIds = (c: StageAChange) => {
    const ids = [...new Set(c.for.map(audienceId).filter((x): x is string => !!x))];
    // A model can name the remainder but omit its ref on the suggestion. Only
    // repair that link when this clause names it and the group is unambiguous.
    if (c.op === "suggest" && ids.every((id) => id === root) && remainder.test(c.evidence) && remainder.test(transcript)) {
      const rest = reply.audiences.filter((a) => remainder.test(a.evidence) && a.relation !== "root")
        .map((a) => audienceId(a.ref)).filter((id) => id && id !== root);
      if (rest.length === 1 && rest[0]) return [rest[0]];
    }
    return ids;
  };
  const depsOf = (c: StageAChange, ids: string[]) => deps(ids, c.dependsOn.map((r) => `c:${r}`).filter((x) => valid.some((v) => `c:${v.ref}` === x)));

  if (vagueHeat && !suppressHeat) {
    const target = reply.changes.find((c) => c.constraintType === "heat" && c.for.length)
      ?? suggestChanges.find((c) => c.for.length);
    const named = audiences.filter((a) => a.id !== root && a.rules.some((rule) => rule !== "nonveg_ok" &&
      new RegExp(`\\b${rule}s?\\b`, "i").test(transcript)));
    const audienceId = (target && forIds(target).find((id) => id !== root)) ?? (named.length === 1 ? named[0].id : undefined);
    // A table-wide vague-spice request asks only the level first; confirming opens the
    // suggestion cards (no diet split was mentioned, so no DietMix and no early cards).
    const first = suggestChanges.length === 1 ? suggestChanges[0] : undefined;
    const next: DietNext | undefined = !audienceId && first
      ? { suggest: true, course: first.course ?? null, ...(first.taste ? { taste: first.taste } : {}),
          ...(first.ingredient ? { ingredient: first.ingredient } : {}), spice: "ask" }
      : undefined;
    if (next) suppressSuggest = true;
    ask({ kind: "spice_level", audienceId, ...(next ? { next } : {}) });
    suppressHeat = true;
  }
  if (out.questions.length) intents.add("clarify");

  // "Two veg spring roll" names a dish; the "veg" in it is not a rule for the table. A diet restriction resting on
  // exactly the words of a dish ordered in the same turn is left out (and the turn asks if anything else is unclear).
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const orderWords = valid.filter((x) => x.op === "order").map((x) => norm(x.evidence));
  const inDishName = (x: StageAChange) => x.constraintType === "diet" && !!norm(x.evidence) && orderWords.some((o) => o.includes(norm(x.evidence)));
  // Restrictions first, so dishes named in the same turn are checked against them.
  for (const c of valid.filter((x) => x.op === "restrict" && !inDishName(x))) {
    const type = c.constraintType!;
    if (suppressHeat && type === "heat") continue;
    if (budget && type === "budget") continue;
    if (suppressDietRestrict && type === "diet") continue;
    const who = forIds(c);
    // A budget is for the meal; the other limits belong to the groups named, or the whole table.
    const subjects: Constraint["subject"][] = type === "budget" ? ["meal"] : who.length ? who.map((audienceId) => ({ audienceId })) : [type === "diet" ? { audienceId: root } : "meal"];
    let values: unknown[] = [];
    const v = (c.value ?? "").trim().toLowerCase();
    if (type === "diet") values = ["veg", "jain", "vegan"].includes(v) ? [v] : v === "vegetarian" ? ["veg"] : [];
    else if (type === "allergy") values = normalizeAllergen(v);
    else if (type === "heat") values = HEATS.has(v) ? [v] : HEAT_WORDS[v] ? [HEAT_WORDS[v]] : [];
    else if (type === "budget") values = [Number(v.replace(/[,\s]/g, "")) * 100];
    else {
      const r = resolvePhrase(v);
      values = [r.kind === "one" ? { dishId: r.dishId } : { ingredient: v }];
    }
    if (!values.length) {
      out.dropped = (out.dropped ?? 0) + 1;
      intents.add("clarify");
      continue;
    }
    const strength = type === "allergy" ? "restriction" : c.strength ?? (type === "diet" || type === "exclude" ? "restriction" : "preference");
    let n = 0;
    for (const subject of subjects)
      for (const value of values) {
        const con: Constraint = { id: mint("con", `${c.ref}:${n}`), subject, type, value, strength, confirmed: false, source: source(c.evidence) };
        constraints.push(con);
        const ids = typeof subject === "object" && "audienceId" in subject ? [subject.audienceId] : [];
        push({ id: n ? `c:${c.ref}:${n}` : `c:${c.ref}`, op: { kind: "constraint", constraint: con }, refs: [con.id, ...ids], dependsOn: depsOf(c, ids), evidence: c.evidence });
        n++;
      }
  }

  const people = ctx.partyTotal ?? reply.partyTotal;
  const roundId = ctx.draftRoundId ?? mint("round", "draft");
  // A line the reply points at is taken only when the guest's words name its dish, or it's the only line, or it's on
  // screen. "Make it three" with two lines asks which; the model's pick is never enough.
  const dishWords = (id: string) => new Set(DISH_BY_ID[id] ? [DISH_BY_ID[id].name, ...DISH_BY_ID[id].aliases].join(" ").toLowerCase().match(/[a-z]{4,}/g) ?? [] : []);
  // The words name the dish: a word of its name that no other line on the table shares ("the paneer", "lollipop").
  const named = (c: StageAChange, dishId: string) => {
    const said = new Set(`${c.phrase ?? ""} ${c.evidence}`.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const others = new Set(ctx.lines.filter((l) => l.dishId !== dishId).flatMap((l) => [...dishWords(l.dishId)]));
    return [...dishWords(dishId)].some((w) => (said.has(w) || said.has(`${w}s`) || said.has(w.replace(/s$/, ""))) && !others.has(w));
  };
  const lineFor = (c: StageAChange, verb: "set_qty" | "step" | "remove" | "replace") => {
    const live = ctx.lines.filter((l) => l.status !== "held");
    if (c.targetRef) {
      const l = ctx.lines.find((x) => x.lineId === c.targetRef);
      if (l && (live.length === 1 || named(c, l.dishId) || ctx.lastView.includes(l.dishId))) return l;
    }
    let pool = live;
    const phrase = verb === "replace" ? null : c.phrase;
    if (phrase) {
      const r = resolvePhrase(phrase);
      const ids = r.kind === "one" ? [r.dishId] : r.kind === "options" ? r.dishIds : [];
      pool = pool.filter((l) => ids.includes(l.dishId));
    }
    if (pool.length === 1) return pool[0];
    ask({ kind: "which_line", op: verb, phrase: c.phrase, qty: c.qty, options: (pool.length ? pool : ctx.lines).map((l) => l.lineId) });
    return null;
  };
  const taskFor = (c: StageAChange, verb: "decline" | "defer" | "more" | "neither") => {
    const open = ctx.tasks.filter((t) => t.status === "open" || t.status === "clarify" || t.status === "deferred");
    const t = (c.targetRef && ctx.tasks.find((x) => x.id === c.targetRef)) || (ctx.pendingQuestion && ctx.tasks.find((x) => x.id === ctx.pendingQuestion!.taskId)) || (open.length === 1 ? open[0] : null);
    if (!t) ask({ kind: "which_task", op: verb, options: open.map((x) => x.id) });
    return t || null;
  };

  let pendingOrders = ctx.pendingOrders;
  const browse = (c: StageAChange, t: CompactContext["tasks"][number]) => {
    // lastView includes off-screen offers. Prefer the page actually shown for this task.
    const visible = t.visible ?? ctx.lastView.filter((d) => t.shown.includes(d));
    const reject = c.op === "neither" || turnsDown(c.evidence) ? visible.filter((d) => !t.rejected.includes(d)) : [];
    const target = { id: t.id };
    let dependsOn = depsOf(c, t.audienceIds);
    const prefs = preferences(c);
    if (Object.keys(prefs).length) {
      const id = `c:${c.ref}:prefs`;
      push({ id, op: { kind: "updatePrefs", taskId: t.id, prefs }, refs: [t.id], target, dependsOn, evidence: c.evidence });
      dependsOn = [id];
    }
    push({ id: `c:${c.ref}`, op: { kind: "browse", taskId: t.id, reject }, refs: [t.id, ...reject], target, dependsOn, evidence: c.evidence });
  };

  for (const c of valid) {
    const cid = `c:${c.ref}`;
    switch (c.op) {
      case "restrict":
        break;
      case "relax": {
        const type = c.constraintType!;
        const v = (c.value ?? "").trim().toLowerCase();
        const want = type === "allergy" ? normalizeAllergen(v) : [v];
        const who = forIds(c);
        const hit = ctx.restrictions.find(
          (r) =>
            r.type === type &&
            want.some((w) => String(typeof r.value === "object" ? JSON.stringify(r.value) : r.value).toLowerCase().includes(w)) &&
            (!who.length || (typeof r.subject === "object" && r.subject !== null && "audienceId" in r.subject && who.includes((r.subject as { audienceId: string }).audienceId))),
        );
        const con = hit && constraints.find((x) => x.id === hit.id);
        if (!con) {
          intents.add("clarify");
          break;
        }
        // Never applied from words: the guest confirms with a tap, and only then does the dispatcher mark it confirmed.
        ask({ kind: "confirm_relax", change: { id: cid, op: { kind: "constraint", constraint: { ...con, confirmed: false, source: source(c.evidence) }, remove: true }, refs: [con.id], target: { id: con.id }, dependsOn: [], evidence: c.evidence } });
        break;
      }
      case "order": {
        const plates = c.unit && /piece|pc|bite/i.test(c.unit) ? null : c.qty;
        const r = resolvePhrase(c.phrase!, c.unit && /piece|pc|bite/i.test(c.unit) ? null : c.unit, plates);
        const who = forIds(c);
        if (r.kind === "options") {
          ask({ kind: "which_dish", phrase: c.phrase!, options: r.dishIds, qty: plates, audienceIds: who });
          break;
        }
        if (r.kind === "missing") {
          ask({ kind: "missing_dish", phrase: c.phrase!, closest: r.closestDish });
          break;
        }
        // "Two Jain masala papad": the Jain version of the dish when the catalogue has one; never a guess otherwise.
        const saidJain = (c.constraintType === "diet" && /jain/i.test(c.value ?? "")) || (/\bjain\b/i.test(c.evidence) && !/\bjain\b/i.test(c.phrase!));
        const named = DISH_BY_ID[r.dishId];
        const dish = saidJain && !jainOk(named) ? jainVersion(named) ?? named : named;
        const qty = plates ?? 1;
        const target = who.length ? who : [root];
        const verdict = eligible(dish, target, { audiences, constraints }, { purpose: "stage" });
        const forTable = !who.length || (who.length === 1 && who[0] === root);
        if (!verdict.ok) {
          const fits = audiences.filter((a) => a.relation.kind !== "root" && eligible(dish, [a.id], { audiences, constraints }, { purpose: "stage" }).ok).map((a) => a.id);
          // Nobody said who it's for and it doesn't suit everyone: ask. When the table's named groups don't add up
          // to the party, "the others" is offered as a group the guest can confirm; it is never created unasked.
          // The named groups directly under the table: its partitions, or else its diet subsets ("two of us are Jain").
          const partitions = audiences.filter((a) => a.relation.kind === "partition" && a.relation.of === root);
          const parts = partitions.length ? partitions : audiences.filter((a) => a.relation.kind === "subset" && a.relation.of.length === 1 && a.relation.of[0] === root && a.rules.some((r) => r !== "nonveg_ok"));
          const named = parts.reduce((n, a) => n + (a.count ?? NaN), 0);
          const others = people !== null && parts.length && Number.isFinite(named) && people - named > 0 ? people - named : 0;
          const line = (ids: string[]): Change => ({ id: cid, op: { kind: "stage", roundId, lines: [{ lineId: mint("ln", c.ref), dishId: dish.id, qty, audienceIds: ids, prep: null, note: null }], source: source(c.evidence) }, refs: [dish.id, ...ids], dependsOn: depsOf(c, ids), evidence: c.evidence });
          if (forTable && verdict.problem === "diet") {
            // An existing group is already in fits if it can have this dish. A proposed
            // group is created only on a tap, so every question must work in either order.
            let rest: Change | undefined;
            if (others && !otherGroup(others)) {
              const restId = restIds.get(others) ?? mint("aud", `others:${others}`);
              restIds.set(others, restId);
              const audience: Audience = { id: restId, count: others, relation: { kind: "partition", of: root }, rules: [], source: source(c.evidence) };
              rest = { id: `${cid}:others`, op: { kind: "audience", audience }, refs: [restId, root], dependsOn: [], evidence: c.evidence };
              fits.push(restId);
            }
            ask({ kind: "which_audience", phrase: c.phrase!, dishId: dish.id, qty, options: fits, line: line([]), ...(rest ? { rest } : {}) });
          } else ask({ kind: "refused", phrase: c.phrase!, dishId: dish.id, problem: verdict.problem, audienceId: verdict.audienceId ?? null });
          break;
        }
        const fulfils = matchingTask(ctx, { audiences, constraints }, target, dish);
        const resolves = who.length ? pendingOrders.filter((q) => q.dishId === dish.id).map((q) => q.id) : [];
        const change: Change = {
          id: cid,
          op: {
            kind: "stage", roundId, lines: [{ lineId: mint("ln", c.ref), dishId: dish.id, qty, audienceIds: target, prep: null, note: null }],
            source: source(c.evidence), ...(fulfils ? { fulfils } : {}), ...(resolves.length ? { resolves } : {}),
          },
          refs: [dish.id, ...target],
          dependsOn: depsOf(c, target),
          evidence: c.evidence,
        };
        const q = checkQty(dish, qty, people);
        if (!q.ok) {
          if (q.problem === "confirm_qty") ask({ kind: "confirm_qty", dishId: dish.id, said: qty, suggest: q.suggest, change });
          else ask({ kind: "refused", phrase: c.phrase!, dishId: dish.id, problem: "qty", audienceId: null });
          break;
        }
        push(change);
        // Another order for this dish in the same turn must not resolve the same question twice.
        if (resolves.length) pendingOrders = pendingOrders.filter((q) => q.dishId !== dish.id);
        break;
      }
      case "set_qty":
      case "step":
      case "remove":
      case "replace": {
        const l = lineFor(c, c.op);
        if (!l) break;
        const target = { id: l.lineId, ver: l.ver };
        if (c.op === "remove") push({ id: cid, op: { kind: "remove", lineId: l.lineId }, refs: [l.lineId], target, dependsOn: [], evidence: c.evidence });
        else if (c.op === "step") push({ id: cid, op: { kind: "step", lineId: l.lineId, delta: c.qty! }, refs: [l.lineId], target, dependsOn: [], evidence: c.evidence });
        else if (c.op === "set_qty") {
          const change: Change = { id: cid, op: { kind: "setQty", lineId: l.lineId, qty: c.qty! }, refs: [l.lineId], target, dependsOn: [], evidence: c.evidence };
          const dish = DISH_BY_ID[l.dishId];
          const q = dish ? checkQty(dish, c.qty!, people) : ({ ok: true } as const);
          if (!q.ok && q.problem === "confirm_qty") ask({ kind: "confirm_qty", dishId: l.dishId, said: c.qty!, suggest: q.suggest, change });
          else if (q.ok) push(change);
        } else {
          const r = resolvePhrase(c.phrase!);
          if (r.kind === "options") ask({ kind: "which_dish", phrase: c.phrase!, options: r.dishIds, qty: l.qty, audienceIds: l.audienceIds });
          else if (r.kind === "missing") ask({ kind: "missing_dish", phrase: c.phrase!, closest: r.closestDish });
          else {
            const dish = DISH_BY_ID[r.dishId];
            const v = eligible(dish, l.audienceIds, { audiences, constraints }, { purpose: "stage" });
            if (!v.ok) ask({ kind: "refused", phrase: c.phrase!, dishId: dish.id, problem: v.problem, audienceId: v.audienceId ?? null });
            else
              push({
                id: cid,
                op: { kind: "replace", lineId: l.lineId, with: { lineId: mint("ln", c.ref), dishId: dish.id, qty: l.qty, audienceIds: l.audienceIds, prep: null, note: null }, source: source(c.evidence) },
                refs: [l.lineId, dish.id],
                target,
                dependsOn: [],
                evidence: c.evidence,
              });
          }
        }
        break;
      }
      case "suggest": {
        if (suppressSuggest) break;
        const who = forIds(c);
        // The mix is already confirmed: each side of the table gets its own suggestions.
        if (ctx.dietMix?.confirmed && (!who.length || (who.length === 1 && who[0] === root))) {
          const next: DietNext = { suggest: true, course: c.course, ...preferences(c), spice: null };
          const ops = dietTaskOps(dietCounts(audiences), next, mint("task", c.ref));
          ops.forEach((op, i) => {
            if (op.kind !== "openTask") return;
            if (i === 0) out.idMap[c.ref] = op.task.id;
            push({ id: i ? `${cid}:${i}` : cid, op, refs: [op.task.id, ...op.task.audienceIds], dependsOn: depsOf(c, op.task.audienceIds), evidence: c.evidence });
          });
          break;
        }
        const target = who.length ? who : [root];
        const existing = ctx.tasks.find((t) =>
          (t.status === "open" || t.status === "clarify") && t.purpose === "suggest" &&
          subset(target, t.audienceIds) && subset(t.audienceIds, target) &&
          (!c.course || !t.course || t.course === c.course),
        );
        if (existing) {
          out.idMap[c.ref] = existing.id;
          browse(c, existing);
          break;
        }
        const task: Task = {
          id: mint("task", c.ref),
          audienceIds: target,
          purpose: "suggest",
          course: c.course,
          prefs: preferences(c),
          status: "open",
          shown: [],
          rejected: [],
          page: 0,
        };
        out.idMap[c.ref] = task.id;
        push({ id: cid, op: { kind: "openTask", task }, refs: [task.id, ...target], dependsOn: depsOf(c, target), evidence: c.evidence });
        break;
      }
      case "decline":
      case "defer":
      case "more":
      case "neither": {
        const t = taskFor(c, c.op);
        if (!t) break;
        if (c.op === "decline" || c.op === "defer") push({ id: cid, op: { kind: c.op, taskId: t.id }, refs: [t.id], target: { id: t.id }, dependsOn: [], evidence: c.evidence });
        else browse(c, t);
        break;
      }
    }
  }

  // The safety net: words that matter but that no evidence covers hold the turn and ask.
  const evidence = [...reply.audiences.map((a) => a.evidence), ...reply.changes.map((c) => `${c.evidence} ${c.qty ?? ""} ${c.value ?? ""}`), reply.partyTotal !== null ? String(reply.partyTotal) : "", ...(dietAnswer ? [transcript] : [])];
  const allergyEvidence = reply.changes.filter((c) => (c.op === "restrict" || c.op === "relax") && (c.constraintType === "allergy" || c.constraintType === "exclude")).map((c) => `${c.evidence} ${c.value ?? ""}`);
  const cov = coverage(transcript, evidence, allergyEvidence);
  cov.allergens.forEach((allergen, i) => {
    const con: Constraint = { id: mint("con", `coverage:${i}`), subject: "meal", type: "allergy", value: allergen, strength: "restriction", confirmed: false, source: { kind: "host", turnId, evidence: allergen } };
    push({ id: `coverage:${i}`, op: { kind: "constraint", constraint: con }, refs: [con.id], dependsOn: [], evidence: allergen });
  });
  if (cov.uncovered.length) {
    out.hold = { terms: cov.uncovered };
    ask({ kind: "coverage", terms: cov.uncovered });
    intents.add("clarify");
  }
  // A bare group size starts the same tap-through flow as Plan a round. Never
  // interrupt an existing decision or turn a correction into a new request.
  const only = out.changes.length === 1 ? out.changes[0].op : null;
  if (only?.kind === "party" && (only.total ?? 0) > 1 && ctx.partyTotal === null &&
      !ctx.hasPending && !ctx.tasks.length && !ctx.lines.length && !ctx.dietMix && !dietKnown &&
      planning && !reply.changes.length && !reply.unresolved.length && !out.questions.length && !out.conflict) {
    ask({ kind: "diet_mix", rows: [], next: { suggest: true, course: null, spice: null } });
    intents.add("clarify");
  }
  // The bridge displays this while the next set of cards is being composed.
  if (out.changes.some(({ op }) => op.kind === "browse" && op.reject.length)) out.ack = "Sure, let me find some other ideas.";
  else if (out.changes.some(({ op }) => op.kind === "decline")) out.ack = "Of course, we can leave those for now.";
  out.intents = [...intents];
  const turnPrefs = Object.assign({}, ...valid.map(preferences));
  if (Object.keys(turnPrefs).length) out.prefs = turnPrefs;
  // "What is the paneer tikka?", "how does it compare with the kebab?": the dishes the reply names, by the catalogue.
  if (intents.has("explain") || intents.has("compare")) {
    const words = [reply.next.focus, ...reply.unresolved, ...reply.changes.map((c) => c.phrase)].filter((w): w is string => !!w);
    const ids: string[] = [];
    for (const w of words) {
      const r = resolvePhrase(w);
      if (r.kind === "one" && !ids.includes(r.dishId)) ids.push(r.dishId);
    }
    // Stage A sometimes returns the intent without separating the dish names from the
    // question. Only recover a complete, unambiguous answer using the catalogue.
    const comparing = intents.has("compare");
    const needed = comparing ? 2 : 1;
    if (ids.length < needed) {
      const subject = transcript.trim().replace(/^(?:what(?: is|'s) (?:the difference between )?|should I have |compare |tell me about )/i, "");
      const parts = comparing ? subject.split(/\s+(?:or|and|versus|vs\.?)\s+/i) : [subject];
      const matches = parts.map((part) => resolvePhrase(part)).flatMap((match) => match.kind === "one" ? [match.dishId] : []);
      if (parts.length === needed && new Set(matches).size === needed) ids.splice(0, ids.length, ...matches);
    }
    if (ids.length >= needed) out.focus = ids.slice(0, 2);
    else {
      // Asked about a dish we don't have ("what's mango lassi?"): no focus dish, and an unresolved phrase
      // that resolves to nothing at all. Ambiguous phrases (options) are not this case. The host says so
      // plainly over the model's ack, with the closest real alternatives; the model never invents a dish.
      const missing = reply.unresolved.find((w) => w.trim() && resolvePhrase(w).kind === "missing");
      if (missing) {
        const alternatives = closestAlternatives(missing);
        out.notOnMenu = { phrase: missing.trim(), alternatives };
        out.ack = notOnMenuLine(missing, alternatives.length > 0);
      } else {
        out.ack = comparing ? "Which dishes would you like to compare?" : "Which dish would you like to hear about?";
      }
    }
  }
}
