// Shared policy: what a dish may be offered or staged for, what a phrase names, whether a price or a quantity
// makes sense, and what an allergy holds. Pure functions over the catalogue and the meal's facts. It reuses the
// existing catalogue rules (jainOk, resolvePrep, the dish name index) rather than restating them.
import { DISH_BY_ID, MENU, jainOk } from "../../data/menu";
import type { Dish } from "../../data/types";
import { buildIndex, readDishes, type DishIndex } from "../guide/state";
import { closestDish } from "../orderText";
import { resolvePrep } from "./prep";
import { toPaise } from "./money";
import type { Audience, Constraint, Hold, Line, Paise, Problem, Rule } from "./types";

export { jainOk, resolvePrep };

/** Vegan as served, or the vegan preparation when the guest chose it. Never assumed. */
export function veganFor(d: Dish, prep: "vegan" | null | undefined): boolean {
  if (d.veg !== "yes") return false;
  if (d.vegan === "yes") return true;
  return d.vegan === "on_request" && prep === "vegan";
}

// Lowercase and compare whole ingredient words, including regular menu plurals.
function ingredientWords(text: string): string {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((word) => {
    if (word.endsWith("ies")) return word.slice(0, -3) + "y";
    if (/(?:sh|ch|x|z|ss|o)es$/.test(word)) return word.slice(0, -2);
    return word.length > 2 && !word.endsWith("ss") ? word.replace(/s$/, "") : word;
  }).join(" ");
}

/** Each catalogue signal contributes once. A preference never makes a dish eligible. */
export function matchScore(dish: Dish, prefs: { ingredient?: unknown; taste?: unknown }): number {
  const ingredient = typeof prefs.ingredient === "string" ? ingredientWords(prefs.ingredient) : "";
  const taste = typeof prefs.taste === "string" ? prefs.taste.trim().toLowerCase() : "";
  let score = 0;
  if (ingredient) {
    if (ingredientWords(dish.ingredient) === ingredient) score += 3;
    if ([dish.name, ...dish.aliases].some((name) => ` ${ingredientWords(name)} `.includes(` ${ingredient} `))) score += 2;
  }
  if (taste) {
    if (dish.textures.some((value) => value.toLowerCase().includes(taste))) score += 2;
    if (dish.desc.toLowerCase().includes(taste)) score++;
  }
  return score;
}

// ---------- audiences ----------

const parentsOf = (a: Audience): string[] => (a.relation.kind === "root" ? [] : a.relation.kind === "partition" ? [a.relation.of] : a.relation.of);

/** Stage A can describe "the others" as either a partition or a direct subset of the table. */
export function isOtherGroup(a: Pick<Audience, "relation" | "rules" | "count">, root: string, count: number | null): boolean {
  if (!count || a.count !== count || a.rules.length) return false;
  const r = a.relation;
  return r.kind === "partition" ? r.of === root : r.kind === "subset" && r.of.length === 1 && r.of[0] === root;
}

/** The audience and every audience it sits inside. */
export function ancestorsOf(audiences: Audience[], id: string): string[] {
  const out: string[] = [];
  const walk = (x: string) => {
    if (out.includes(x)) return;
    out.push(x);
    const a = audiences.find((y) => y.id === x);
    if (a) for (const p of parentsOf(a)) walk(p);
  };
  walk(id);
  return out;
}

/**
 * Everyone a line for these audiences feeds: the audiences themselves and every group inside them. A dish for
 * "the Jain pair" also feeds "the one of them who is vegan", so it has to suit both.
 */
export function fedBy(audiences: Audience[], ids: string[]): string[] {
  const out = new Set<string>(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of audiences) {
      if (out.has(a.id)) continue;
      if (parentsOf(a).some((p) => out.has(p))) {
        out.add(a.id);
        grew = true;
      }
    }
  }
  return [...out];
}

const appliesTo = (c: Constraint, chain: string[]) =>
  c.subject === "meal" || (typeof c.subject === "object" && "audienceId" in c.subject && chain.includes(c.subject.audienceId));

/** The diet rules an audience lives by: its own, those of every group it sits inside, and diet restrictions on them. */
export function rulesFor(audiences: Audience[], constraints: Constraint[], id: string): Set<Rule> {
  const chain = ancestorsOf(audiences, id);
  const rules = new Set<Rule>();
  for (const x of chain) for (const r of audiences.find((a) => a.id === x)?.rules ?? []) rules.add(r);
  for (const c of constraints) if (c.type === "diet" && c.strength === "restriction" && appliesTo(c, chain)) rules.add(c.value as Rule);
  return rules;
}

/** Include inherited rules and everyone sharing this request, as in eligible(). */
export function audienceRules(facts: { audiences: Audience[]; constraints: Constraint[] }, ids: string[]): Set<Rule> {
  const targets = ids.length ? ids : facts.audiences.filter((a) => a.relation.kind === "root").map((a) => a.id);
  return new Set(fedBy(facts.audiences, targets).flatMap((id) => [...rulesFor(facts.audiences, facts.constraints, id)]));
}

export const HEAT = ["none", "mild", "medium", "hot"] as const;

export interface EligibleOpts {
  prep?: "vegan" | null;
  /** Suggestions never include alcohol. A guest may still name a drink for a table with no kids. */
  purpose?: "suggest" | "stage";
}
export type Verdict = { ok: true } | { ok: false; problem: Problem; audienceId?: string };

/**
 * Whether a dish may go to these audiences. A shared dish must suit every audience it is for and every group
 * inside them. Unknown suitability fails a hard restriction. Preferences never block.
 */
export function eligible(dish: Dish | undefined, audienceIds: string[], facts: { audiences: Audience[]; constraints: Constraint[] }, opts: EligibleOpts = {}): Verdict {
  if (!dish) return { ok: false, problem: "unknown_dish" };
  if (!dish.available) return { ok: false, problem: "unavailable" };
  if (dish.alcohol && (opts.purpose ?? "suggest") === "suggest") return { ok: false, problem: "alcohol" };
  const fed = fedBy(facts.audiences, audienceIds.length ? audienceIds : facts.audiences.filter((a) => a.relation.kind === "root").map((a) => a.id));
  for (const id of fed) {
    const rules = rulesFor(facts.audiences, facts.constraints, id);
    if (rules.has("veg") && dish.veg !== "yes") return { ok: false, problem: "diet", audienceId: id };
    if (rules.has("jain") && !jainOk(dish)) return { ok: false, problem: "diet", audienceId: id };
    if (rules.has("vegan") && !veganFor(dish, opts.prep)) return { ok: false, problem: "diet", audienceId: id };
    if (rules.has("kids") && dish.alcohol) return { ok: false, problem: "alcohol", audienceId: id };
    const chain = ancestorsOf(facts.audiences, id);
    for (const c of facts.constraints) {
      if (c.strength !== "restriction" || !appliesTo(c, chain)) continue;
      if (c.type === "allergy" && allergenHit(dish, String(c.value))) return { ok: false, problem: "allergy", audienceId: id };
      if (c.type === "heat" && dish.spice !== "n/a" && HEAT.indexOf(dish.spice) > HEAT.indexOf(c.value as (typeof HEAT)[number])) return { ok: false, problem: "heat", audienceId: id };
      if (c.type === "exclude") {
        const v = c.value as { dishId?: string; ingredient?: string };
        if ((v.dishId && v.dishId === dish.id) || (v.ingredient && dish.ingredient.toLowerCase() === v.ingredient.toLowerCase())) return { ok: false, problem: "excluded", audienceId: id };
      }
    }
  }
  if (opts.prep === "vegan" && resolvePrep(dish, "vegan") === "invalid") return { ok: false, problem: "diet" };
  return { ok: true };
}

/** Allergen data is unverified, so it only ever blocks. Wheat also covers gluten and barley. */
export function allergenHit(d: Dish, allergen: string): boolean {
  const a = allergen.toLowerCase().replace(/\s+/g, "_");
  if (d.allergens.includes(a)) return true;
  return a === "wheat" && (d.allergens.includes("gluten") || d.allergens.includes("barley"));
}

// ---------- phrases ----------

let index: DishIndex | null = null;
const idx = () => (index ??= buildIndex(MENU));

export type Resolved =
  | { kind: "one"; dishId: string; qty: number | null }
  | { kind: "options"; dishIds: string[]; qty: number | null }
  | { kind: "missing"; closestDish: string | null; qty: number | null };

/**
 * What a phrase names on the menu: one dish, a few to choose from, or nothing (with the closest dish we do have).
 * A count only comes from the guest's own words; a missing count stays null.
 */
const FILLER = new Set(["the", "a", "an", "some", "our", "that", "those", "this", "these", "one", "ones", "please", "plate", "plates", "portion", "portions", "order", "orders", "of", "and", "with", "for"]);
const stem = (w: string) => w.replace(/(?:es|s)$/, "");
/** Common spellings of one menu word, so a transcript's "chilly" finds Paneer Chilli Dry. Spelling only, never a new dish. */
const SPELLINGS: [RegExp, string][] = [[/\bchill?(?:y|ie|i)\b/gi, "chilli"], [/\bkabab\b/gi, "kebab"]];
const spell = (s: string) => SPELLINGS.reduce((t, [re, to]) => t.replace(re, to), s);
/** The words of a phrase that name food, without articles, fillers or serving words. */
const foodWords = (phrase: string) => phrase.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !FILLER.has(w));
/** Every food word of the phrase is in the dish's name or aliases ("ice cream" is not Cream of Tomato Soup). */
const covers = (d: Dish, words: string[]) => {
  const hay = spell([d.name, ...d.aliases].join(" ")).toLowerCase();
  return words.every((w) => hay.includes(stem(w)));
};

export function resolvePhrase(phrase: string, unit: string | null = null, qty: number | null = null): Resolved {
  const clean = spell(phrase).replace(/^\s*(?:the|a|an|some|our|that|those|this|these)\s+/i, "");
  const said = [qty ?? "", unit ?? "", clean].filter((x) => x !== "").join(" ");
  const words = foodWords(clean);
  const { named: found, unknown } = readDishes(said, idx());
  const named = found.filter((x) => DISH_BY_ID[x.dishId] && covers(DISH_BY_ID[x.dishId], words));
  const n = qty ?? found[0]?.qty ?? null;
  if (named.length === 1 && !unknown.length) return { kind: "one", dishId: named[0].dishId, qty: n };
  if (named.length > 1) return { kind: "options", dishIds: named.map((x) => x.dishId), qty: n };
  const partial = words.length ? MENU.filter((d) => d.available && !d.alcohol && covers(d, words)).map((d) => d.id) : [];
  if (partial.length === 1) return { kind: "one", dishId: partial[0], qty: n };
  if (partial.length > 1) return { kind: "options", dishIds: partial.slice(0, 4), qty: n };
  return { kind: "missing", closestDish: closestDish(phrase), qty: n };
}

// Course and section words name a kind of dish, not this dish: "unicorn soup" has no close alternative
// just because the menu has soups.
const GENERIC = new Set(["soup", "salad", "starter", "snack", "main", "bread", "dessert", "drink", "course", "dish", "food", "plate"]);
const tokensOf = (text: string) => new Set(spell(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem));

/**
 * The closest real dishes to a phrase that names nothing on the menu, by token overlap with the catalogue:
 * a word in the name, an alias or the primary ingredient counts most, a word only in the description or
 * category less. Each said word counts once per dish, so "mango lassi" ties Sweet Lassi (lassi in the
 * name), Aam Panna (mango is its ingredient) and Mango Ice Cream (mango in the name); ties then prefer
 * the first pick's course and category, which keeps the two coolers ahead of the ice cream. A dish needs
 * a name/alias/ingredient hit to be offered at all, so a description-only mention never becomes a card.
 */
export function closestAlternatives(phrase: string, max = 2): string[] {
  const words = [...new Set(foodWords(spell(phrase)).map(stem))].filter((w) => !GENERIC.has(w));
  if (!words.length) return [];
  const scored = MENU.map((d, i) => {
    if (!d.available || d.alcohol) return null;
    const name = tokensOf([d.name, ...d.aliases].join(" "));
    const ingredient = tokensOf(d.ingredient);
    const weak = tokensOf(`${d.category} ${d.desc}`);
    let score = 0;
    for (const w of words) score += name.has(w) || ingredient.has(w) ? 2 : weak.has(w) ? 1 : 0;
    return score >= 2 ? { d, i, score } : null;
  }).filter((x): x is { d: Dish; i: number; score: number } => !!x);
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const first = scored[0];
  if (!first) return [];
  const rest = scored.slice(1).sort((a, b) =>
    b.score - a.score ||
    Number(b.d.category === first.d.category) - Number(a.d.category === first.d.category) ||
    Number(b.d.course === first.d.course) - Number(a.d.course === first.d.course) ||
    a.i - b.i);
  return [first, ...rest].slice(0, max).map((x) => x.d.id);
}

/** The host's not-on-menu line. The phrase is echoed only when it is plain food words; otherwise generic. */
export function notOnMenuLine(phrase: string, hasAlternatives: boolean): string {
  const clean = phrase.trim().replace(/\s+/g, " ");
  const said = /^[a-z][a-z -]{1,38}$/i.test(clean) ? clean[0].toUpperCase() + clean.slice(1) : "That";
  return hasAlternatives ? `${said} isn't on our menu. Closest we have:` : `${said} isn't on our menu.`;
}

/**
 * Why an alternative is close to what was asked, in host words from catalogue fields only: the shared
 * word (name, alias or ingredient), then the dish's own textures. A diet is mentioned only when an
 * audience at the table lives by that rule and the dish truly meets it (Jain only when jain = yes).
 */
export function alternativeWhy(phrase: string, d: Dish, diets: { jain: boolean; vegan: boolean }): string {
  const clean = phrase.trim().replace(/\s+/g, " ").toLowerCase();
  const asked = /^[a-z][a-z -]{1,38}$/.test(clean) ? clean : "that";
  const words = [...new Set(foodWords(spell(phrase)).map(stem))].filter((w) => !GENERIC.has(w));
  const name = tokensOf([d.name, ...d.aliases].join(" "));
  const ingredient = tokensOf(d.ingredient);
  const shared = words.filter((w) => name.has(w) || ingredient.has(w));
  const traits = d.textures.map((t) => t.toLowerCase()).filter((t) => t !== "chilled").slice(0, 2);
  const closeness = traits.length ? traits.join(" and ") : shared.length ? `the ${shared.join(" and ")} side of it` : d.category.toLowerCase();
  const diet = [
    diets.jain && jainOk(d) ? "Jain" : null,
    diets.vegan && d.vegan === "yes" ? "vegan" : null,
  ].filter(Boolean).join(" and ");
  return `Closest to a ${asked}: ${closeness}.${diet ? ` ${diet[0].toUpperCase() + diet.slice(1)} too.` : ""}`;
}

// ---------- price and quantity ----------

/** The catalogue price, in paise, or null for a dish we don't have. */
export const cataloguePaise = (dishId: string): Paise | null => (DISH_BY_ID[dishId] ? toPaise(DISH_BY_ID[dishId].price) : null);

/**
 * A line's price must be the catalogue's, and a budget restriction must still hold with the new amount.
 * `extra` is the amount the change would add to the meal.
 */
export function checkPrice(line: Pick<Line, "dishId" | "pricePaise">, facts: { constraints: Constraint[]; currentPaise: Paise }, extra: Paise): Verdict {
  const p = cataloguePaise(line.dishId);
  if (p === null) return { ok: false, problem: "unknown_dish" };
  if (line.pricePaise !== p) return { ok: false, problem: "price" };
  for (const c of facts.constraints) {
    if (c.type !== "budget" || c.strength !== "restriction" || c.subject !== "meal") continue;
    if (facts.currentPaise + extra > Number(c.value)) return { ok: false, problem: "budget" };
  }
  return { ok: true };
}

export type QtyCheck = { ok: true } | { ok: false; problem: "qty" } | { ok: false; problem: "confirm_qty"; ask: string; suggest: number };

/**
 * A count must be a whole number from 1 to 40, and make sense for the table: "40 naan" for four people asks
 * "Did you mean 4?" first. A plate shared by several counts against how many it serves; a single serving
 * against the people it is for.
 */
export function checkQty(dish: Dish, qty: number, people: number | null): QtyCheck {
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 40) return { ok: false, problem: "qty" };
  if (!people || people < 1) return qty > 12 ? { ok: false, problem: "confirm_qty", ask: `Did you mean ${people ?? 1}?`, suggest: Math.min(qty, 4) } : { ok: true };
  const shared = dish.sharing === "shared" && dish.servesMin > 1;
  const sensible = shared ? Math.ceil(people / dish.servesMin) * 3 : people * 3;
  if (qty > Math.max(sensible, 6)) {
    const suggest = shared ? Math.max(1, Math.ceil(people / dish.servesMax)) : people;
    return { ok: false, problem: "confirm_qty", ask: `Did you mean ${suggest}?`, suggest };
  }
  return { ok: true };
}

// ---------- allergies ----------

/**
 * The hold an allergy declaration would raise. The scope is the audience the allergy belongs to, or the
 * whole table when nobody said whose it is. Only the server-facing view releases a hold. A declaration on
 * its own is not a hold: the reducer materialises one only when a line in scope exists to hold (allergen
 * data is unverified, so any dish for that audience counts, not just a catalogue allergen match).
 */
export function allergyHoldFor(c: Constraint): Hold {
  return {
    id: `hold_${c.id}`,
    scope: typeof c.subject === "object" && "audienceId" in c.subject ? { audienceIds: [c.subject.audienceId] } : "table",
    reason: "allergy" as const,
    constraintId: c.id,
  };
}

export function allergyHold(constraints: Constraint[]): Hold[] {
  return constraints.filter((c) => c.type === "allergy").map(allergyHoldFor);
}

/** Whether an allergy restriction covers a line: the line feeds the audience the allergy belongs to. */
export function allergyCoversLine(c: Constraint, audiences: Audience[], line: Pick<Line, "audienceIds">): boolean {
  return c.type === "allergy" && c.strength === "restriction" && holdCovers(allergyHoldFor(c), audiences, line);
}

/** Whether an active hold covers a line: the hold is for the table, or for an audience the line feeds. */
export function holdCovers(h: Hold, audiences: Audience[], line: Pick<Line, "audienceIds">): boolean {
  if (h.releasedAt) return false;
  if (h.scope === "table") return true;
  const roots = audiences.filter((a) => a.relation.kind === "root").map((a) => a.id);
  const fed = fedBy(audiences, line.audienceIds.length ? line.audienceIds : roots);
  // Blocked when the line feeds the held audience, or is for a group inside it (the allergic guest may be there).
  return h.scope.audienceIds.some((id) => fed.includes(id) || line.audienceIds.some((la) => ancestorsOf(audiences, la).includes(id)));
}
