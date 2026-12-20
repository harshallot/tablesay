// Small builders for the meal tests. Not a test file itself.
import { reduce } from "../../src/lib/meal/reduce";
import { freshMeal } from "../../src/lib/meal/store";
import type { Audience, Meal, Op, OpBody, Source } from "../../src/lib/meal/types";

export const guest: Source = { kind: "guest" };
export const model: Source = { kind: "model", turnId: "t1" };
let n = 0;
export const id = (p = "op") => `${p}_${++n}`;

export function meal(table = "7"): Meal {
  return freshMeal(table, `meal_test_${++n}`);
}

/** Applies ops in order and fails the test on the first refusal. */
export function run(m: Meal, ...bodies: (OpBody & { opId?: string; expectedVer?: number })[]): Meal {
  for (const b of bodies) {
    const r = reduce(m, op(m, b));
    if (!r.ok) throw new Error(`${b.kind} refused: ${r.problem} ${r.detail ?? ""}`);
    m = r.next;
  }
  return m;
}
export function op(m: Meal, b: OpBody & { opId?: string; expectedVer?: number; at?: number }): Op {
  return { ...b, opId: b.opId ?? id(), mealId: m.mealId, baseRev: m.rev } as Op;
}

export const aud = (a: Partial<Audience> & Pick<Audience, "id" | "relation">): OpBody => ({
  kind: "audience",
  audience: { count: null, rules: [], source: guest, ...a } as Audience,
});

/** Six people: two Jain, two vegan, two who eat anything, as partitions of the table. */
export function sixPartition(): Meal {
  let m = meal();
  m = run(
    m,
    { kind: "party", total: 6, source: guest },
    aud({ id: "J", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["jain"] }),
    aud({ id: "V", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["vegan"] }),
    aud({ id: "N", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["nonveg_ok"] }),
  );
  return m;
}

export const stage = (roundId: string, lines: { lineId?: string; dishId: string; qty: number; audienceIds?: string[]; prep?: "vegan" | null }[], extra: Partial<Extract<OpBody, { kind: "stage" }>> = {}): OpBody => ({
  kind: "stage",
  roundId,
  source: guest,
  lines: lines.map((l) => ({ lineId: l.lineId ?? id("line"), dishId: l.dishId, qty: l.qty, audienceIds: l.audienceIds ?? [], prep: l.prep ?? null })),
  ...extra,
});
