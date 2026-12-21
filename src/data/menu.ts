// The menu the app reads. Data comes from data/tablesay-menu.csv through scripts/import-menu.mjs.
import { MENU, SECTIONS } from "./menu.generated";
import type { Dish } from "./types";

export { MENU, SECTIONS };
export type { Dish } from "./types";
export { RESTAURANT } from "./theme";

export const DISH_BY_ID: Record<string, Dish> = Object.fromEntries(MENU.map((d) => [d.id, d]));

export const isVeg = (d: Dish) => d.veg === "yes";
export const isNonVeg = (d: Dish) => d.veg === "no";

/**
 * Jain: only dishes on the restaurant's Jain menu ("yes"). A listed Jain dish is an ordinary item with its own id,
 * name, price and stock, so a diner never has to ask for a preparation. "on_request", "no" and "unknown" never
 * qualify: "on_request" rows are candidates the restaurant may list later, and no version is invented by a prefix.
 */
export const jainOk = (d: Dish) => d.veg === "yes" && d.jain === "yes";
/** The dishes on the Jain menu, in menu order. */
export const JAIN_MENU: Dish[] = MENU.filter(jainOk);

/** Every dish in a family (the regular dish and its listed Jain version), or just the dish itself. */
export function familyOf(d: Dish): Dish[] {
  return d.familyId ? MENU.filter((x) => x.familyId === d.familyId) : [d];
}
/**
 * The listed Jain version of a dish: itself when it is already on the Jain menu, else its family's Jain dish
 * (sold out or not, so a sold-out version is never swapped for the regular one), else null.
 */
export function jainVersion(d: Dish): Dish | null {
  if (jainOk(d)) return d;
  return familyOf(d).find((x) => x.id !== d.id && jainOk(x)) ?? null;
}
/** The regular dish a listed Jain version belongs with, or null when the dish has no regular counterpart. */
export function regularVersion(d: Dish): Dish | null {
  if (!d.familyId) return null;
  return familyOf(d).find((x) => x.id !== d.id && !jainOk(x)) ?? null;
}
export const veganOk = (d: Dish) => d.veg === "yes" && (d.vegan === "yes" || d.vegan === "on_request");

export const SPICE_LABEL: Record<Dish["spice"], string> = { none: "Not spicy", mild: "Mild", medium: "Medium", hot: "Spicy", "n/a": "" };

/** Second line of a menu row: a known portion and heat, or one helpful description. Unknowns left out. */
export function rowDetail(d: Dish): string {
  const bits = [d.pieces ? d.portion : "", d.spice !== "n/a" && d.spice !== "none" ? SPICE_LABEL[d.spice] : ""].filter(Boolean);
  if (bits.length) return bits.join(" · ");
  return d.portion && !/^1 (plate|portion)$/.test(d.portion) ? d.portion : d.desc.split(/[.,]/)[0];
}

/** Units one plate gives for sharing. Comparable bites when the count is generous for the people it serves; otherwise servings. */
export function plateUnits(d: Dish, piecesEach: number): { bites: number; unit: "pieces" | "servings"; estimate: boolean } {
  if (d.pieces && d.pieces >= 2 * d.servesMax) return { bites: d.pieces, unit: "pieces", estimate: false };
  const servings = (d.servesMin + d.servesMax) / 2;
  return { bites: servings * piecesEach, unit: "servings", estimate: true };
}

export function searchDishes(q: string, list: Dish[] = MENU): Dish[] {
  const t = q.trim().toLowerCase();
  if (!t) return list;
  const words = t.split(/\s+/);
  return list.filter((d) => {
    const hay = [d.name, ...d.aliases, d.category, d.ingredient, d.cuisine.replace(/_/g, " ")].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
