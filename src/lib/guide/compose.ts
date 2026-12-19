// Builds the guide view's program on this phone, and checks any program a model wrote before it is shown.
import { createParser } from "@openuidev/lang-core";
import { DISH_BY_ID } from "../../data/menu";
import { strings, type Lang } from "../i18n";
import type { Turn } from "./turn";

export type FailCategory = "empty" | "parse" | "incomplete" | "root" | "lead" | "support" | "dish" | "headline";
export type Checked = { ok: true; program: string } | { ok: false; category: FailCategory };

const q = (s: string) => JSON.stringify(s);

export function headlineFor(turn: Turn, lang: Lang): string {
  const t = strings(lang);
  if (turn.goal === "compare") return t.guideCompare;
  if (turn.goal === "tasting") {
    const ts = turn.tasting;
    if (ts && ts.dishIds.length < ts.asked) return ts.dishIds.length === 1 && ts.dropped.length > 0 && ts.dropped.every((d) => d.reason === "heat") ? t.guideOnlyMild : t.guideOnly;
    return t.tastingTitle(ts?.asked ?? 2);
  }
  if (turn.goal === "identify" && turn.lead) return DISH_BY_ID[turn.lead]?.name ?? "";
  return t.guideDiscover;
}

/** True when this turn has a view worth composing (the other goals have fixed screens). */
export const composable = (turn: Turn) =>
  (turn.goal === "discover" && !!turn.lead) ||
  (turn.goal === "identify" && !!turn.lead) ||
  (turn.goal === "compare" && !!turn.compare) ||
  (turn.goal === "tasting" && !!turn.tasting);

/** The phone's own arrangement: always valid for this turn, used when no model answers or its answer fails. */
export function localCompose(turn: Turn, lang: Lang): string | null {
  if (!composable(turn)) return null;
  const head = q(headlineFor(turn, lang));
  if (turn.goal === "compare") return `root = Guide(${head}, c, [])\nc = Contrast(${JSON.stringify(turn.compare)}, "taste")`;
  if (turn.goal === "tasting") return `root = Guide(${head}, t, [])\nt = Tasting(${JSON.stringify(turn.tasting!.dishIds)})`;
  const lead = turn.lead!;
  const angle = turn.goal === "identify" ? "identify" : "discover";
  const support: string[] = [];
  const lines = [`f = DishFocus(${q(lead)}, ${q(angle)})`];
  if (turn.goal === "discover") {
    support.push("e");
    lines.push(`e = EatingTip(${q(lead)})`);
  }
  return [`root = Guide(${head}, f, [${support.join(", ")}])`, ...lines].join("\n");
}

type Node = { type: "element"; typeName: string; props: Record<string, unknown>; partial?: boolean };
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element";
const sameList = (a: unknown, b: string[]) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Accepts a program only when it parses cleanly against the guide library, keeps to this turn's dishes,
 * and shows the lead this goal needs. Anything else is refused whole, never patched.
 */
export function validateProgram(src: string, turn: Turn, schema: object): Checked {
  if (!src || !src.trim()) return { ok: false, category: "empty" };
  let r: ReturnType<ReturnType<typeof createParser>["parse"]>;
  try {
    r = createParser(schema as Parameters<typeof createParser>[0], "Guide").parse(src);
  } catch {
    return { ok: false, category: "parse" };
  }
  if (r.meta.errors.length) return { ok: false, category: "parse" };
  if (r.meta.incomplete || r.meta.unresolved.length) return { ok: false, category: "incomplete" };
  const root = r.root as unknown;
  if (!isNode(root) || root.typeName !== "Guide" || root.partial) return { ok: false, category: "root" };
  const headline = root.props.headline;
  // Digits are allowed only inside a dish name this view may show (Chicken 65), never as a price or count.
  const bare = typeof headline === "string" ? turn.allowed.reduce((h, id) => (DISH_BY_ID[id] ? h.split(DISH_BY_ID[id].name).join("") : h), headline) : "";
  if (typeof headline !== "string" || !headline.trim() || headline.length > 60 || /[\d₹<>]|https?:|www\./i.test(bare)) {
    return { ok: false, category: "headline" };
  }
  const allowed = new Set(turn.allowed);
  const lead = root.props.lead;
  const support = root.props.support;
  if (!isNode(lead)) return { ok: false, category: "lead" };
  if (!Array.isArray(support) || support.length > 2 || !support.every(isNode)) return { ok: false, category: "support" };

  const focused = new Set<string>();
  for (const n of [lead, ...(support as Node[])]) {
    const p = n.props;
    if (n.typeName === "DishFocus" || n.typeName === "EatingTip") {
      if (typeof p.dishId !== "string" || !allowed.has(p.dishId)) return { ok: false, category: "dish" };
      if (n.typeName === "DishFocus") {
        if (focused.has(p.dishId)) return { ok: false, category: "support" };
        focused.add(p.dishId);
      }
    } else if (n.typeName === "Contrast") {
      const ids = p.dishIds;
      if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1] || !ids.every((id) => typeof id === "string" && allowed.has(id))) {
        return { ok: false, category: "dish" };
      }
    } else if (n.typeName === "Tasting") {
      // The tasting is worked out from the menu; a model may show it, never change it.
      if (!turn.tasting || !sameList(p.dishIds, turn.tasting.dishIds)) return { ok: false, category: "dish" };
    } else return { ok: false, category: "support" };
  }

  // The lead must answer what this turn is for.
  const lp = lead.props;
  const leadOk =
    turn.goal === "compare" ? lead.typeName === "Contrast" && !!turn.compare && sameList([...(lp.dishIds as string[])].sort(), [...turn.compare].sort())
    : turn.goal === "tasting" ? lead.typeName === "Tasting"
    : turn.goal === "discover" || turn.goal === "identify" ? lead.typeName === "DishFocus" && lp.dishId === turn.lead
    : false;
  if (!leadOk) return { ok: false, category: "lead" };
  return { ok: true, program: src.trim() };
}
