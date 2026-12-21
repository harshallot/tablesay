// What the app may say about protein, and the arithmetic behind it. Every claim needs restaurant evidence:
// an approved tag can support the words "High protein"; a verified, approved measurement can support a number
// with its serving basis. Nothing is derived from a dish name, a photo or a model. This menu has neither yet,
// so guests see the honest fallback and ordinary ordering; tests exercise the states with isolated samples
// passed in as a catalogue, which never reaches the guest bundle.
import { MENU } from "../data/menu";
import type { Dish } from "../data/types";
import { APPROVED, RECIPE_REVISION, usable, type NutritionRecord } from "./protein";

export interface ProteinTag { itemId: string; approval: "approved" | "pending"; reviewer: string; date: string }
/** A documented, approved rule that turns a verified amount into the words "High protein". */
export interface ProteinRule { minGramsPerServing: number; approvedBy: string; date: string }

/** Approved high-protein tags for this restaurant. Empty: none supplied yet. */
export const TAGS: Record<string, ProteinTag> = {};
/** No classification rule has been approved. */
export const RULE: ProteinRule | null = null;

export interface CatalogDish { id: string; name: string; price: number; course: string; role?: string; veg: string; jain: string; available: boolean; pieces: number | null; ingredient?: string }
export interface ProteinCatalog { dishes: CatalogDish[]; records: Record<string, NutritionRecord>; tags: Record<string, ProteinTag>; rule: ProteinRule | null; revisions: Record<string, string> }

const fromMenu = (d: Dish): CatalogDish => ({ id: d.id, name: d.name, price: d.price, course: d.course, role: d.role, veg: d.veg, jain: d.jain, available: d.available && !d.alcohol, pieces: d.pieces, ingredient: d.ingredient });
/** Today's menu with today's evidence. */
export const liveCatalog = (): ProteinCatalog => ({ dishes: MENU.map(fromMenu), records: APPROVED, tags: TAGS, rule: RULE, revisions: RECIPE_REVISION });

/** A verified amount for one sold order or one measured serving of this dish, with its basis, or null. */
export function factFor(c: ProteinCatalog, id: string): { grams: number; basis: string; perPiece: number | null } | null {
  const d = c.dishes.find((x) => x.id === id);
  if (!d) return null;
  const rec = usable(c.records[id], { id, pieces: d.pieces, price: d.price, available: d.available }, c.revisions[id]);
  if (!rec) return null;
  if (rec.basis === "whole_order") return { grams: rec.proteinGramsPerBasis, basis: d.pieces ? `plate of ${d.pieces}` : "plate", perPiece: null };
  if (rec.basis === "uniform_piece") return { grams: rec.proteinGramsPerBasis * (d.pieces ?? 0), basis: `plate of ${d.pieces}`, perPiece: rec.proteinGramsPerBasis };
  return { grams: rec.proteinGramsPerBasis, basis: "serving", perPiece: null };
}

/** Whether the words "High protein" are supported for this dish. */
export function highProtein(c: ProteinCatalog, id: string): boolean {
  if (c.tags[id]?.approval === "approved") return true;
  const f = factFor(c, id);
  return Boolean(f && c.rule && f.basis === "serving" && f.grams >= c.rule.minGramsPerServing);
}

/** The visible label for a dish: a verified amount with its basis, the approved words, or nothing. */
export function proteinLabel(c: ProteinCatalog, id: string): string | null {
  const f = factFor(c, id);
  if (f) return `${fmt(f.grams)} g protein / ${f.basis === "serving" ? "serving" : "plate"}`;
  return highProtein(c, id) ? "High protein" : null;
}

export const fmt = (g: number) => (Number.isInteger(g) ? String(g) : g.toFixed(1).replace(/\.0$/, ""));

export interface PickFilter { course?: string | null; veg?: boolean; jain?: boolean; exclude?: string[]; perServingMin?: number | null }

/** Up to two eligible high-protein dishes for a table or part of it. No numbers are needed to qualify. */
export function groupPicks(c: ProteinCatalog, f: PickFilter): string[] {
  const okCourse = (d: CatalogDish) => !f.course || d.course === f.course || (f.course === "starter" && d.course === "snack");
  const pool = c.dishes.filter((d) => d.available && okCourse(d) && (!f.veg || d.veg === "yes") && (!f.jain || (d.jain === "yes" && d.veg === "yes")) && !(f.exclude ?? []).includes(d.id) && highProtein(c, d.id));
  const sized = f.perServingMin ? pool.filter((d) => { const x = factFor(c, d.id); return x !== null && x.basis === "serving" && x.grams >= f.perServingMin!; }) : pool;
  const first = sized[0];
  if (!first) return [];
  const second = sized.find((d) => d.id !== first.id && d.ingredient !== first.ingredient) ?? sized.find((d) => d.id !== first.id);
  return second ? [first.id, second.id] : [first.id];
}

/** What the catalogue can support at all, so the screen picks the honest state. */
export function coverage(c: ProteinCatalog): "numbers" | "tags" | "none" {
  if (c.dishes.some((d) => d.available && factFor(c, d.id))) return "numbers";
  if (c.dishes.some((d) => d.available && c.tags[d.id]?.approval === "approved")) return "tags";
  return "none";
}

// ---------- solo ----------

export interface Meal { ids: string[]; grams: number; price: number }
const MEAL_PART = (d: CatalogDish) => d.course === "bread" || d.role === "dal" || d.course === "rice" || d.role === "rice";

/**
 * Two complete meals that reach a solo target: one main with one accompaniment, the cheapest first and then
 * the cheapest that shares no component with it, so the choice is a real contrast. Amounts stay unrounded.
 */
export function mealsFor(c: ProteinCatalog, target: number, o: { veg?: boolean; jain?: boolean; cap?: number | null } = {}): { meals: Meal[]; nearest: Meal | null } {
  if (!(target > 0) || !Number.isFinite(target)) return { meals: [], nearest: null };
  const ok = (d: CatalogDish) => d.available && (!o.veg || d.veg === "yes") && (!o.jain || (d.jain === "yes" && d.veg === "yes")) && factFor(c, d.id) !== null;
  const mains = c.dishes.filter((d) => ok(d) && d.course === "main" && !MEAL_PART(d));
  const parts = c.dishes.filter((d) => ok(d) && MEAL_PART(d));
  const all: Meal[] = [];
  for (const m of mains) {
    for (const p of parts) {
      const g = factFor(c, m.id)!.grams + factFor(c, p.id)!.grams;
      all.push({ ids: [m.id, p.id], grams: g, price: m.price + p.price });
    }
  }
  const capOk = (x: Meal) => o.cap === undefined || o.cap === null || x.price <= o.cap;
  const reach = all.filter((x) => x.grams >= target && capOk(x)).sort((a, b) => a.price - b.price || b.grams - a.grams);
  const first = reach[0];
  const second = first ? reach.find((x) => x !== first && !x.ids.some((id) => first.ids.includes(id))) : undefined;
  const meals = first ? (second ? [first, second] : [first]) : [];
  const nearest = meals.length ? null : all.filter(capOk).sort((a, b) => b.grams - a.grams || a.price - b.price)[0] ?? null;
  return { meals, nearest };
}

/** Grams of the selected lines, or null when any selected food has no verified amount (no partial totals). */
export function selectedGrams(c: ProteinCatalog, lines: { dishId: string; qty: number }[]): number | null {
  let sum = 0;
  for (const l of lines) {
    if (l.qty <= 0) continue;
    const f = factFor(c, l.dishId);
    if (!f) return null;
    sum += f.grams * l.qty;
  }
  return sum;
}

/** Progress against a solo target: the exact gap, met only at or above the target, the bar capped at full. */
export function progress(grams: number, target: number) {
  const gap = target - grams;
  return { grams, target, gap: gap > 0 ? gap : 0, over: gap < 0 ? -gap : 0, met: grams >= target, fill: Math.max(0, Math.min(1, grams / target)) };
}

/** Optional sides that would help close a solo gap, best fit first. Hidden once the target is met. */
export function sidesFor(c: ProteinCatalog, gap: number, exclude: string[], o: { veg?: boolean; jain?: boolean } = {}): string[] {
  if (!(gap > 0)) return [];
  const pool = c.dishes.filter((d) => d.available && !exclude.includes(d.id) && (d.course === "side" || d.course === "drink" || d.role === "side") && (!o.veg || d.veg === "yes") && (!o.jain || (d.jain === "yes" && d.veg === "yes")) && factFor(c, d.id));
  const g = (d: CatalogDish) => factFor(c, d.id)!.grams;
  return pool.sort((a, b) => Number(g(a) < gap) - Number(g(b) < gap) || (g(a) >= gap && g(b) >= gap ? a.price - b.price : g(b) - g(a))).slice(0, 3).map((d) => d.id);
}

/** A custom amount: a positive, finite number of grams, or null. */
export function readTarget(s: string): number | null {
  const n = Number(String(s).trim().replace(/\s*(g|gm|grams?)$/i, ""));
  return Number.isFinite(n) && n > 0 && n <= 300 ? n : null;
}
