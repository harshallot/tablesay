// A typed request becomes a small change to what we already know about the table. No model here:
// language, people, goal, budget, heat, allergies and the dishes named are read separately, and any
// field the request doesn't mention keeps its value until the table starts over.
// Diet and spice tolerance are never guessed from the language someone writes in.
import type { Allergen, Dish } from "../../data/types";
import type { Lang } from "../i18n";
import { notEnglish } from "../language";

export type Goal = "discover" | "compare" | "tasting" | "direct" | "identify" | "allergy" | "plan" | "unknown";

export interface GuideState {
  lang: Lang;
  /** The last request was not in English. Nothing was read from it. */
  unsupported: boolean;
  people: number | null;
  goal: Goal;
  /** A cap on this choice, in rupees, for everything together. */
  budget: number | null;
  mild: boolean;
  allergens: Allergen[];
  /** What kind of food they asked about. */
  scope: "chaat" | "region" | null;
  /** Dishes the conversation is about, in the order they came up. */
  focus: string[];
  /** Dish and count, when they asked for something by name. */
  direct: { dishId: string; qty: number; prep?: "jain" | "vegan" }[];
  /** How many different dishes a tasting should hold. */
  kinds: number;
  /** Dishes already shown and passed over with "see another". */
  seen: string[];
  /** They said yes to looking beyond the kind they asked about. */
  widen: boolean;
  /** Increases with every request; replies to an older request are ignored. */
  seq: number;
}

export const EMPTY_GUIDE: GuideState = {
  lang: "en", unsupported: false, people: null, goal: "unknown", budget: null, mild: false, allergens: [], scope: null,
  focus: [], direct: [], kinds: 2, seen: [], widen: false, seq: 0,
};

export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const NUMBERS: Record<string, number> = {
  one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, both: 2,
};
const NUM = `(\\d{1,2}|${Object.keys(NUMBERS).filter((k) => k.length > 1 && k !== "an" && k !== "both").join("|")})`;
const num = (w: string | undefined) => (w === undefined ? NaN : /^\d+$/.test(w) ? Number(w) : NUMBERS[w] ?? NaN);

/** "en" for English, "other" for a request we can't read (another language or script). Only "other" changes anything. */
export function detectLang(text: string): "en" | "other" | null {
  return notEnglish(text) ? "other" : "en";
}

const ALLERGY_WORDS: [RegExp, Allergen][] = [
  [/peanut|groundnut/, "peanut"],
  [/tree ?nut|\bnuts?\b|almond|cashew/, "tree_nut"],
  [/lact|\bmilk|dairy/, "milk"],
  [/gluten|wheat/, "wheat"],
  [/shellfish|prawn|crustace/, "crustacean"],
  [/\beggs?\b/, "egg"],
  [/sesam/, "sesame"],
  [/\bfish\b/, "fish"],
  [/\bsoy/, "soy"],
  [/mustard/, "mustard"],
];

/** Words in dish names too general to point at one dish on their own. */
const STOP = new Set(["chicken", "paneer", "veg", "masala", "butter", "dal", "jeera", "plain", "mutton", "fish", "egg", "garlic", "tandoori", "malai", "mix", "kadhai", "special", "fresh", "sweet", "cold", "hot", "royal", "jain", "french", "mysore", "classic", "lemon", "green", "fried", "bombay", "mumbai", "goan", "punjabi"]);

export interface DishIndex {
  phrases: [string, string][];
  /** Words that end a dish name ("masala", "rice"). A name followed by one is part of a longer, different dish. */
  tails: Set<string>;
  /** Every leading run of words of a name or alias, so "paneer butter" is known to continue. */
  prefixes: Set<string>;
  /** Every word used in a dish name or alias. */
  vocab: Set<string>;
}

/** Words that never start or continue a dish name in a request, even when a dish name uses them. */
const NOT_DISH = new Set(["and", "or", "with", "the", "a", "an", "of", "for", "please", "veg", "vegetarian", "vegetarians", "jain", "vegan", "people", "us", "only", "eaters", "kids", "more", "plate", "plates", "portion", "portions", "each"]);

/** Names and aliases, longest first, plus first words that name exactly one dish. */
export function buildIndex(menu: Dish[]): DishIndex {
  const phrases: [string, string][] = [];
  const tails = new Set<string>();
  const prefixes = new Set<string>();
  const vocab = new Set<string>();
  for (const d of menu) for (const p of [d.name, ...d.aliases]) {
    const f = fold(p).replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
    phrases.push([f, d.id]);
    const ws = f.split(" ");
    for (let n = 1; n <= ws.length; n++) prefixes.add(ws.slice(0, n).join(" "));
    for (const w of ws) if (!NOT_DISH.has(w)) vocab.add(w);
    if (ws.length > 1 && !NOT_DISH.has(ws[ws.length - 1])) tails.add(ws[ws.length - 1]);
  }
  const heads = new Map<string, string[]>();
  for (const d of menu) {
    const w = fold(d.name).split(/\s+/)[0];
    if (w.length >= 3 && !STOP.has(w)) heads.set(w, [...(heads.get(w) ?? []), d.id]);
  }
  for (const [w, ids] of heads) if (ids.length === 1) phrases.push([w, ids[0]]);
  // A leading part of a longer name or alias ("bombay duck" from "bombay duck fry") names the dish when only one dish has it.
  const lead = new Map<string, Set<string>>();
  for (const d of menu) for (const p of [d.name, ...d.aliases]) {
    const ws = fold(p).split(/\s+/);
    for (let n = 2; n < ws.length; n++) {
      const k = ws.slice(0, n).join(" ");
      lead.set(k, (lead.get(k) ?? new Set()).add(d.id));
    }
  }
  const whole = new Set(phrases.map(([p]) => p));
  for (const [k, ids] of lead) if (ids.size === 1 && !whole.has(k)) phrases.push([k, [...ids][0]]);
  phrases.sort((a, b) => b[0].length - a[0].length);
  return { phrases, tails, prefixes, vocab };
}

export interface UnknownAsk { phrase: string; qty: number | null; at: number }

/** Words for one serving of a dish: "two plates of X" counts plates of X. Pieces are not plates, so they never count. */
const SERVING = /^(plates?|portions?|orders?|servings?|bowls?|glass(?:es)?|cups?|bottles?)$/;
const qtyBefore = (t: string, at: number) => {
  const before = t.slice(0, at).trim().split(" ");
  if (before[before.length - 1] === "of") before.pop();
  if (SERVING.test(before[before.length - 1] ?? "")) before.pop();
  const q = num(before[before.length - 1]);
  return Number.isFinite(q) ? q : null;
};

/**
 * Dishes named in the text, in order, with a count when a number comes right before the name.
 * Names are matched whole: "paneer tikka masala" is not "Paneer Tikka", because "masala" goes on to name another
 * dish. Such a name, and a counted run of menu words that names nothing ("2 paneer pizza masala"), comes back in
 * `unknown` with the words as said, so the screen can say it isn't on the menu instead of swapping in a dish.
 */
export function readDishes(text: string, index: DishIndex): { named: { dishId: string; qty: number | null; at: number }[]; unknown: UnknownAsk[] } {
  let t = ` ${fold(text).replace(/[^\p{L}\p{N}₹ ]+/gu, " ").replace(/\s+/g, " ")} `;
  const named: { dishId: string; qty: number | null; at: number }[] = [];
  const unknown: UnknownAsk[] = [];
  const blank = (from: number, len: number) => (t = t.slice(0, from) + " ".repeat(len) + t.slice(from + len));
  for (const [phrase, id] of index.phrases) {
    for (const plural of [false, true]) {
      let from = 0;
      for (;;) {
        const at = t.indexOf(` ${phrase}${plural ? "s" : ""} `, from);
        if (at < 0) break;
        const end = at + 1 + phrase.length + (plural ? 1 : 0);
        // Words straight after the name that would carry it on into another dish's name.
        const rest = t.slice(end).trimStart().split(" ");
        const tail: string[] = [];
        for (const w of rest) {
          if (!w || (!index.tails.has(w) && !index.tails.has(w.replace(/s$/, "")))) break;
          if (index.prefixes.has(`${phrase} ${[...tail, w].join(" ")}`)) break;
          tail.push(w);
        }
        if (tail.length) {
          const said = `${phrase} ${tail.join(" ")}`;
          let k = end;
          for (const w of tail) k = t.indexOf(w, k) + w.length;
          unknown.push({ phrase: said, qty: qtyBefore(t, at), at });
          blank(at + 1, k - at - 1);
          continue;
        }
        if (!named.some((o) => o.dishId === id)) named.push({ dishId: id, qty: qtyBefore(t, at), at });
        blank(at + 1, end - at - 1);
        from = at;
      }
    }
  }
  // A count followed by two or more menu words that named nothing: a dish we don't have.
  const words = t.split(" ");
  let pos = 0;
  for (let i = 0; i < words.length; i++) {
    const q = num(words[i]);
    if (Number.isFinite(q) && q > 0) {
      const run: string[] = [];
      const known = (w: string | undefined) => Boolean(w) && (index.vocab.has(w!) || index.vocab.has(w!.replace(/s$/, "")));
      for (let j = i + 1; known(words[j]); j++) run.push(words[j]);
      if (run.length >= 2) unknown.push({ phrase: run.join(" "), qty: q, at: pos + words[i].length + 1 });
    }
    pos += words[i].length + 1;
  }
  return { named: named.sort((a, b) => a.at - b.at), unknown: unknown.sort((a, b) => a.at - b.at) };
}

/** Dishes named in the text, in order, with a count when a number comes right before the name. */
export function namedDishes(text: string, index: DishIndex): { dishId: string; qty: number | null; at: number }[] {
  return readDishes(text, index).named;
}

function people(t: string): number | null {
  const pats = [
    new RegExp(`\\b${NUM}\\s+(?:people|persons|of us|adults|guests)\\b`), new RegExp(`\\bwe(?: are|'re)\\s+${NUM}\\b`),
    new RegExp(`\\btable for\\s+${NUM}\\b`), new RegExp(`\\bfor\\s+${NUM}(?:\\s+(?:people|of us))?\\s*$`),
  ];
  for (const re of pats) {
    const m = t.match(re);
    const n = num(m?.[1]);
    if (Number.isFinite(n) && n > 0 && n <= 40) return n;
  }
  return null;
}

function budget(t: string, ppl: number | null): number | null {
  const m = t.match(/(?:₹|\brs\.?\s*|\binr\s*)(\d[\d,]{1,6})/) ?? t.match(/(\d[\d,]{1,6})\s*(?:rupees|rs\b|₹)/) ?? t.match(/\b(?:under|below|max(?:imum)?|budget|up to)\s+(\d{2,6})\b/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const perHead = /per person|per head|each\b/.test(t);
  return perHead && ppl ? n * ppl : n;
}

const DISCOVER = /what('s| is) good|recommend|what should we (try|eat|order|have)|first time|what do (people|you) eat|what to (eat|try)|something (local|typical)|local food|surprise us/;
const COMPARE = /compar|difference|\bvs\b|versus|which (one|is)|or the\b/;
const TASTING = /kinds|types|varieties|tasting|sampler|try (two|both|a few|three)/;
const ORDER = /\b(add|order|please|we'?ll have|i'?ll have|we want|i want|get us)\b/;
const IDENTIFY = /what is|what's|is it|is that|eat fish|eat meat|i don'?t eat|\?/;
const PLAN = /\b(veg|vegetarians?|non.?veg|jain|vegans?|starters|mains|chicken|kids)\b/;
const WIDEN = /other snacks|more snacks|more mild|something else/;
const RESET = /start over|new table|forget that/;

/**
 * Reads one request against the current state. Returns the new state; nothing outside it changes.
 * `menu` is today's menu, so dish names resolve against what the restaurant actually lists.
 */
export function normalize(text: string, prev: GuideState, index: DishIndex): GuideState {
  const t = fold(text).replace(/\s+/g, " ").trim();
  let s: GuideState = { ...prev, seq: prev.seq + 1, direct: [], allergens: [...prev.allergens], focus: [...prev.focus], seen: [...prev.seen] };
  if (!t) return s;
  // Not English: keep what we knew, read nothing from it, and let the view offer typing in English or the menu. Guessing an order from half-understood words is worse than asking.
  if (detectLang(text) === "other") return { ...s, unsupported: true, lang: "en" };
  s.unsupported = false;
  s.lang = "en";
  if (RESET.test(t)) s = { ...EMPTY_GUIDE, seq: prev.seq + 1 };

  const n = people(t);
  if (n) s.people = n;
  const b = budget(t, s.people);
  if (b) s.budget = b;
  if (/\bmild\b|not spicy|less spicy|no spice|not too spicy/.test(t)) s.mild = true;
  else if (/spicy is (fine|ok)|we like (it )?spicy/.test(t)) s.mild = false;
  if (/\bchaat\b/.test(t)) s.scope = "chaat";
  else if (/bombay|mumbai|maharashtra/.test(t) && !s.scope) s.scope = "region";

  const allergyTalk = /allerg|intoleran/.test(t);
  if (allergyTalk) for (const [re, a] of ALLERGY_WORDS) if (re.test(t) && !s.allergens.includes(a)) s.allergens.push(a);

  const named = namedDishes(text, index);
  const withQty = named.filter((d) => d.qty !== null && d.qty > 0);
  if (named.length) s.focus = named.map((d) => d.dishId);
  if (WIDEN.test(t)) s.widen = true;

  let goal: Goal | null = null;
  const prepAsk = /\bjain\b/.test(t) ? "jain" : /\bvegans?\b/.test(t) ? "vegan" : null;
  const addAsk = /\b(add|another|one more)\b/.test(t);
  if (allergyTalk && s.allergens.length) goal = "allergy";
  else if (prepAsk && addAsk && named.length === 1) {
    goal = "direct";
    s.direct = [{ dishId: named[0].dishId, qty: Math.min(40, named[0].qty ?? 1), prep: prepAsk }];
  }
  else if (withQty.length && !COMPARE.test(t) && !TASTING.test(t) && (ORDER.test(t) || !IDENTIFY.test(t))) {
    goal = "direct";
    s.direct = withQty.map((d) => ({ dishId: d.dishId, qty: Math.min(40, d.qty!) }));
  } else if (COMPARE.test(t) && (named.length >= 2 || (named.length === 1 && prev.focus.length))) {
    goal = "compare";
    if (named.length === 1) s.focus = [...new Set([...prev.focus, named[0].dishId])].slice(-2);
  } else if (TASTING.test(t)) {
    goal = "tasting";
    const k = t.match(new RegExp(`${NUM}\\s+(?:kinds|types|varieties)`));
    const kk = num(k?.[1]) || (/\bboth\b/.test(t) ? 2 : NaN);
    if (Number.isFinite(kk) && kk >= 2 && kk <= 4) s.kinds = kk;
  } else if (DISCOVER.test(t)) goal = "discover";
  else if (named.length && IDENTIFY.test(t)) goal = "identify";
  else if (named.length === 1) goal = "identify";
  else if (PLAN.test(t) && !named.length) goal = "plan";

  if (goal) s.goal = goal;
  else if (prev.goal === "unknown" && (n || b)) s.goal = "discover";
  // A new kind of question starts from a clean list of dishes passed over.
  if (goal && goal !== prev.goal) s.seen = [];
  if (goal && goal !== "tasting" && goal !== "compare") s.widen = WIDEN.test(t);
  return s;
}
