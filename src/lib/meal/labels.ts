// Plain-English labels for groups and dishes, written by the host from the meal as it is. Labels are never
// stored (Audience.label is never set) and never come from a model.
import { DISH_BY_ID } from "../../data/menu";
import type { Audience, Meal } from "./types";

const RULE_WORD: Record<string, string> = { jain: "Jain", vegan: "vegan", veg: "veg", kids: "kids", nonveg_ok: "non-veg" };

/** "the table", "the Jain pair", "the two vegans", "the other two", "the kids". */
export function audienceLabel(m: Pick<Meal, "audiences">, id: string): string {
  const a = m.audiences.find((x) => x.id === id);
  if (!a) return "your table";
  if (a.relation.kind === "root") return "the table";
  const strict = a.rules.find((r) => r === "jain") ?? a.rules.find((r) => r === "vegan") ?? a.rules.find((r) => r === "kids") ?? a.rules.find((r) => r === "veg");
  const n = a.count;
  if (strict === "kids") return "the kids";
  if (strict) {
    const w = RULE_WORD[strict];
    if (n === 1) return `the ${w} guest`;
    if (n === 2) return strict === "vegan" ? "the two vegans" : `the ${w} pair`;
    return strict === "vegan" ? "the vegans" : `the ${w} guests`;
  }
  if (a.rules.includes("nonveg_ok") || !a.rules.length) return n === 2 ? "the other two" : n === 1 ? "the other guest" : "the others";
  return "your group";
}

export const audiencesLabel = (m: Pick<Meal, "audiences">, ids: string[]) => (ids.length ? ids.map((id) => audienceLabel(m, id)).join(" and ") : "the table");
export const dishName = (id: string) => DISH_BY_ID[id]?.name ?? "that dish";
export const isRoot = (a: Audience) => a.relation.kind === "root";

const COURSE_WORD: Record<string, string> = { starter: "starters", main: "mains", bread: "breads", dessert: "desserts", drink: "drinks", side: "sides" };
export const courseWord = (c: string | null) => (c ? COURSE_WORD[c] ?? c : "ideas");
