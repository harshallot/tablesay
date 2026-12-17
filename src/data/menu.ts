// The menu the app reads. Data comes from data/menu-sagar.csv through scripts/import-menu.mjs.
import { MENU, SECTIONS } from "./menu.generated";
import type { Dish } from "./types";

export { MENU, SECTIONS };
export type { Dish } from "./types";
export { RESTAURANT } from "./theme";

export const DISH_BY_ID: Record<string, Dish> = Object.fromEntries(MENU.map((d) => [d.id, d]));

export const isVeg = (d: Dish) => d.veg === "yes";
export const isNonVeg = (d: Dish) => d.veg === "no";

/** Jain: "yes" as prepared, or "on_request" with the listed change. "no" and "unknown" never qualify. */
export const jainOk = (d: Dish) => d.veg === "yes" && (d.jain === "yes" || d.jain === "on_request");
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
