// The one-time import of a Preview 2 table (v2 TableState) into a V4 meal. It reads the old table and never
// changes it. A line whose audience isn't clear (a named diner, a Jain preparation, or any line once the table
// has diet groups) is held for review, never given to a guessed audience. The meal id comes from the old
// session, so importing twice gives the same meal and changes nothing.
import { DISH_BY_ID } from "../../data/menu";
import type { TableState } from "../table";
import { toPaise } from "./money";
import { eligible } from "./policy";
import { MENU_VERSION, REGISTRY_VERSION, mealKey } from "./store";
import type { Audience, Constraint, Line, Meal, Round, Source } from "./types";

const SRC: Source = { kind: "migration" };

/** The V4 meal id a v2 table imports to. */
export const importedMealId = (t: Pick<TableState, "session" | "table">) => `meal_v2_${t.table}_${t.session}`;

function audiencesFrom(t: TableState): Audience[] {
  const p = t.party;
  const total = p.total ?? (p.veg + (p.rest ?? 0) || null);
  const root: Audience = { id: "aud_table", count: total, relation: { kind: "root" }, rules: p.allVeg ? ["veg"] : [], source: SRC };
  const out: Audience[] = [root];
  if (!p.allVeg && p.veg > 0) out.push({ id: "aud_veg", count: p.veg, relation: { kind: "partition", of: "aud_table" }, rules: ["veg"], source: SRC });
  const vegId = p.allVeg ? "aud_table" : "aud_veg";
  if (p.jain > 0) out.push({ id: "aud_jain", count: p.jain, relation: { kind: "subset", of: [vegId] }, rules: ["jain"], source: SRC });
  if (p.vegan > 0) out.push({ id: "aud_vegan", count: p.vegan, relation: { kind: "subset", of: [vegId] }, rules: ["vegan"], source: SRC });
  if (!p.allVeg && (p.rest ?? 0) > 0) out.push({ id: "aud_rest", count: p.rest, relation: { kind: "partition", of: "aud_table" }, rules: ["nonveg_ok"], source: SRC });
  if (p.kids > 0) out.push({ id: "aud_kids", count: p.kids, relation: { kind: "subset", of: ["aud_table"] }, rules: ["kids"], source: SRC });
  return out;
}

function constraintsFrom(t: TableState): Constraint[] {
  const out: Constraint[] = t.party.allergies.map((a) => ({
    id: `c_allergy_${a.allergen}`, subject: "meal" as const, type: "allergy" as const, value: a.allergen, strength: "restriction" as const, confirmed: true, source: SRC,
  }));
  if (t.party.spice === "mild") out.push({ id: "c_heat", subject: "meal", type: "heat", value: "mild", strength: "preference", confirmed: true, source: SRC });
  if (t.party.budget && t.party.budgetScope === "meal") out.push({ id: "c_budget", subject: "meal", type: "budget", value: toPaise(t.party.budget), strength: "preference", confirmed: true, source: SRC });
  return out;
}

/** Imports a v2 table as a new V4 meal. Pure and deterministic: the same table always gives the same meal. */
export function migrateV2(t: TableState): Meal {
  const audiences = audiencesFrom(t);
  const constraints = constraintsFrom(t);
  const onlyRoot = audiences.length === 1;
  const roundIds = new Map<string, string>();
  const rounds: Round[] = [];
  const roundFor = (id: string | null) => {
    const key = id ?? "draft";
    if (!roundIds.has(key)) {
      const v2 = t.rounds.find((r) => r.id === id);
      const roundId = `r_v2_${key}`;
      roundIds.set(key, roundId);
      rounds.push({ roundId, title: v2?.title ?? "Your order", channel: "draft", history: [] });
    }
    return roundIds.get(key)!;
  };
  const lines: Line[] = [];
  const facts = { audiences, constraints };
  const add = (key: string, dishId: string, qty: number, who: string | null, round: string | null, prep: string | null | undefined, note: string | null | undefined, price: number | undefined) => {
    const d = DISH_BY_ID[dishId];
    if (!d || !(qty > 0)) return;
    const unclear = who !== null || prep === "jain" || !onlyRoot;
    const v3prep = prep === "vegan" ? ("vegan" as const) : null;
    const audienceIds = unclear ? [] : ["aud_table"];
    const fits = unclear || eligible(d, audienceIds, facts, { prep: v3prep, purpose: "stage" }).ok;
    lines.push({
      lineId: `l_v2_${key}`, roundId: roundFor(round), audienceIds, dishId, prep: v3prep, qty,
      pricePaise: toPaise(typeof price === "number" ? price : d.price),
      note: [note, who ? `For ${who}` : null].filter(Boolean).join(" · ") || null,
      status: unclear || !fits ? "held" : "saved",
      ...(unclear ? { heldReason: "review" as const } : !fits ? { heldReason: "conflict" as const } : {}),
      ver: 1, source: SRC,
    });
  };
  for (const l of t.lines) add(l.key, l.dishId, l.qty, l.who, l.round, l.prep, l.note, l.price);
  for (const b of t.bar) add(`bar_${b.key}`, b.dishId, 1, b.who, null, null, null, undefined);
  const holds = constraints.filter((c) => c.type === "allergy").map((c) => ({ id: `hold_${c.id}`, scope: "table" as const, reason: "allergy" as const, constraintId: c.id }));
  const placedCounts: Record<string, number> = {};
  for (const l of t.lines) {
    const id = `${l.dishId}|${l.who ?? ""}|${l.prep ?? ""}|${l.note ?? ""}`;
    if (t.placed[id]) placedCounts[`l_v2_${l.key}`] = Math.min(l.qty, t.placed[id]);
  }
  return {
    v: 3, mealId: importedMealId(t), table: t.table, rev: 1, stamp: `import:${t.session}`, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en",
    party: { total: audiences[0].count, source: SRC },
    audiences, constraints, tasks: [], pending: [], lines, rounds, turns: [], holds, declined: [...t.declined], ops: {}, undo: [],
    ...(Object.keys(placedCounts).length ? { placedCounts } : {}),
  };
}

/**
 * Imports a v2 table into storage once. A second import finds the meal already there and changes nothing.
 * Returns the meal id, or null when storage refused it. Turned on for V4 visits in phase 5.
 */
export function importV2(t: TableState): string | null {
  const m = migrateV2(t);
  try {
    if (localStorage.getItem(mealKey(m.mealId)) !== null) return m.mealId;
    localStorage.setItem(mealKey(m.mealId), JSON.stringify(m));
    return m.mealId;
  } catch {
    return null;
  }
}
