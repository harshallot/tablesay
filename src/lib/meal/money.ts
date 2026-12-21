// Money in whole paise. Rupees from the catalogue become paise once, here, and every sum after that is integer
// arithmetic, so line sums always equal totals and a split always adds back up.
import type { Paise } from "./types";

/** Catalogue rupees to paise. Refuses anything that isn't a finite, non-negative amount to the paisa. */
export function toPaise(rupees: number): Paise {
  if (!Number.isFinite(rupees) || rupees < 0) throw new RangeError(`not a price: ${rupees}`);
  const p = Math.round(rupees * 100);
  if (Math.abs(p - rupees * 100) > 1e-6) throw new RangeError(`more precise than a paisa: ${rupees}`);
  return p;
}

const int = (p: Paise) => {
  if (!Number.isSafeInteger(p)) throw new RangeError(`not whole paise: ${p}`);
  return p;
};

/** Sum of whole paise. */
export const addPaise = (...xs: Paise[]): Paise => xs.reduce((t, x) => t + int(x), 0);

/** A line's amount: price × quantity, both whole numbers. */
export function lineAmount(pricePaise: Paise, qty: number): Paise {
  if (!Number.isSafeInteger(qty) || qty < 0) throw new RangeError(`not a quantity: ${qty}`);
  return int(pricePaise) * qty;
}

/**
 * An exact split into `n` shares that add back to the total. The remainder goes one paisa at a time to the first
 * shares, so no two shares differ by more than a paisa. ₹890 four ways is 22250 paise each.
 */
export function splitPaise(total: Paise, n: number): Paise[] {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`not a number of shares: ${n}`);
  int(total);
  const base = Math.floor(total / n);
  const rest = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

/** "₹1,230" or "₹1,230.50", for display only. */
export function formatPaise(p: Paise): string {
  int(p);
  const r = Math.floor(p / 100);
  const ps = p % 100;
  return `₹${r.toLocaleString("en-IN")}${ps ? `.${String(ps).padStart(2, "0")}` : ""}`;
}
