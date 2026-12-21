// The decision view's program: what the phone shows at once, which pieces a model may choose for each kind of
// decision, and the check every generated program must pass before it is shown. Anything that fails is
// refused whole and the phone's own arrangement stays.
import { createParser } from "@openuidev/lang-core";
import type { Decision } from "./decide";

export type AskFail = "empty" | "parse" | "incomplete" | "root" | "lead" | "support" | "dish" | "headline" | "options";
export type AskChecked = { ok: true; program: string; components: string[] } | { ok: false; category: AskFail };

const q = (s: string) => JSON.stringify(s);

/** Which pieces may lead and support each kind of decision. The fixed kinds are never sent to a model. */
export const SHAPES: Record<Decision["kind"], { leads: string[]; supports: string[]; generate: boolean }> = {
  answer: { leads: ["Answer"], supports: ["Shortlist", "Refine"], generate: true },
  shortlist: { leads: ["Shortlist", "Compare"], supports: ["Refine", "Compare", "BudgetNote"], generate: true },
  compare: { leads: ["Compare"], supports: ["BudgetNote", "Refine"], generate: true },
  budget: { leads: ["BudgetNote", "Shortlist"], supports: ["Shortlist", "Refine"], generate: true },
  recover: { leads: ["Recovery"], supports: ["Shortlist"], generate: true },
  surprise: { leads: ["Choices"], supports: [], generate: false },
  goal: { leads: ["GoalPicker"], supports: [], generate: false },
  service: { leads: ["ServiceNote"], supports: [], generate: false },
  allergy: { leads: ["AllergyNote"], supports: [], generate: false },
};

/** The phone's own arrangement: always valid for its decision, shown at once and kept if no model answers. */
export function localAsk(d: Decision): string {
  const head = q(d.headline);
  const ids = (xs: string[]) => JSON.stringify(xs);
  const support: string[] = [];
  const lines: string[] = [];
  const refine = d.refine.length ? `r = Refine(${ids(d.refine)})` : null;
  switch (d.kind) {
    case "answer":
      lines.push(`lead = Answer(${q(d.answer!.fact)})`);
      break;
    case "shortlist":
      lines.push(`lead = Shortlist(${ids(d.shortlist!.items.map((i) => i.dishId))}, ${q(d.people ? "share" : "pick")})`);
      if (refine) { lines.push(refine); support.push("r"); }
      break;
    case "compare":
      lines.push(`lead = Compare(${ids(d.compare!.dishIds)})`);
      if (d.compare!.cap !== null) { lines.push("b = BudgetNote()"); support.push("b"); }
      break;
    case "budget":
      lines.push("lead = BudgetNote()");
      if (d.budget!.ids.length) { lines.push(`s = Shortlist(${ids(d.budget!.ids)}, "pick")`); support.push("s"); }
      break;
    case "recover":
      lines.push("lead = Recovery()");
      if (d.recover!.closest.length) { lines.push(`s = Shortlist(${ids(d.recover!.closest)}, "pick")`); support.push("s"); }
      break;
    case "surprise":
      lines.push(`lead = Choices(${ids(d.surprise!.choices)})`);
      break;
    case "goal":
      lines.push("lead = GoalPicker()");
      break;
    case "service":
      lines.push("lead = ServiceNote()");
      break;
    case "allergy":
      lines.push("lead = AllergyNote()");
      break;
  }
  return [`root = Decision(${head}, lead, [${support.join(", ")}])`, ...lines].join("\n");
}

type Node = { type: "element"; typeName: string; props: Record<string, unknown>; partial?: boolean };
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element";

/**
 * Accepts a generated program only when it parses cleanly, uses a lead and supports allowed for this decision,
 * names only this decision's dishes and options, and has a plain headline. Never patched: refused whole.
 */
export function validateAsk(src: string, d: Decision, schema: object): AskChecked {
  if (!src || !src.trim()) return { ok: false, category: "empty" };
  let r: ReturnType<ReturnType<typeof createParser>["parse"]>;
  try {
    r = createParser(schema as Parameters<typeof createParser>[0], "Decision").parse(src);
  } catch {
    return { ok: false, category: "parse" };
  }
  if (r.meta.errors.length) return { ok: false, category: "parse" };
  if (r.meta.incomplete || r.meta.unresolved.length) return { ok: false, category: "incomplete" };
  const root = r.root as unknown;
  if (!isNode(root) || root.typeName !== "Decision" || root.partial) return { ok: false, category: "root" };
  const headline = root.props.headline;
  const bare = typeof headline === "string" ? headline : "";
  if (!bare.trim() || bare.length > 60 || /[\d₹<>]|https?:|www\./i.test(bare)) return { ok: false, category: "headline" };
  const shape = SHAPES[d.kind];
  const lead = root.props.lead;
  const support = root.props.support;
  if (!isNode(lead) || !shape.leads.includes(lead.typeName)) return { ok: false, category: "lead" };
  if (!Array.isArray(support) || support.length > 2 || !support.every((n) => isNode(n) && shape.supports.includes(n.typeName))) return { ok: false, category: "support" };
  const allowed = new Set(d.allowed);
  const shown = new Set<string>();
  for (const n of [lead, ...(support as Node[])]) {
    const p = n.props;
    if (n.typeName === "Shortlist" || n.typeName === "Compare") {
      const ids = p.dishIds;
      const max = 3;
      const min = n.typeName === "Compare" ? 2 : 1;
      if (!Array.isArray(ids) || ids.length < min || ids.length > max || new Set(ids).size !== ids.length || !ids.every((id) => typeof id === "string" && allowed.has(id))) return { ok: false, category: "dish" };
      if (ids.some((id) => shown.has(id as string))) return { ok: false, category: "dish" };
      ids.forEach((id) => shown.add(id as string));
      if (n.typeName === "Compare" && d.kind === "compare" && [...ids].sort().join() !== [...d.compare!.dishIds].sort().join()) return { ok: false, category: "dish" };
    } else if (n.typeName === "Refine") {
      if (!Array.isArray(p.options) || !p.options.length || !p.options.every((o) => d.refine.includes(o as Decision["refine"][number]))) return { ok: false, category: "options" };
    } else if (n.typeName === "Answer") {
      if (p.fact !== d.answer?.fact) return { ok: false, category: "options" };
    } else if (n.typeName === "Choices") {
      if (!Array.isArray(p.options) || !p.options.every((o) => d.surprise?.choices.includes(o as "crispy"))) return { ok: false, category: "options" };
    } else if (n.typeName === "BudgetNote") {
      if (d.kind !== "budget" && (d.kind !== "compare" || d.compare?.cap === null)) return { ok: false, category: "support" };
    }
  }
  return { ok: true, program: src.trim(), components: [lead.typeName, ...(support as Node[]).map((n) => n.typeName)] };
}

/** The parts of a decision a model sees: the job, the pieces it may use and the dishes. Never the diner's words. */
export interface AskBrief {
  kind: Decision["kind"];
  people: number | null;
  allowed: string[];
  refine: Decision["refine"];
  fact: string | null;
  budget: boolean;
  seq: number;
}
export const briefOf = (d: Decision, seq: number): AskBrief => ({
  kind: d.kind,
  people: d.people,
  allowed: d.allowed,
  refine: d.refine,
  fact: d.answer?.fact ?? null,
  budget: d.kind === "budget" || (d.kind === "compare" && d.compare?.cap !== null),
  seq,
});

/** Why a model's reply was not used. The phone's own arrangement stays in every case. */
export type ReplyVerdict = AskChecked | { ok: false; category: "stale" | "meal" | "shape" };

/**
 * Decides whether a reply from /api/ask may replace the phone's arrangement.
 * A reply for an older request or an earlier meal is ignored, and so is anything that fails the checks above.
 */
export function acceptReply(reply: unknown, ctx: { seq: number; latest: number; mealAtSend: string; mealNow: string; d: Decision; schema: object }): ReplyVerdict {
  if (!reply || typeof reply !== "object") return { ok: false, category: "shape" };
  const r = reply as { program?: unknown; seq?: unknown };
  if (r.seq !== ctx.seq || ctx.seq !== ctx.latest) return { ok: false, category: "stale" };
  if (ctx.mealAtSend !== ctx.mealNow) return { ok: false, category: "meal" };
  if (typeof r.program !== "string" || !r.program.trim()) return { ok: false, category: "empty" };
  return validateAsk(r.program, ctx.d, ctx.schema);
}
