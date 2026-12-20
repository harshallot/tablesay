// Which preparation a dish can take, the same rule as table.ts resolvePrep, without table.ts's React store, so
// policy can run on the server too. tests/meal-turn.test.ts checks the two agree on every dish.
export type Prep = "jain" | "vegan";

export function resolvePrep(d: { jain: string; vegan: string; veg?: string }, prep: Prep | null | undefined): Prep | null | "invalid" {
  if (!prep) return null;
  if (prep === "jain") return d.jain === "yes" && (d.veg ?? "yes") === "yes" ? null : "invalid";
  if (d.vegan === "on_request") return "vegan";
  if (d.vegan === "yes") return null; // already vegan as served: a regular plate is the same food
  return "invalid";
}
