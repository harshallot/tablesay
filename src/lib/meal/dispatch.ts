// The dispatcher: the only writer. Text, voice, a tap (@Do), a stepper or a shell control comes in; every write
// is one guarded commit through the store. Taps are looked up in the active turn's actionMap and re-checked by
// the reducer against the meal as it is now. Language goes to /api/v4/turn; the reply is rebased onto the latest
// meal and committed change by change. Only sensitive or uncertain speech waits for a tap.
import { FAVOURITES } from "../../data/menu-home";
import { componentFor } from "./elicitation";
import { buildView, cardName, doneText, mergeDidPhrases, sid, waiterDidPhrases, type Brief, type View, type ViewInput } from "./openui/brief";
import { modelBrief, programVisible, spliceHost } from "./openui/modelbrief";
import { validateProgram } from "./openui/validate";
import { uuid, MENU_VERSION, REGISTRY_VERSION } from "./fresh";
import { compactContext } from "./project";
import { rebase, type Change } from "./rebase";
import { STAFF_APPROVED } from "./types";
import { commit, getMeal, opFor } from "./store";
import { activeTurn, turnFor } from "./turnlog";
import { STAGE_B_BUDGET_MS } from "./turn/stageb";
import { needsStageB, type ComposeMode, type Tokens, type TurnResponse } from "./turn/serve";
import type { BoundAction, Meal, OpBody, OpResult, Problem, Turn } from "./types";

export type Post = (body: { json: unknown; audio?: Blob }, signal?: AbortSignal) => Promise<TurnResponse | { error: string }>;

const defaultPost: Post = async ({ json, audio }, signal) => {
  let res: Response;
  if (audio) {
    const fd = new FormData();
    fd.append("envelope", JSON.stringify(json));
    fd.append("audio", audio, "note.wav");
    res = await fetch("/api/v4/turn", { method: "POST", body: fd, signal });
  } else res = await fetch("/api/v4/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json), signal });
  const body = await res.json().catch(() => ({ error: "unreadable" }));
  return res.ok ? (body as TurnResponse) : { error: (body as { error?: string }).error ?? `http_${res.status}` };
};

let post: Post = defaultPost;
let seq = 0;

// ---------- which arm composes (phase 4) ----------

let mode: ComposeMode = "a+composer";
/** The arm in use: the route's GET says, and evaluation runs set it per session. */
export function setComposeMode(m: ComposeMode) {
  mode = m;
}
export const composeMode = () => mode;

export type PostB = (brief: ReturnType<typeof modelBrief>, signal: AbortSignal) => Promise<{ program: string | null; ms: number; tokens?: Tokens; reason?: string }>;
const defaultPostB: PostB = async (brief, signal) => {
  const res = await fetch("/api/v4/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stage: "b", contractVersion: 1, eventId: `evb_${uuid()}`, registryVersion: REGISTRY_VERSION, brief }), signal });
  const body = await res.json().catch(() => null);
  return body && typeof body === "object" ? body : { program: null, ms: 0, reason: `http_${res.status}` };
};
let postB: PostB = defaultPostB;
export function __setPostB(p: PostB | null) {
  postB = p ?? defaultPostB;
}

/** One turn's timings, for the experiment. Memory only; nothing here holds what the guest said. */
export interface TurnTiming {
  turnId: string;
  mode: ComposeMode;
  input: "text" | "voice" | "tap";
  /** From sending to the reply (the acknowledgement shows then). */
  ackMs: number | null;
  /** From sending to the first screen with an action on it. */
  usableMs: number | null;
  aMs: number | null;
  bMs: number | null;
  source: "composer" | "model";
  fallback?: string;
  tokens: { a?: Tokens; b?: Tokens };
  /** The model's program as it came, and the spliced one that was checked (evaluation only). */
  modelProgram?: string | null;
  /** A stage B program that came after the budget (evaluation builds let the call run on). */
  late?: { ms: number; program: string | null; valid: boolean | null; reason?: string };
  /** Spoken turns: from "Looks right" to the composed screen. */
  afterConfirmMs?: number;
  /** Evaluation builds: settles once a late stage B reply has been recorded. */
  settled?: Promise<void>;
}
const timings: TurnTiming[] = [];
export const __timings = () => timings;
export const __clearTimings = () => void timings.splice(0);
const evalBuild = () => process.env.NEXT_PUBLIC_TABLESAY_EVAL === "1";
/** Tests replace the network with recorded replies. */
export function __setPost(p: Post | null) {
  post = p ?? defaultPost;
}

export interface Outcome {
  ok: boolean;
  label?: string;
  problem?: Problem | "stale" | "network";
  /** A shell control the tap asked for. */
  control?: "menu" | "edit" | "order" | "dismiss";
  taskId?: string;
  /** Lines this action added or changed, for the glow. */
  changed: string[];
}

/** Transient presentation inputs. Pending questions live in the meal and survive reloads. */
const inputs = new Map<string, Omit<ViewInput, "meal" | "turnId" | "newLineId">>();
const lineIdFor = (turnId: string) => (key: string) => `ln_${turnId.slice(-8)}_${key.slice(-24)}_${uuid().slice(0, 6)}`;

type Program = { program: string | null; reason?: string };

/**
 * The waiter line is host-written from what the turn actually did, so a model's program never gets to
 * word it: spliceHost keeps the model's line, and this puts the brief's line back over it before
 * validation. (modelBrief does not carry the line and stage B still asks for one; that prompt change
 * belongs to modelbrief/stageb, but the shown line is the host's either way.) Null when there is no
 * root Turn line to replace, which the caller treats as a parse failure and falls back to the composer.
 */
export function withHostLine(program: string, line: string): string | null {
  const root = /\broot\s*=\s*Turn\(("(?:[^"\\]|\\.)*")/;
  if (!root.test(program)) return null;
  return program.replace(root, () => `root = Turn(${JSON.stringify(line)}`);
}

/**
 * A turn composed by a model: the brief is built from the meal as it is, the program is fetched (stage B) or
 * taken (single), the host's sections are spliced in, and the whole is validated against that brief and again
 * against the brief rebuilt with the dishes the program shows. Any failure, a meal that changed meanwhile, or a
 * missed budget writes the composer's turn instead. Returns how the turn was composed.
 */
async function writeModelTurn(
  turnId: string,
  input: Turn["input"],
  x: Omit<ViewInput, "meal" | "turnId" | "newLineId">,
  did: string[],
  fetchProgram: (view: View) => Promise<Program>,
): Promise<{ source: "model" | "composer"; fallback?: string; program?: string | null }> {
  const stageB = mode === "a+b";
  const m = getMeal();
  // x.didPhrases is only what this write committed; the turn's earlier phrases accumulate from its inputs.
  const phrases = mergeDidPhrases(inputs.get(turnId)?.didPhrases ?? [], x.didPhrases ?? []);
  const view = buildView({ ...x, didPhrases: phrases, meal: m, turnId, newLineId: lineIdFor(turnId), offerMax: mode === "single" ? 24 : undefined });
  const got = await fetchProgram(view).catch(() => ({ program: null, reason: "network" }) as Program);
  const fallback = (reason: string) => {
    const outcome = reason === "timeout" ? "b_timeout" : "b_rejected";
    writeTurn(turnId, input, x, did, stageB ? outcome : "composer");
    return { source: "composer" as const, fallback: reason, program: got.program };
  };
  if (!got.program) return fallback(got.reason ?? "empty");
  if (getMeal().rev !== m.rev) return fallback("stale");
  const prev = activeTurn(m)?.program ?? null;
  const hosted = spliceHost(got.program, view.brief, prev);
  const spliced = hosted && withHostLine(hosted, view.brief.line);
  if (!spliced) return fallback("parse");
  const first = validateProgram(spliced, view.brief);
  if (!first.ok) return fallback(first.why);
  // The program's dishes are what the guests see: they go into the tasks' shown and visible, then the brief is
  // rebuilt from that and the program checked again, so every option on screen matches the meal as written.
  const shows = programVisible(spliced);
  for (const t of view.brief.tasks) {
    const task = getMeal().tasks.find((y) => y.id === t.taskId);
    const ids = shows.get(t.taskId);
    // An in-task comparison is temporary. Back must restore the full page of ideas.
    if (!task || !ids || t.compare) continue;
    commit(opFor({ kind: "showTask", taskId: task.id, page: task.page, ids }));
  }
  const again = buildView({ ...x, didPhrases: phrases, meal: getMeal(), turnId, newLineId: lineIdFor(turnId), offerMax: mode === "single" ? 24 : undefined });
  const second = validateProgram(spliced, again.brief);
  if (!second.ok) return fallback(`rebrief_${second.why}`);
  // The rebuilt brief's line is the current one; swap it in and check the whole again before showing.
  const relined = withHostLine(second.program, again.brief.line);
  const checked = relined ? validateProgram(relined, again.brief) : second;
  inputs.set(turnId, { ...x, didPhrases: phrases, focus: again.brief.focus ?? undefined });
  const sofar = [...(getMeal().turns.find((t) => t.turnId === turnId)?.did ?? []), ...did].slice(-12);
  commit(opFor({ kind: "turn", turn: { turnId, input, focus: again.brief.focus, program: checked.ok ? checked.program : second.program, actionMap: again.actionMap, status: "active", generated: "model", ...(stageB ? { composer: "b" as const } : {}), facts: again.facts, ...(sofar.length ? { did: sofar } : {}) } }));
  return { source: "model", program: got.program };
}

/** Stage B within the budget. Evaluation builds keep listening after it, to record how late programs fare. */
function stageBFetcher(t: TurnTiming): (view: View) => Promise<Program> {
  return (view) => {
    const brief = modelBrief(view.brief, getMeal());
    const ctrl = new AbortController();
    const t0 = Date.now();
    const call = postB(brief, ctrl.signal).then((r) => {
      t.bMs = r.ms ?? Date.now() - t0;
      if (r.tokens) t.tokens.b = r.tokens;
      return r;
    });
    return new Promise<Program>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        if (!evalBuild()) ctrl.abort();
        else
          t.settled = call
            .then((r) => {
              const spliced = r.program ? spliceHost(r.program, view.brief) : null;
              t.late = { ms: Date.now() - t0, program: r.program, valid: spliced ? validateProgram(spliced, view.brief).ok : r.program ? false : null };
              if (r.reason) t.late = { ...t.late, reason: r.reason } as TurnTiming["late"];
            })
            .catch(() => {});
        resolve({ program: null, reason: "timeout" });
      }, STAGE_B_BUDGET_MS);
      call.then(
        (r) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ program: r.program, reason: r.reason });
        },
        () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({ program: null, reason: "network" });
        },
      );
    });
  };
}

function writeTurn(turnId: string, input: Turn["input"], x: Omit<ViewInput, "meal" | "turnId" | "newLineId">, did: string[] = [], composer?: Turn["composer"]): void {
  let m = getMeal();
  // What the turn changed so far, kept across its rewrites, so its folded line says what it did.
  const prior = m.turns.find((t) => t.turnId === turnId);
  const sofar = [...(prior?.did ?? []), ...did].slice(-12);
  // x.didPhrases is only what this write committed; earlier phrases for the turn accumulate, deduped
  // and capped, so the waiter line keeps mentioning everything the turn did across its rewrites.
  const phrases = mergeDidPhrases(inputs.get(turnId)?.didPhrases ?? [], x.didPhrases ?? []);
  const view = buildView({ ...x, didPhrases: phrases, meal: m, turnId, newLineId: lineIdFor(turnId) });
  for (const w of view.taskWrites) commit(opFor(w));
  m = getMeal();
  // Task bookkeeping changed what is visible: build once more against the meal as now written.
  const again = view.taskWrites.length ? buildView({ ...x, didPhrases: phrases, meal: m, turnId, newLineId: lineIdFor(turnId) }) : view;
  inputs.set(turnId, { ...x, didPhrases: phrases, focus: again.brief.focus ?? undefined });
  for (const k of [...inputs.keys()].slice(0, -20)) inputs.delete(k);
  commit(opFor(turnFor(again, turnId, input, sofar, composer ?? prior?.composer)));
}

const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

const changedLines = (before: Meal, after: Meal) =>
  after.lines.filter((l) => { const b = before.lines.find((x) => x.lineId === l.lineId); return !b || b.ver !== l.ver || b.qty !== l.qty; }).map((l) => l.lineId);

function commitOp(op: OpBody, opId: string): OpResult {
  const m = getMeal();
  const lineId = "lineId" in op && typeof op.lineId === "string" ? op.lineId : null;
  const ver = lineId ? m.lines.find((l) => l.lineId === lineId)?.ver : undefined;
  return commit(opFor(op, { opId, ...(ver !== undefined && (op.kind === "setQty" || op.kind === "remove" || op.kind === "replace") ? { expectedVer: ver } : {}), at: Date.now() }));
}

// ---------- language ----------

/** Count additions across the whole utterance, including lines waiting for a group or quantity check. */
function needsVoiceCheck(r: TurnResponse, meal: Meal) {
  if (r.unclear || r.notOnMenu) return true;
  if (r.intents.includes("compare") && (r.focus?.length ?? 0) < 2) return true;
  if (r.intents.includes("explain") && !r.focus?.length) return true;
  let added = 0;
  for (const { op } of r.changes) {
    if (op.kind === "constraint" && ["allergy", "diet"].includes(op.constraint.type)) return true;
    if (op.kind === "audience" && op.audience.rules.some((rule) => rule !== "kids")) return true;
    if (op.kind === "stage") for (const line of op.lines) added += line.qty;
    if (op.kind === "step") added += Math.max(0, op.delta);
    if (op.kind === "setQty") added += Math.max(0, op.qty - (meal.lines.find((l) => l.lineId === op.lineId)?.qty ?? 0));
    if (op.kind === "replace") added += op.with.qty;
  }
  for (const q of r.questions) {
    if (q.kind === "missing_dish" || q.kind === "which_dish") return true;
    if (q.kind === "confirm_relax" && q.change.op.kind === "constraint" && ["allergy", "diet"].includes(q.change.op.constraint.type)) return true;
    if (q.kind === "confirm_qty") added += q.said;
    if (q.kind === "which_audience") added += q.qty;
  }
  return added > 4;
}

/** A typed or spoken turn. Resolves once the reply is in and committed (or shown as a question). */
export async function sendTurn(
  input: { text: string } | { audio: Blob },
  opts: { signal?: AbortSignal; correctsTurnId?: string; onAck?: (ack: string | null) => void; /** Replays only: the recorded event id, so minted ids repeat. */ eventId?: string } = {},
): Promise<{ turnId: string; response: TurnResponse | null; applied: number; held: number; timing: TurnTiming }> {
  const m = getMeal();
  const sent = Date.now();
  const eventId = opts.eventId ?? `evt_${uuid()}`;
  // The same id the route gives the turn's changes, so a folded turn can find what it did.
  const turnId = `turn_${eventId}`;
  const voice = "audio" in input;
  const envelope = {
    contractVersion: 1, eventId, mealId: m.mealId, baseRev: m.rev, seq: ++seq, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en",
    input: voice ? { audio: true } : { text: input.text }, context: compactContext(m), ...(opts.correctsTurnId ? { correctsTurnId: opts.correctsTurnId } : {}),
    ...(evalBuild() ? { compose: mode } : {}),
  };
  const timing: TurnTiming = { turnId, mode, input: voice ? "voice" : "text", ackMs: null, usableMs: null, aMs: null, bMs: null, source: "composer", tokens: {} };
  timings.push(timing);
  if (timings.length > 200) timings.shift();
  const usable = () => (timing.usableMs = Date.now() - sent);
  let r: TurnResponse | { error: string };
  try {
    r = await post({ json: envelope, ...(voice ? { audio: input.audio } : {}) }, opts.signal);
  } catch (e) {
    r = { error: (e as Error).name === "AbortError" ? "cancelled" : "network" };
  }
  const kind = voice ? "voice" : "text";
  const said = voice ? undefined : input.text;
  timing.ackMs = Date.now() - sent;
  if ("error" in r) {
    if (r.error !== "cancelled") writeTurn(turnId, { kind, ...(said ? { text: said } : {}) }, { response: { status: "error", questions: [], intents: [], changes: [] } });
    usable();
    return { turnId, response: null, applied: 0, held: 0, timing };
  }
  timing.aMs = r.provenance?.a?.ms ?? null;
  if (r.provenance?.a?.tokens) timing.tokens.a = r.provenance.a.tokens;
  opts.onAck?.(r.ack ?? null);
  const text = said ?? r.transcript;
  if (r.status !== "ok") {
    writeTurn(turnId, { kind, ...(text ? { text } : {}) }, { response: r });
    usable();
    return { turnId, response: r, applied: 0, held: 0, timing };
  }
  const asks: Extract<OpBody, { kind: "askPending" }>[] = [];
  const notices: TurnResponse["questions"] = [];
  for (const payload of r.questions) {
    if (payload.kind === "refused" || (payload.kind === "missing_dish" && !payload.closest)) {
      notices.push(payload);
      continue;
    }
    if ((payload.kind === "which_line" || payload.kind === "which_task" || payload.kind === "which_dish") && !payload.options.length) continue;
    asks.push({ kind: "askPending", question: { id: payload.id, kind: payload.kind, payload, askedTurnId: turnId, createdAt: sent } });
  }
  // Keep a new headcount and its planning prompt in one Undo, including after voice review.
  const first = r.changes[0];
  const followUp = asks.length === 1 ? asks[0].question : null;
  if (r.changes.length === 1 && first.op.kind === "party" && followUp?.payload.kind === "diet_mix" && followUp.payload.next.suggest) {
    r = { ...r, changes: [{ ...first, op: { ...first.op, followUp } }] };
    asks.pop();
  }
  const response = { ...r, questions: notices };
  if (voice && needsVoiceCheck(r, m)) {
    // A missing dish can have a question or alternatives but no changes to commit.
    writeTurn(turnId, { kind, ...(text ? { text } : {}) }, { response: { ...response, questions: [] },
      heard: { changes: r.changes, asks, transcript: text ?? "", source: "voice" } });
    heldResponses.set(turnId, response);
    usable();
    return { turnId, response: r, applied: 0, held: r.changes.length, timing };
  }
  // Unaccounted safety words still require clarification. Keep protective allergy holds,
  // but don't place the disputed order or show a speech review for typed text.
  const changes = r.hold ? r.changes.filter(({ op }) =>
    op.kind === "constraint" && op.constraint.type === "allergy" && !op.remove) : r.changes;
  const rb = rebase(changes, getMeal());
  let applied = 0;
  const conflicts: Change[] = rb.conflicts.map((c) => c.change);
  const done: string[] = [];
  const phrases: string[] = [];
  for (const c of rb.apply) {
    const before = getMeal();
    const res = commit(opFor(c.op, { opId: `${eventId}:${c.id}`, ...(c.target?.ver !== undefined ? { expectedVer: c.target.ver } : {}), at: Date.now() }));
    if (res.ok) {
      applied++;
      done.push(...doneText(before, c.op));
      phrases.push(...waiterDidPhrases(before, c.op));
    } else conflicts.push(c);
  }
  for (const ask of asks) {
    // A DietMix answer replaces the editor question it answers, under the same id.
    if (getMeal().pending.some((q) => q.id === ask.question.id))
      commit(opFor({ kind: "resolvePending", id: ask.question.id }, { opId: `${eventId}:reask:${ask.question.id}` }));
    commit(opFor(ask, { opId: `${eventId}:ask:${ask.question.id}` }));
  }
  const kinds = rb.apply.map((c) => c.op.kind);
  const did = kinds.includes("stage") ? "added" : kinds.some((k) => k === "setQty" || k === "step" || k === "replace" || k === "remove") ? "changed" : kinds.includes("browse") ? "browsed" : applied ? "noted" : null;
  await compose(turnId, { kind, ...(text ? { text } : {}) }, { response, conflicts, did, didPhrases: phrases, ...focusOf(r) }, done, r, timing);
  usable();
  return { turnId, response: r, applied, held: 0, timing };
}

/**
 * A language turn that asked what a dish is, or to compare two, shows them; the dishes come from the
 * reply's checked focus. A compare of exactly two dishes is one DishCompare: inside an open task when
 * both dishes are visible in it, otherwise task-less, staged for the whole table on a pick.
 */
function focusOf(r: TurnResponse): Pick<ViewInput, "explain" | "compare" | "notOnMenu"> {
  const ids = [...new Set(r.focus ?? [])].slice(0, 2);
  if (r.notOnMenu && !ids.length) return { notOnMenu: r.notOnMenu };
  if (r.intents.includes("compare") && ids.length === 2) {
    const prefs = r.prefs ?? Object.assign({}, ...r.changes.flatMap((c) =>
      c.op.kind === "openTask" ? [c.op.task.prefs] : c.op.kind === "updatePrefs" ? [c.op.prefs] : []));
    const task = getMeal().tasks.find((t) =>
      (t.status === "open" || t.status === "clarify") && t.visible?.page === t.page && ids.every((id) => t.visible!.ids.includes(id)));
    return { compare: { ...(task ? { taskId: task.id } : {}), dishIds: ids, ...(Object.keys(prefs).length ? { prefs } : {}) } };
  }
  return ids.length && r.intents.includes("explain") ? { explain: ids } : {};
}

const heldResponses = new Map<string, TurnResponse>();

/** Writes a language turn by the arm in use: the composer, stage B within its budget, or the single arm's program. */
async function compose(turnId: string, input: Turn["input"], x: Omit<ViewInput, "meal" | "turnId" | "newLineId">, done: string[], r: TurnResponse, timing: TurnTiming) {
  const open = getMeal().tasks.filter((t) => t.status === "open" || t.status === "clarify").length;
  if (mode === "single" && r.program !== undefined) {
    const out = await writeModelTurn(turnId, input, x, done, async () => ({ program: r.program ?? null, reason: r.program ? undefined : "empty" }));
    Object.assign(timing, { source: out.source, fallback: out.fallback, ...(evalBuild() ? { modelProgram: out.program ?? null } : {}) });
    return;
  }
  if (mode === "a+b" && needsStageB(r, open)) {
    const out = await writeModelTurn(turnId, input, x, done, stageBFetcher(timing));
    Object.assign(timing, { source: out.source, fallback: out.fallback, ...(evalBuild() ? { modelProgram: out.program ?? null } : {}) });
    return;
  }
  writeTurn(turnId, input, x, done);
}

/**
 * The table's "Looks right" on spoken changes, when a model composes: the changes go in, then the turn is
 * composed by the arm in use. Every other tap goes through tap(), which never calls a model.
 */
export async function confirmHeard(actionId = "q_heard_yes"): Promise<Outcome> {
  const t = activeTurn(getMeal());
  const r = t ? heldResponses.get(t.turnId) : undefined;
  if (!t || !r || mode === "a+composer" || t.actionMap[actionId]?.kind !== "ops") return tap(actionId);
  const before = getMeal();
  const a = t.actionMap[actionId] as Extract<BoundAction, { kind: "ops" }>;
  if (!a.ops.length) return tap(actionId);
  const done: string[] = [];
  const phrases: string[] = [];
  let last: OpResult = { ok: false, problem: "invalid" };
  for (let i = 0; i < a.ops.length; i++) {
    const now = getMeal();
    last = commitOp(a.ops[i], `${t.turnId}:${actionId}:${hash(t.program ?? "")}:${i}`);
    if (!last.ok) break;
    if (getMeal().rev !== now.rev) {
      done.push(...doneText(now, a.ops[i]));
      phrases.push(...waiterDidPhrases(now, a.ops[i]));
    }
  }
  if (!last.ok) return { ok: false, problem: last.problem, changed: [] };
  heldResponses.delete(t.turnId);
  const kinds = a.ops.map((o) => o.kind);
  const did = kinds.includes("stage") ? "added" : kinds.some((k) => k === "setQty" || k === "step" || k === "replace" || k === "remove") ? "changed" : kinds.includes("browse") ? "browsed" : "noted";
  const x = inputs.get(t.turnId) ?? {};
  const timing = timings.find((y) => y.turnId === t.turnId) ?? { turnId: t.turnId, mode, input: "voice" as const, ackMs: null, usableMs: null, aMs: null, bMs: null, source: "composer" as const, tokens: {} };
  const started = Date.now();
  await compose(t.turnId, t.input, { ...x, ...confirmedVoice(r), did, didPhrases: phrases }, done, r, timing);
  timing.afterConfirmMs = Date.now() - started;
  return { ok: true, label: last.label, changed: changedLines(before, getMeal()) };
}

function confirmedVoice(r: TurnResponse) {
  return { heard: null, response: r, ...focusOf(r) };
}

// ---------- taps ----------

/** A tap on @Do(actionId). Anything the screen sent besides the id is ignored. */
export function tap(actionId: string): Outcome {
  const before = getMeal();
  const t = activeTurn(before);
  const a: BoundAction | undefined = t?.actionMap[actionId];
  if (!t || !a) return { ok: false, problem: "stale", changed: [] };
  const x = inputs.get(t.turnId) ?? {};
  const pending = before.pending.find((q) => actionId.startsWith(`q_${sid(q.id)}_`));
  const receipt = pending && { turnId: t.turnId, component: componentFor(pending.kind), summary: "label" in a && a.label || "Answered" };
  const added = t.facts?.added;
  // didPhrases in x are the turn's accumulated phrases; writeTurn re-adds them from inputs, so only
  // what this tap commits goes in the new write.
  const rest = { ...x, didPhrases: undefined, addedCard: added?.kind === "added" ? added : undefined, response: x.response && { ...x.response, ack: undefined }, heard: actionId.startsWith("q_heard") ? null : x.heard, explain: [], compare: null, notOnMenu: null };
  if (pending && (a.kind === "shell" || a.kind === "intent")) {
    const result = commit(opFor({ kind: "resolvePending", id: pending.id, answer: receipt }));
    if (!result.ok) return { ok: false, problem: result.problem, changed: [] };
  }
  switch (a.kind) {
    case "op":
    case "ops": {
      const ops = a.kind === "op" ? [a.op] : a.ops;
      const held = actionId === "q_heard_yes" ? heldResponses.get(t.turnId) : undefined;
      if (held && !ops.length) {
        writeTurn(t.turnId, t.input, confirmedVoice(held));
        heldResponses.delete(t.turnId);
        return { ok: true, changed: [] };
      }
      let last: OpResult = { ok: false, problem: "invalid" };
      const done: string[] = [];
      const phrases: string[] = [];
      for (let i = 0; i < ops.length; i++) {
        const now = getMeal();
        // One id per tap on this version of the turn: a double tap on the same screen is one write.
        const op = ops[i];
        const answer = pending && i === ops.length - 1;
        // An Undo can put the same chip on an identical screen again.
        // DietMix steppers/chips are meant to be tapped repeatedly on the same screen.
        const version = pending || op.kind === "editQuestion" || op.kind === "undo" || actionId.startsWith("dm_") ? before.rev : hash(t.program ?? "");
        last = commitOp(answer ? { ...op, answer: receipt, resolves: [...(op.resolves ?? []), pending.id] } : op, `${t.turnId}:${actionId}:${version}${ops.length > 1 ? `:${i}` : ""}`);
        if (!last.ok) break;
        // A replayed tap changes nothing, so it adds nothing to what the turn did.
        if (getMeal().rev !== now.rev) {
          done.push(...doneText(now, ops[i]));
          phrases.push(...waiterDidPhrases(now, ops[i]));
        }
      }
      const after = getMeal();
      if (!last.ok) return { ok: false, problem: last.problem, changed: [] };
      const lastOp = ops.at(-1)!;
      const kind = lastOp.kind;
      // Only a tap on a visible card pauses the handoff. A named order still advances immediately.
      if (lastOp.kind === "stage" && lastOp.fulfils && t.program?.includes(cardName(lastOp.fulfils, lastOp.lines[0].dishId))) {
        rest.addedCard = { kind: "added", lineId: lastOp.lines[0].lineId, taskId: lastOp.fulfils };
      }
      const did = kind === "stage" ? "added" : kind === "replace" || kind === "setQty" || kind === "step" || kind === "remove" ? "changed" : kind === "browse" ? "browsed" : kind === "decline" ? "declined" : kind === "defer" ? "deferred" : null;
      const browse = ops.find((op) => op.kind === "browse");
      if (held) heldResponses.delete(t.turnId);
      writeTurn(t.turnId, t.input, { ...rest, ...(held ? confirmedVoice(held) : {}), ...(browse ? { focus: browse.taskId } : {}), did, didPhrases: phrases }, done);
      return { ok: true, label: kind === "editQuestion" || kind === "undo" ? undefined : last.label, changed: changedLines(before, after) };
    }
    case "intent": {
      if (a.intent === "focus" || a.intent === "focusQuestion") {
        const selected = a.intent === "focus" ? { focus: a.taskId, addedCard: undefined } : { questionId: a.questionId };
        writeTurn(t.turnId, t.input, { ...rest, ...selected, did: null });
        return { ok: true, changed: [] };
      }
      if (a.intent === "explain" && a.dishIds?.length) {
        writeTurn(`turn_${uuid()}`, { kind: "tap" }, { explain: a.dishIds });
        return { ok: true, changed: [] };
      }
      if (a.intent === "compare" && a.taskId && a.dishIds?.length === 2) {
        writeTurn(`turn_${uuid()}`, { kind: "tap" }, { compare: { taskId: a.taskId, dishIds: a.dishIds } });
        return { ok: true, changed: [] };
      }
      return { ok: true, changed: [] };
    }
    case "decision":
      return { ok: true, changed: [] };
    case "shell":
      if (pending || a.control === "dismiss") writeTurn(t.turnId, t.input, rest);
      return { ok: true, control: a.control, taskId: a.taskId, changed: [] };
  }
}

// ---------- the tray, the menu and the server view ----------

function refresh(did: ViewInput["did"], phrases: string[] = []) {
  const t = activeTurn(getMeal());
  const added = t?.facts?.added;
  // As in tap(): accumulated phrases live in inputs and writeTurn re-adds them; pass only the new ones.
  if (t) writeTurn(t.turnId, t.input, { ...(inputs.get(t.turnId) ?? {}), didPhrases: phrases, addedCard: added?.kind === "added" ? added : undefined, did });
  else writeTurn(`turn_${uuid()}`, { kind: "tap" }, { did, didPhrases: phrases });
}

function control(op: OpBody, opId: string, did: ViewInput["did"], expectedVer?: number): Outcome {
  const before = getMeal();
  const r = commit(opFor(op, { opId, at: Date.now(), ...(expectedVer !== undefined ? { expectedVer } : {}) }));
  if (!r.ok) return { ok: false, problem: r.problem, changed: [] };
  refresh(did, getMeal().rev !== before.rev ? waiterDidPhrases(before, op) : []);
  return { ok: true, label: r.label, changed: changedLines(before, getMeal()) };
}

/** The absolute quantity the card showed, guarded by the version the guest saw. */
export const setQty = (lineId: string, qty: number, expectedVer: number) =>
  control({ kind: "setQty", lineId, qty }, `qty_${uuid()}`, "changed", expectedVer);

/** A stepper tap. Two deliberate taps count twice: each has its own op id. */
export const step = (lineId: string, delta: number) => control({ kind: "step", lineId, delta }, `step_${uuid()}`, "changed");
export const removeLine = (lineId: string) => control({ kind: "remove", lineId }, `remove_${uuid()}`, "changed", getMeal().lines.find((l) => l.lineId === lineId)?.ver);
export const undo = () => control({ kind: "undo" }, `undo_${uuid()}`, "undid");

/** Adds a dish from the menu sheet for the given groups (the table when none). */
export function addFromMenu(dishId: string, audienceIds: string[] = []): Outcome {
  const m = getMeal();
  const roundId = m.rounds.filter((r) => r.channel === "draft").at(-1)?.roundId ?? `round_${m.rounds.length + 1}`;
  return control({ kind: "stage", roundId, lines: [{ lineId: `ln_${uuid()}`, dishId, qty: 1, audienceIds, prep: null, note: null }], source: { kind: "guest" } }, `menu_${uuid()}`, "added");
}

/** Shell actions are host controls, outside model programs. Never edit a group's or a customised line. */
export function favouriteLine(m: Meal, dishId: string) {
  const draft = m.rounds.filter((r) => r.channel === "draft").at(-1);
  const root = m.audiences.find((a) => a.relation.kind === "root");
  return m.lines.find((l) => l.roundId === draft?.roundId && l.dishId === dishId && l.status === "proposed" &&
    !l.prep && !l.note && l.audienceIds.length === 1 && l.audienceIds[0] === root?.id);
}

export function homeAction(id: string): Outcome {
  const m = getMeal();
  if (id === "home_plan") {
    const existing = m.pending.find((q) => q.kind === "diet_mix" || q.kind === "party_size");
    if (existing) {
      if (existing.payload.kind === "diet_mix" && existing.payload.confirmed) {
        return control({ kind: "editQuestion", question: { ...existing.payload, confirmed: false } }, `edit_${uuid()}`, null);
      }
      writeTurn(`turn_${uuid()}`, { kind: "tap" }, { questionId: `q_${sid(existing.id)}` });
      return { ok: true, changed: [] };
    }
    // Plan a round and a standalone group size both start with who eats what, then ideas.
    const turnId = `turn_${uuid()}`;
    const questionId = `plan_${uuid()}`;
    const payload = {
      id: questionId, kind: "diet_mix" as const,
      rows: (["jain", "vegan"] as const).filter((rule) => m.audiences.some((a) => a.rules.includes(rule))),
      next: { suggest: true, course: null, spice: null },
    };
    const r = commit(opFor({ kind: "askPending", question: {
      id: questionId, kind: payload.kind, payload, askedTurnId: turnId, createdAt: Date.now(),
    } }));
    if (!r.ok) return { ok: false, problem: r.problem, changed: [] };
    writeTurn(turnId, { kind: "tap" }, { questionId: `q_${sid(questionId)}` });
    return { ok: true, changed: [] };
  }
  for (const { key, dishId } of FAVOURITES) {
    const line = favouriteLine(m, dishId);
    if (id === `home_${key}_inc`) return line ? setQty(line.lineId, line.qty + 1, line.ver) : addFromMenu(dishId);
    if (id === `home_${key}_dec` && line) return setQty(line.lineId, line.qty - 1, line.ver);
  }
  return { ok: false, problem: "stale", changed: [] };
}

/** The proposal's revision: the same proposed lines at the same versions give the same save id. */
export function saveId(m: Meal, roundId: string): string {
  const ls = m.lines.filter((l) => l.roundId === roundId && l.status === "proposed").map((l) => `${l.lineId}@${l.ver}`).sort().join(",");
  return `save_${roundId}_${hash(ls)}`;
}

/** Send, step two: save the round (one fixed op id per proposal revision), then show it to the server. */
export function send(roundId: string): Outcome {
  const before = getMeal();
  const s = commit(opFor({ kind: "saveRound", roundId }, { opId: saveId(before, roundId), at: Date.now() }));
  if (!s.ok) return { ok: false, problem: s.problem, changed: [] };
  const phrases = getMeal().rev !== before.rev ? waiterDidPhrases(before, { kind: "saveRound", roundId }) : [];
  const mid = getMeal();
  const shown = commit(opFor({ kind: "showServer", roundId }, { opId: `show_${roundId}`, at: Date.now() }));
  if (shown.ok && getMeal().rev !== mid.rev) phrases.push(...waiterDidPhrases(mid, { kind: "showServer", roundId }));
  refresh("saved", phrases);
  return { ok: shown.ok, label: shown.ok ? "Shown to your server" : s.label, changed: changedLines(before, getMeal()) };
}

export type StaffAction = { kind: "serverConfirm"; roundId: string } | { kind: "releaseHold"; holdId: string };

/** One PIN check per action. Keep the target here on the phone and refuse a changed meal,
 * even if another tab changed it while the staff member was entering the PIN. */
export async function staffAction(action: StaffAction, reviewed: Meal, pin: string, signal?: AbortSignal): Promise<Outcome> {
  const failed = (problem: Outcome["problem"]): Outcome => ({ ok: false, problem, changed: [] });
  if (reviewed !== getMeal()) return failed("stale");
  try {
    const result = await fetch("/api/v4/staff", {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", redirect: "error",
      body: JSON.stringify({ kind: action.kind, pin }), signal,
    });
    if (result.status !== 204) return failed(result.status === 403 ? "not_server_view" : "network");
  } catch {
    return failed("network");
  }
  if (signal?.aborted || reviewed !== getMeal()) return failed("stale");
  const approval = { by: STAFF_APPROVED, reviewedStamp: reviewed.stamp, at: Date.now() } as const;
  return action.kind === "serverConfirm"
    ? control({ kind: "serverConfirm", roundId: action.roundId, ...approval }, `confirm_${action.roundId}`, "saved")
    : control({ kind: "releaseHold", holdId: action.holdId, ...approval }, `release_${action.holdId}`, null);
}

/** Opens the first turn of a visit. */
export function welcome() {
  if (!activeTurn(getMeal())) writeTurn(`turn_${uuid()}`, { kind: "tap" }, {});
}
