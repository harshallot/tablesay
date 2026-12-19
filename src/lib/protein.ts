// Protein portions. Switched off for guests: the menu has no approved protein values yet, and grams are never
// guessed from a dish name, a photo, a family member or a regular dish's Jain version. The maths and the
// rules below are complete and tested against an isolated synthetic plate, so the feature can be turned on
// per dish once the restaurant supplies verified values.
// All amounts stay unrounded until they are shown. A personal goal never goes to the server view or a log.
import { DISH_BY_ID, MENU } from "../data/menu";

export interface NutritionRecord {
  itemId: string;
  /** The recipe this value was measured for. A changed recipe makes the value stale. */
  recipeRevision: string;
  /** What the grams are per: the whole sold order, one of its equal pieces, or a measured serving. */
  basis: "whole_order" | "uniform_piece" | "measured_serving";
  unitsPerOrder: number | null;
  proteinGramsPerBasis: number;
  /** Optional range when the kitchen gives one: a target is promised only if the low end meets it. */
  low?: number;
  high?: number;
  source: string;
  verifiedBy: string;
  reviewDate: string;
  approval: "approved" | "pending" | "rejected";
}

/** Verified values for this restaurant. Empty: nothing has been measured and approved yet. */
export const APPROVED: Record<string, NutritionRecord> = {};
/** The recipe each dish is made to today. A value measured for another revision is not used. */
export const RECIPE_REVISION: Record<string, string> = {};
/** Guest-facing protein results, off until approved values exist. */
export const PROTEIN_ENABLED = process.env.NEXT_PUBLIC_MENU_SAGAR_PROTEIN === "1";

export interface PlateInfo { id: string; pieces: number | null; price: number; available: boolean }

/** A record we may use for this dish right now, or null. */
export function usable(rec: NutritionRecord | undefined, plate: PlateInfo | undefined, revision: string | undefined): NutritionRecord | null {
  if (!rec || !plate || !plate.available) return null;
  if (rec.approval !== "approved" || rec.itemId !== plate.id) return null;
  if (!Number.isFinite(rec.proteinGramsPerBasis) || rec.proteinGramsPerBasis <= 0) return null;
  if (revision !== undefined && rec.recipeRevision !== revision) return null;
  // Per-piece maths only for equal pieces the kitchen counts the same way as the menu.
  if (rec.basis === "uniform_piece" && (!plate.pieces || rec.unitsPerOrder !== plate.pieces)) return null;
  return rec;
}

/** How much of today's menu has protein values: none, some or every available dish. */
export function proteinCoverage(data: Record<string, NutritionRecord> = APPROVED, menu = MENU): "none" | "partial" | "all" {
  const food = menu.filter((d) => d.available && !d.alcohol && d.course !== "drink");
  const n = food.filter((d) => usable(data[d.id], { id: d.id, pieces: d.pieces, price: d.price, available: d.available }, RECIPE_REVISION[d.id])).length;
  return n === 0 ? "none" : n === food.length ? "all" : "partial";
}

/** Grams per whole order, from a usable record. */
function gramsPerOrder(rec: NutritionRecord, plate: PlateInfo): number | null {
  if (rec.basis === "whole_order") return rec.proteinGramsPerBasis;
  if (rec.basis === "uniform_piece") return rec.proteinGramsPerBasis * (plate.pieces ?? 0);
  return null; // a measured serving can't be split by piece
}

export interface PortionPlan {
  /** Pieces this diner eats. */
  pieces: number;
  grams: number;
  /** Whole orders the table pays for, and the charge. */
  plates: number;
  charge: number;
  /** Pieces left for others. */
  spare: number;
  /** Grams short of the target (0 when it is met). */
  shortfall: number;
  /** A larger choice that meets the target, offered separately and never chosen for them. */
  bigger: { pieces: number; plates: number; charge: number; spare: number; grams: number } | null;
  /** True when no paid option fits a stated cap. */
  overCap: boolean;
}

/**
 * The smallest personal share of equal pieces that meets a target, as whole orders the table pays for.
 * `owned` is pieces of this dish the table already has and hasn't assigned to anyone: those are used first,
 * and only extra orders are charged. A cap stops any purchase over it; nothing is priced as part of a plate.
 */
export function planPortion(o: { target: number; piecesPerOrder: number; gramsPerOrder: number; price: number; owned?: number; cap?: number | null; pieces?: number }): PortionPlan {
  const { target, piecesPerOrder: n, gramsPerOrder: g, price } = o;
  if (!(target > 0) || !Number.isFinite(target) || !(n > 0) || !Number.isInteger(n) || !(g > 0) || !Number.isFinite(g)) throw new RangeError("Invalid portion input");
  const owned = Math.max(0, Math.floor(o.owned ?? 0));
  const per = g / n;
  // Exact threshold: smallest whole count k with k × g / n ≥ target, i.e. k ≥ target × n / g.
  const need = Math.max(1, Math.ceil((target * n) / g - 1e-9));
  const priceFor = (pieces: number) => {
    const extra = Math.max(0, pieces - owned);
    const plates = Math.ceil(extra / n);
    return { plates, charge: plates * price, spare: owned + plates * n - pieces };
  };
  // Standalone: one order at most unless they choose more. A share larger than one order is offered, not picked.
  const standaloneMax = owned + n;
  const chosen = o.pieces !== undefined ? Math.max(0, Math.floor(o.pieces)) : Math.min(need, standaloneMax);
  const p = priceFor(chosen);
  const grams = chosen * per;
  const overCap = o.cap !== undefined && o.cap !== null && p.charge > o.cap;
  let bigger: PortionPlan["bigger"] = null;
  if (need > chosen && o.pieces === undefined) {
    const b = priceFor(need);
    if (!(o.cap !== undefined && o.cap !== null && b.charge > o.cap)) bigger = { pieces: need, ...b, grams: need * per };
  }
  if (overCap) return { pieces: 0, grams: 0, plates: 0, charge: 0, spare: owned, shortfall: target, bigger: null, overCap: true };
  return { pieces: chosen, grams, ...p, shortfall: Math.max(0, target - grams), bigger, overCap: false };
}

/**
 * Shares of one order between diners. Pieces are whole and never exceed what the table owns. Moving a piece
 * to one diner takes it from another; a smaller order shows a mismatch instead of a stale personal total.
 */
export function allocatePieces(owned: number, wanted: Record<string, number>): { ok: true; shares: Record<string, number> } | { ok: false; over: number } {
  const total = Object.values(wanted).reduce((t, x) => t + Math.max(0, Math.floor(x)), 0);
  if (total > owned) return { ok: false, over: total - owned };
  return { ok: true, shares: Object.fromEntries(Object.entries(wanted).map(([k, v]) => [k, Math.max(0, Math.floor(v))])) };
}

/** Equal split of one order's pieces among diners; the remainder stays unassigned. */
export const equalShare = (pieces: number, people: number) => Math.floor(pieces / Math.max(1, people));

/** Dishes ranked for a target from usable records: dietary and price limits first, then the best fit. */
export function rankForTarget(target: number, ids: string[], data: Record<string, NutritionRecord> = APPROVED, cap: number | null = null) {
  const out: { dishId: string; plan: PortionPlan }[] = [];
  for (const id of ids) {
    const d = DISH_BY_ID[id];
    if (!d) continue;
    const plate = { id: d.id, pieces: d.pieces, price: d.price, available: d.available };
    const rec = usable(data[id], plate, RECIPE_REVISION[id]);
    if (!rec || !d.pieces) continue;
    const g = gramsPerOrder(rec, plate);
    if (!g) continue;
    const plan = planPortion({ target, piecesPerOrder: d.pieces, gramsPerOrder: g, price: d.price, cap });
    if (plan.overCap) continue;
    out.push({ dishId: id, plan });
  }
  return out.sort((a, b) => a.plan.shortfall - b.plan.shortfall || a.plan.spare - b.plan.spare || a.plan.charge - b.plan.charge).slice(0, 3);
}
