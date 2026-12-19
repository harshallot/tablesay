// Server side of the decision view. The phone sends only the decision it already worked out (its kind, the
// dish ids it may show, the refinements it offers), never the diner's own words. A model arranges the pieces;
// the answer is checked here and again on the phone. No key, no answer in time or a failed check: the phone's
// own arrangement stays.
import { CONTENT } from "@/data/content";
import { DISH_BY_ID } from "@/data/menu";
import { ask, unfence } from "@/lib/guide/arrange";
import { SHAPES, validateAsk, type AskBrief } from "./compose";
import type { Decision } from "./decide";
import { ASK_SYSTEM_PROMPT, askSchema } from "./serverLibrary";

const TIMEOUT_MS = 9000;
const KINDS = new Set(Object.keys(SHAPES));
const REFINES = new Set(["mild", "veg", "under-300", "smaller", "more"]);

export function sanitizeBrief(raw: unknown): AskBrief | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !KINDS.has(r.kind) || !SHAPES[r.kind as Decision["kind"]].generate) return null;
  const allowed = Array.isArray(r.allowed) ? [...new Set(r.allowed.filter((x): x is string => typeof x === "string" && !!DISH_BY_ID[x] && DISH_BY_ID[x].available && !DISH_BY_ID[x].alcohol))].slice(0, 8) : [];
  const people = typeof r.people === "number" && Number.isInteger(r.people) && r.people > 0 && r.people <= 40 ? r.people : null;
  return {
    kind: r.kind as Decision["kind"],
    people,
    allowed,
    refine: Array.isArray(r.refine) ? (r.refine.filter((x) => typeof x === "string" && REFINES.has(x)) as Decision["refine"]).slice(0, 3) : [],
    fact: r.fact === "pieces" || r.fact === "price" || r.fact === "serves" ? r.fact : null,
    budget: r.budget === true,
    seq: typeof r.seq === "number" && Number.isInteger(r.seq) ? r.seq : 0,
  };
}

function userMessage(b: AskBrief) {
  const line = (id: string) => {
    const d = DISH_BY_ID[id];
    const c = CONTENT[id];
    return `${id} | ${d.name} | ${d.course} | heat ${d.spice} | ${d.pieces ? `${d.pieces} pieces` : d.portion} | ${d.textures.join(", ")}${c?.taste ? ` | ${c.taste.en}` : ""}`;
  };
  const shape = SHAPES[b.kind];
  return [
    `JOB: ${b.kind}`,
    b.people ? `PEOPLE: ${b.people}` : "",
    b.fact ? `FACTS: ${b.fact}` : "",
    `LEADS: ${shape.leads.join(", ")}`,
    `SUPPORTS: ${shape.supports.filter((s) => s !== "BudgetNote" || b.budget).join(", ") || "none"}`,
    `REFINE: ${b.refine.join(", ") || "none"}`,
    "DISHES:",
    ...b.allowed.map(line),
  ].filter(Boolean).join("\n");
}

export type AskReply = { program: string | null; source: "generated" | "fallback"; provider: string; ms: number; seq: number; components: string[] };

/** A decision the server can check: enough of one to validate ids, leads and options. */
function asDecision(b: AskBrief): Decision {
  return {
    kind: b.kind, said: "", people: b.people, allowed: b.allowed, headline: "", refine: b.refine,
    ...(b.fact ? { answer: { fact: b.fact as "pieces", rows: [], same: null } } : {}),
    ...(b.kind === "compare" ? { compare: { dishIds: b.allowed, count: b.people ?? 2, each: 1, cap: b.budget ? 0 : null, capFor: "meal" as const, options: null } } : {}),
    ...(b.kind === "budget" ? { budget: { cap: 0, spent: 0, left: 0, scope: "table", ids: b.allowed } } : {}),
  } as Decision;
}

export async function arrangeAsk(b: AskBrief, ask_ = ask): Promise<AskReply> {
  const started = Date.now();
  const done = (program: string | null, source: AskReply["source"], provider: string, components: string[] = []): AskReply => ({ program, source, provider, ms: Date.now() - started, seq: b.seq, components });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let category = "none";
  try {
    const answer = await ask_(ASK_SYSTEM_PROMPT, userMessage(b), ctrl.signal);
    if (!answer) return done(null, "fallback", "built-in");
    const checked = validateAsk(unfence(answer.text), asDecision(b), askSchema);
    if (checked.ok) return done(checked.program, "generated", answer.provider, checked.components);
    category = checked.category;
  } catch {
    category = ctrl.signal.aborted ? "timeout" : "provider";
  } finally {
    clearTimeout(timer);
  }
  // Only the kind of failure is logged: no request, no dish, no model text.
  console.warn(`ask fallback: ${category}`);
  return done(null, "fallback", "built-in");
}
