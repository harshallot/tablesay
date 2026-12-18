// Plate counts, who-gets-what, budget and splits. Plain arithmetic, no model, recomputed on every change.
import { DISH_BY_ID, plateUnits, type Dish } from "../data/menu";
import { conflicts, planKinds, type Kind, type Party } from "./party";

export interface PlateLine { dishId: string; qty: number }
export interface Share { dishId: string; amount: number; unit: "pieces" | "servings"; estimate: boolean }
export interface KindShare { kind: Kind; need: number; got: number; shares: Share[] }
/** Per dish: what the plates hold, what is shared out, and what is left over. allocated + spare = available. */
export interface DishShare { dishId: string; unit: "pieces" | "servings"; available: number; allocated: number; spare: number }
export interface Allocation {
  lines: PlateLine[];
  byKind: KindShare[];
  totalPieces: number; // countable pieces only
  totalBites: number;
  subtotal: number; // rupees
  people: number; // people this round is planned for
  uncovered: Kind[];
  estimate: boolean; // some plates counted by serving range, not pieces
  dishes: DishShare[];
}

const plates = (d: Dish, qty: number, each: number) => qty * plateUnits(d, each).bites;

/** Plates needed so every group gets about `piecesEach` comparable bites, restrictive groups first. */
export function computeQuantities(dishIds: string[], p: Party, scale = 1): PlateLine[] {
  const each = p.piecesEach;
  const ds = dishIds.map((id) => DISH_BY_ID[id]).filter(Boolean);
  const qty = new Map<string, number>(ds.map((d) => [d.id, 0]));
  const left = new Map<string, number>(ds.map((d) => [d.id, 0])); // bites ordered but not yet given to anyone
  for (const k of planKinds(p)) {
    const eligible = ds.filter((d) => k.ok(d));
    if (!eligible.length) continue;
    let need = k.count * each * scale;
    const given = new Map<string, number>();
    // Use what earlier groups left over first.
    for (const d of eligible) {
      const take = Math.min(left.get(d.id)!, need);
      if (take > 0) {
        left.set(d.id, left.get(d.id)! - take);
        given.set(d.id, take);
        need -= take;
      }
    }
    while (need > 0.001) {
      // A plate of whichever eligible dish this group has had least of, so variety stays even.
      const d = eligible.reduce((a, b) => ((given.get(b.id) ?? 0) < (given.get(a.id) ?? 0) ? b : a));
      const bites = plateUnits(d, each).bites;
      qty.set(d.id, qty.get(d.id)! + 1);
      const take = Math.min(bites, need);
      given.set(d.id, (given.get(d.id) ?? 0) + take);
      left.set(d.id, left.get(d.id)! + bites - take);
      need -= take;
    }
  }
  return ds.map((d) => ({ dishId: d.id, qty: qty.get(d.id)! })).filter((l) => l.qty > 0);
}

/** Shares out the plates actually ordered (auto or hand-edited), restrictive groups first, evenly across dishes. */
export function allocate(lines: PlateLine[], p: Party): Allocation {
  const each = p.piecesEach;
  const ds = lines.map((l) => ({ d: DISH_BY_ID[l.dishId], qty: l.qty })).filter((x) => x.d && x.qty > 0);
  const remaining = new Map(ds.map(({ d, qty }) => [d.id, plates(d, qty, each)]));
  const byKind: KindShare[] = [];
  const step = (d: Dish) => (plateUnits(d, each).unit === "pieces" ? 1 : each / 2);
  for (const k of planKinds(p)) {
    const eligible = ds.map((x) => x.d).filter((d) => k.ok(d));
    const need = k.count * each;
    const got = new Map<string, number>();
    let have = 0;
    while (have < need - 0.001) {
      const open = eligible.filter((d) => remaining.get(d.id)! > 0.001);
      if (!open.length) break;
      const d = open.reduce((a, b) => ((got.get(b.id) ?? 0) < (got.get(a.id) ?? 0) ? b : a));
      const take = Math.min(step(d), remaining.get(d.id)!, need - have);
      remaining.set(d.id, remaining.get(d.id)! - take);
      got.set(d.id, (got.get(d.id) ?? 0) + take);
      have += take;
    }
    byKind.push({
      kind: k,
      need,
      got: have,
      shares: [...got].filter(([, a]) => a > 0).map(([id, amount]) => {
        const u = plateUnits(DISH_BY_ID[id], each);
        return { dishId: id, amount: u.unit === "pieces" ? amount : amount / each, unit: u.unit, estimate: u.estimate };
      }),
    });
  }
  const totalPieces = ds.reduce((s, { d, qty }) => s + (plateUnits(d, each).unit === "pieces" ? d.pieces! * qty : 0), 0);
  const totalBites = ds.reduce((s, { d, qty }) => s + plates(d, qty, each), 0);
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const dishes: DishShare[] = ds.map(({ d, qty }) => {
    const u = plateUnits(d, each);
    const scaleTo = u.unit === "pieces" ? 1 : each; // servings are shown as servings, not bites
    const available = round1(plates(d, qty, each) / scaleTo);
    const spare = round1(remaining.get(d.id)! / scaleTo);
    return { dishId: d.id, unit: u.unit, available, allocated: round1(available - spare), spare };
  });
  return {
    dishes,
    lines: ds.map(({ d, qty }) => ({ dishId: d.id, qty })),
    byKind,
    totalPieces,
    totalBites,
    subtotal: ds.reduce((s, { d, qty }) => s + d.price * qty, 0),
    people: planKinds(p).reduce((s, k) => s + k.count, 0),
    uncovered: byKind.filter((b) => b.got < b.need - 0.001 && b.got === 0).map((b) => b.kind),
    estimate: ds.some(({ d }) => plateUnits(d, each).estimate),
  };
}

/** Kinds with nothing at all to eat in the chosen dishes. */
export function missingKinds(dishIds: string[], p: Party): Kind[] {
  const ds = dishIds.map((id) => DISH_BY_ID[id]).filter(Boolean);
  return planKinds(p).filter((k) => !ds.some((d) => k.ok(d)));
}

/** Integer-paise equal split. The first `extra` people pay one paisa more so the sum is exact. */
export function splitPaise(totalRupees: number, people: number): { each: number; extra: number; low: number; high: number } {
  const paise = Math.round(totalRupees * 100);
  const n = Math.max(1, people);
  const each = Math.floor(paise / n);
  const extra = paise - each * n;
  return { each, extra, low: each, high: extra ? each + 1 : each };
}

export const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
export function paiseLabel(paise: number): string {
  const r = paise / 100;
  return Number.isInteger(r) ? rupees(r) : "₹" + r.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function eachLabel(totalRupees: number, people: number): string {
  const s = splitPaise(totalRupees, people);
  return s.extra ? `${paiseLabel(s.low)}–${paiseLabel(s.high)}` : paiseLabel(s.each);
}

/** Budget check against the remaining spend. Whole-meal caps subtract earlier rounds. */
export function budgetLeft(p: Party, previousRounds: number): number | null {
  if (!p.budget) return null;
  return p.budgetScope === "meal" ? p.budget - previousRounds : p.budget;
}

export function blocked(d: Dish, p: Party): boolean {
  return conflicts(d, p).length > 0 || !d.available;
}

/**
 * Splits plates the Jain or vegan diners eat into their own lines when the dish needs a change for them
 * ("on request"). Plates they share with nobody else get the change; the rest stay as the kitchen's usual.
 */
export function withPrep(lines: PlateLine[], a: Allocation): { dishId: string; qty: number; prep: "jain" | "vegan" | null }[] {
  const out: { dishId: string; qty: number; prep: "jain" | "vegan" | null }[] = [];
  for (const l of lines) {
    const d = DISH_BY_ID[l.dishId];
    if (!d) continue;
    let left = l.qty;
    // Jain diners get dishes from the Jain menu, each its own item; only a vegan change is still a preparation.
    for (const key of ["vegan"] as const) {
      const status = d.vegan;
      if (status !== "on_request" || left <= 0) continue;
      const share = a.byKind.find((b) => b.kind.key === key)?.shares.find((s) => s.dishId === d.id);
      if (!share || share.amount <= 0) continue;
      const perPlate = share.unit === "pieces" ? d.pieces ?? 1 : (d.servesMin + d.servesMax) / 2;
      const n = Math.min(left, Math.ceil(share.amount / perPlate - 1e-9));
      if (n > 0) {
        out.push({ dishId: d.id, qty: n, prep: key });
        left -= n;
      }
    }
    if (left > 0) out.push({ dishId: d.id, qty: left, prep: null });
  }
  return out;
}
