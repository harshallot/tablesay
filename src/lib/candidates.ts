// Which dishes a round may use, and a varied order for them. Shared by the deck, the built-in planner and the model prompt.
import { DISH_BY_ID, MENU, type Dish } from "../data/menu";
import { computeQuantities, budgetLeft } from "./allocate";
import { conflicts, kinds, planKinds, restCount, type Party } from "./party";

export type RoundCourse = "starters" | "mains" | "breads" | "desserts" | "drinks";

export function inCourse(d: Dish, c: RoundCourse): boolean {
  switch (c) {
    case "starters":
      return (d.course === "starter" || d.course === "snack") && d.sharing === "shared" && d.role !== "soup";
    case "mains":
      return d.course === "main" && d.sharing === "shared";
    case "breads":
      return d.course === "bread";
    case "desserts":
      return d.course === "dessert";
    case "drinks":
      return d.course === "drink";
  }
}

/** Hard rules, before any ranking or model: course, availability, no alcohol, allergy hints, spice, someone here can eat it. */
export function eligible(p: Party, course: RoundCourse, exclude: string[] = []): Dish[] {
  const ks = kinds(p);
  return MENU.filter((d) => {
    if (!inCourse(d, course) || !d.available || d.alcohol || exclude.includes(d.id)) return false;
    if (conflicts(d, p).length) return false;
    if (p.spice === "mild" && (d.spice === "hot" || d.spice === "medium")) return false;
    if (d.veg === "unknown") return false;
    if (p.allVeg && d.veg !== "yes") return false;
    if (p.riceLater && isRice(d)) return false;
    // Before the rest are described, keep both veg and non-veg in play without assuming either.
    if (ks.length && p.others !== null) return ks.some((k) => k.ok(d));
    if (d.veg === "no") return restCount(p) > 0 || p.veg === 0;
    return true;
  });
}

/** Rice plates, biryani and pulao: held back when the table wants rice later. */
export const isRice = (d: Dish) => ["rice", "biryani", "pulao"].includes(d.role) || /\brice\b/i.test(d.name);

/** A light nudge toward what the table said it fancies; never a filter. */
export function cravingScore(d: Dish, p: Party): number {
  switch (p.craving) {
    case "crispy":
      return d.textures.some((t) => /crisp|fried|crunch/.test(t)) ? 2 : 0;
    case "tandoor":
      return d.textures.some((t) => /grill|smok|char|tandoor/.test(t)) || /tandoor/i.test(d.desc) ? 2 : 0;
    case "mild":
      return d.spice === "mild" || d.spice === "none" ? 1.5 : d.spice === "hot" ? -1.5 : 0;
    case "spicy":
      return d.spice === "hot" ? 2 : d.spice === "medium" ? 1 : 0;
    default:
      return 0;
  }
}

const SPICE_N = { none: 0, mild: 1, medium: 2, hot: 3, "n/a": 0 } as const;

function similarity(a: Dish, b: Dish): number {
  let s = 0;
  if (a.ingredient === b.ingredient) s += 3;
  if (a.cuisine === b.cuisine) s += 1;
  s += a.textures.filter((t) => b.textures.includes(t)).length * 0.6;
  if (a.spice === b.spice) s += 0.4;
  return s;
}

/** Greedy pick that rotates ingredient, texture, heat and cuisine: no run of five paneers. */
export function varied(list: Dish[], p: Party, n: number, opts: { photos?: boolean; prefer?: (d: Dish) => number } = {}): Dish[] {
  const ks = kinds(p);
  const base = (d: Dish) =>
    ks.filter((k) => k.ok(d)).reduce((s, k) => s + k.count, 0) * 0.4 +
    (opts.photos && d.hasPhoto ? 1.5 : 0) +
    (p.spice === "hot" ? SPICE_N[d.spice] * 0.4 : 0) +
    (p.budget ? -d.price / 300 : 0) +
    cravingScore(d, p) +
    (opts.prefer?.(d) ?? 0);
  const out: Dish[] = [];
  const pool = [...list];
  while (out.length < n && pool.length) {
    let best = 0;
    let bestScore = -Infinity;
    pool.forEach((d, i) => {
      const penalty = out.reduce((s, o, j) => s + similarity(d, o) * (j >= out.length - 2 ? 1.5 : 1), 0);
      const score = base(d) - penalty - i * 0.01; // file order breaks ties
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    out.push(pool.splice(best, 1)[0]);
  }
  return out;
}

/** Compact candidate lines for the model. Never the whole menu, never photos, credits or names. */
export function candidateLines(dishes: Dish[]): string {
  return dishes
    .map((d) => {
      const tags = [
        d.veg === "yes" ? "veg" : "nonveg",
        d.jain === "yes" ? "jain" : d.jain === "on_request" ? "jain-on-request" : "",
        d.vegan === "yes" ? "vegan" : d.vegan === "on_request" ? "vegan-on-request" : "",
        d.ingredient,
        d.spice,
        ...d.textures.slice(0, 2),
      ].filter(Boolean);
      return `${d.id}|${d.name}|₹${d.price}|${d.portion}|${tags.join(",")}`;
    })
    .join("\n");
}

/** The pool sent to a model: varied, with enough for every group, expanded deterministically if thin. */
export function modelCandidates(p: Party, course: RoundCourse, exclude: string[] = [], cap = 24): Dish[] {
  const pool = eligible(p, course, exclude);
  const picked = varied(pool, p, Math.min(cap, pool.length));
  for (const k of kinds(p)) {
    if (picked.filter((d) => k.ok(d)).length >= 4) continue;
    for (const d of pool) if (k.ok(d) && !picked.includes(d) && picked.filter((x) => k.ok(x)).length < 4) picked.push(d);
  }
  return picked;
}

/**
 * Built-in starter choice: cover each group, then add variety up to about one dish per three people.
 * If a budget is set, swap the dearest dish for a cheaper one that suits the same groups until it fits.
 */
export function chooseDishes(p: Party, course: RoundCourse, exclude: string[] = [], liked: string[] = [], previousRounds = 0): { ids: string[]; overBudget: boolean } {
  const pool = eligible(p, course, exclude);
  const ks = planKinds(p);
  const people = ks.reduce((s, k) => s + k.count, 0);
  const want = course === "starters" ? Math.max(2, Math.min(4, Math.round(people / 3))) : Math.max(2, Math.min(4, Math.round(people / 2.5)));
  const chosen: Dish[] = liked.map((id) => DISH_BY_ID[id]).filter((d) => d && pool.includes(d));
  for (const k of ks) {
    // People who eat chicken get a chicken or meat dish, not only the veg ones.
    const covered = (d: Dish) => k.ok(d) && (k.key === "both" || k.key === "chicken" ? d.veg === "no" : true);
    if (chosen.some(covered)) continue;
    const options = pool.filter((d) => covered(d) && !chosen.includes(d));
    const best = varied(options.length ? options : pool.filter((d) => k.ok(d) && !chosen.includes(d)), p, 1, {
      // A dish the less restricted groups can share too goes further.
      prefer: (d) => ks.filter((o) => o.ok(d)).length * 0.8 + (k.key === "chicken" || k.key === "both" ? (d.veg === "no" ? 0.8 : 0) : 0),
    })[0];
    if (best) chosen.push(best);
  }
  if (chosen.length < want) {
    const more = varied(pool.filter((d) => !chosen.includes(d)), p, want - chosen.length, { prefer: (d) => -chosen.reduce((s, c) => s + similarity(d, c), 0) });
    chosen.push(...more);
  }
  const limit = budgetLeft(p, previousRounds);
  const total = (ids: string[]) => computeQuantities(ids, p).reduce((s, l) => s + DISH_BY_ID[l.dishId].price * l.qty, 0);
  let ids = chosen.map((d) => d.id);
  if (limit !== null) {
    for (let guard = 0; guard < 12 && total(ids) > limit; guard++) {
      const dear = [...ids].sort((a, b) => DISH_BY_ID[b].price - DISH_BY_ID[a].price);
      let swapped = false;
      for (const id of dear) {
        if (liked.includes(id)) continue;
        const d = DISH_BY_ID[id];
        const serves = ks.filter((k) => k.ok(d));
        const cheaper = pool
          .filter((x) => !ids.includes(x.id) && x.price < d.price && serves.every((k) => k.ok(x)))
          .sort((a, b) => a.price - b.price)[0];
        if (cheaper) {
          ids = ids.map((x) => (x === id ? cheaper.id : x));
          swapped = true;
          break;
        }
      }
      if (!swapped) {
        // Drop an extra dish only if every group still has something.
        const droppable = [...ids].reverse().find((id) => !liked.includes(id) && ks.every((k) => ids.filter((x) => x !== id).some((x) => k.ok(DISH_BY_ID[x]))));
        if (!droppable || ids.length <= 1) break;
        ids = ids.filter((x) => x !== droppable);
      }
    }
  }
  return { ids, overBudget: limit !== null && total(ids) > limit };
}
