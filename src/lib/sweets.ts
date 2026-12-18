// "One piece each": desserts sold in countable pieces, for however many want dessert.
// Everything here is computed from the live catalogue and the draft. Nothing is added: the view shows the
// result and the diner's own Add commits it through addLines. Money is whole rupees, as on the menu.
import { MENU, jainOk, veganOk, type Dish } from "../data/menu";
import { headcount, type Party } from "./party";

export interface PortionMath {
  portions: number;
  pieces: number;
  spare: number;
  add: number;
  total: number;
  left: number | null;
}

/** The handoff contract's comparePortions, in rupees. Throws on anything that isn't a whole, safe amount. */
export function comparePortions(people: number, perPack: number, price: number, subtotal: number, cap: number | null): PortionMath {
  const amounts = [people, perPack, price, subtotal];
  if (cap !== null) amounts.push(cap);
  if (amounts.some((n) => !Number.isSafeInteger(n) || n < 0) || people === 0 || perPack === 0) throw new RangeError("Invalid quantity or money");
  const portions = Math.ceil(people / perPack);
  const pieces = portions * perPack;
  const add = portions * price;
  const total = subtotal + add;
  if (![pieces, total].every(Number.isSafeInteger)) throw new RangeError("Out of range");
  return { portions, pieces, spare: pieces - people, add, total, left: cap === null ? null : cap - total };
}

/** Desserts the whole table could eat, sold by a known piece count. A scoop or a whole kulfi is another unit. */
export function countableDesserts(party: Party, menu: Dish[] = MENU): Dish[] {
  return menu.filter(
    (d) =>
      d.course === "dessert" &&
      d.available &&
      !d.alcohol &&
      typeof d.pieces === "number" &&
      d.pieces > 0 &&
      Number.isSafeInteger(d.price) &&
      // We don't know which diners are skipping dessert, so every restriction at the table still applies.
      (party.jain === 0 || jainOk(d)) &&
      (party.vegan === 0 || veganOk(d)) &&
      (party.veg === 0 && !party.allVeg ? true : d.veg === "yes"),
  );
}

export interface SweetOption extends PortionMath {
  dishId: string;
  name: string;
  perPack: number;
  price: number;
  fits: boolean;
  over: number;
}

export interface SweetsDecision {
  count: number;
  /** The food cap this is measured against, or null when the table gave none. */
  cap: number | null;
  subtotal: number;
  options: SweetOption[];
  fitting: SweetOption[];
  /** Asked for but over the cap: shown as a reason, never as a competing Add. */
  over: SweetOption[];
  mode: "one" | "many" | "none";
}

/**
 * The food cap for this decision. A whole-meal budget counts what's already in the draft; a per-round
 * budget is the room for this round alone.
 */
export function foodCap(party: Party, subtotal: number): { cap: number | null; subtotal: number } {
  if (!party.budget) return { cap: null, subtotal };
  return party.budgetScope === "round" ? { cap: party.budget, subtotal: 0 } : { cap: party.budget, subtotal };
}

export function sweetsDecision(opts: { count: number; party: Party; subtotal: number; dishIds?: string[]; menu?: Dish[] }): SweetsDecision {
  const count = Math.max(1, Math.min(40, Math.round(opts.count)));
  const { cap, subtotal } = foodCap(opts.party, opts.subtotal);
  let dishes = countableDesserts(opts.party, opts.menu);
  if (opts.dishIds?.length) dishes = dishes.filter((d) => opts.dishIds!.includes(d.id));
  const options = dishes
    .map((d): SweetOption => {
      const m = comparePortions(count, d.pieces!, d.price, subtotal, cap);
      return { ...m, dishId: d.id, name: d.name, perPack: d.pieces!, price: d.price, fits: m.left === null || m.left >= 0, over: m.left !== null && m.left < 0 ? -m.left : 0 };
    })
    .sort((a, b) => a.add - b.add || a.name.localeCompare(b.name));
  const fitting = options.filter((o) => o.fits);
  const over = options.filter((o) => !o.fits);
  return { count, cap, subtotal: opts.subtotal, options, fitting, over, mode: fitting.length === 0 ? "none" : fitting.length === 1 ? "one" : "many" };
}

/** How many usually want dessert: the whole table until someone changes it. */
export const defaultDessertCount = (party: Party) => headcount(party) || 2;
