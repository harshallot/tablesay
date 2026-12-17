// What the table told us, from taps, typing or voice. Every rule here is checked in code, never by a model.
import { DISH_BY_ID, MENU, jainOk, veganOk, type Dish } from "../data/menu";
import type { Allergen } from "../data/types";

export type Others = "both" | "chicken" | "mixed";
export type CourseAsk = "starters" | "mains" | "meal";

export interface Party {
  total: number | null; // people at the table; null when only some were described
  veg: number; // vegetarians, Jain and vegan included
  jain: number; // part of veg, never extra
  vegan: number; // part of veg, never extra
  others: Others | null; // what everyone who isn't veg eats; null until someone says
  mixedBoth: number; // with others "mixed": how many of them share veg plates too
  kids: number; // part of the count, never extra
  budget: number | null; // rupees
  budgetScope: "round" | "meal" | null;
  spice: "any" | "mild" | "hot";
  allergies: { allergen: Allergen; count: number }[];
  course: CourseAsk | null;
  hunger: "light" | "regular" | "hungry" | null;
  piecesEach: number; // editable starter heuristic for comparable bites
  kuchBhi: boolean;
  overlapAsk: boolean; // Jain/vegan and veg both given; need to know if they overlap
  note: string;
}

export const EMPTY_PARTY: Party = {
  total: null, veg: 0, jain: 0, vegan: 0, others: null, mixedBoth: 0, kids: 0, budget: null, budgetScope: null,
  spice: "any", allergies: [], course: null, hunger: null, piecesEach: 3, kuchBhi: false, overlapAsk: false, note: "",
};

export const headcount = (p: Party) => Math.max(p.total ?? 0, p.veg);
/** People who aren't vegetarian. */
export const restCount = (p: Party) => Math.max(0, headcount(p) - p.veg);
/** Guests whose allergy we can't plan around automatically (all allergen data here is unverified). */
export const allergyGuests = (p: Party) => Math.min(headcount(p), p.allergies.reduce((s, a) => Math.max(s, a.count), 0));

/** Anything about the counts that the guest has to settle before quantities mean anything. */
export function countProblems(p: Party): string[] {
  const out: string[] = [];
  if (p.jain + p.vegan > p.veg) out.push(`${p.jain} Jain and ${p.vegan} vegan add up to more than ${p.veg} veg. Is someone both?`);
  if (p.total !== null && p.veg > p.total) out.push(`${p.veg} veg but only ${p.total} people in all.`);
  if (p.kids > headcount(p)) out.push(`${p.kids} kids but only ${headcount(p)} people.`);
  return out;
}

/** A group of eaters with the same rule, most restrictive first. Allocation and coverage run over these. */
export interface Kind {
  key: "jain" | "vegan" | "veg" | "chicken" | "both";
  label: string;
  count: number;
  ok: (d: Dish) => boolean;
}

const isChicken = (d: Dish) => d.veg === "no" && d.ingredient === "chicken";

export function kinds(p: Party): Kind[] {
  const plainVeg = Math.max(0, p.veg - p.jain - p.vegan);
  const rest = restCount(p);
  const both = p.others === "both" ? rest : p.others === "mixed" ? Math.min(rest, p.mixedBoth) : 0;
  const chicken = p.others === "chicken" ? rest : p.others === "mixed" ? rest - both : 0;
  const n = (c: number, one: string, many: string) => (c === 1 ? one : many.replace("#", String(c)));
  const list: Kind[] = [
    { key: "jain", label: n(p.jain, "1 Jain diner", "# Jain diners"), count: p.jain, ok: jainOk },
    { key: "vegan", label: n(p.vegan, "1 vegan diner", "# vegan diners"), count: p.vegan, ok: veganOk },
    { key: "veg", label: n(plainVeg, "1 veg diner", "# veg diners"), count: plainVeg, ok: (d) => d.veg === "yes" },
    { key: "chicken", label: n(chicken, "1 chicken only", "# chicken only"), count: chicken, ok: isChicken },
    { key: "both", label: n(both, "1 sharing both", "# sharing both"), count: both, ok: (d) => d.veg === "yes" || d.veg === "no" },
  ];
  return list.filter((k) => k.count > 0);
}

/**
 * The groups a plan covers automatically. Guests with a declared allergy are taken out (from the least
 * restrictive groups) because no allergen data here is verified: the kitchen has to confirm their food.
 */
export function planKinds(p: Party): Kind[] {
  let left = allergyGuests(p);
  const out = kinds(p).map((k) => ({ ...k }));
  for (let i = out.length - 1; i >= 0 && left > 0; i--) {
    const take = Math.min(out[i].count, left);
    out[i].count -= take;
    left -= take;
  }
  return out.filter((k) => k.count > 0);
}

/** Whether the table's needs are settled enough to work out plates. */
export function readyToPlan(p: Party): { ok: boolean; ask: "others" | "overlap" | "people" | null } {
  if (headcount(p) === 0) return { ok: false, ask: "people" };
  if (p.overlapAsk || countProblems(p).length) return { ok: false, ask: "overlap" };
  if (restCount(p) > 0 && p.others === null) return { ok: false, ask: "others" };
  return { ok: true, ask: null };
}

const ALLERGEN_WORDS: [RegExp, Allergen][] = [
  [/peanut|groundnut|moongfali/, "peanut"], [/cashew|almond|pista|tree ?nut|\bnuts?\b|kaju/, "tree_nut"], [/milk|dairy|lactose|doodh/, "milk"],
  [/\beggs?\b|anda/, "egg"], [/gluten|wheat|celiac|coeliac|maida/, "wheat"], [/\bsoy|soya/, "soy"], [/sesame|\btil\b/, "sesame"],
  [/prawn|shrimp|crab|lobster|shellfish|crustacean/, "crustacean"], [/\bfish\b|seafood/, "fish"], [/mustard|rai\b/, "mustard"],
];

/** Blocks known conflicts. Hints are unverified, so passing this is never proof that a dish is safe. */
export function conflicts(d: Dish, p: Party): string[] {
  const out: string[] = [];
  for (const { allergen } of p.allergies) {
    if (d.allergens.includes(allergen)) out.push(allergen);
    if (allergen === "wheat" && (d.allergens.includes("gluten") || d.allergens.includes("barley"))) out.push("gluten");
  }
  return out;
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, a: 1, an: 1,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, chah: 6, che: 6, cheh: 6, saat: 7, aath: 8, nau: 9, das: 10,
};
const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|an?|ek|do|teen|chaa?r|paa?nch|chhe|chhah|chah|cheh|che|saat|aath|nau|das)";
const num = (s: string) => (/^\d+$/.test(s) ? parseInt(s, 10) : WORDS[s] ?? NaN);
const grab = (t: string, re: RegExp) => {
  const m = t.match(re);
  return m ? num(m[1]) : NaN;
};

/** Reads "Six of us, two veg. Starters first." or "Hum chhe hain, do veg" into taps. Best effort; every field stays editable. */
export function parseNote(text: string, base: Party = EMPTY_PARTY): Party {
  const t = " " + text.toLowerCase().replace(/[’']/g, "'").replace(/[.!?]/g, " , ") + " ";
  const p: Party = { ...base, allergies: [...base.allergies], note: text.trim(), kuchBhi: false };

  const total = [
    grab(t, new RegExp(`\\b${NUM}\\s+(?:of us|people|persons|pax|guests|log|jan|jane|friends|adults)\\b`)),
    grab(t, new RegExp(`\\bhum\\s+${NUM}\\s+(?:hain|he|log)`)),
    grab(t, new RegExp(`\\bwe(?:'re| are)\\s+${NUM}\\b`)),
    grab(t, new RegExp(`\\btable (?:for|of)\\s+${NUM}\\b`)),
  ].find((x) => !isNaN(x));
  const veg = grab(t, new RegExp(`\\b${NUM}\\s+(?:pure\\s+)?(?:veg(?:etarians?|gies|s)?|vegetarian)\\b(?!an)`));
  const jain = grab(t, new RegExp(`\\b${NUM}\\s+jains?\\b`));
  const vegan = grab(t, new RegExp(`\\b${NUM}\\s+vegans?\\b`));
  const kids = grab(t, new RegExp(`\\b${NUM}\\s+(?:kids?|child(?:ren)?|toddlers?|bach?che?|bacchas?)\\b`));
  const nonveg = grab(t, new RegExp(`\\b${NUM}\\s+(?:non[- ]?veg(?:etarians?)?|meat[- ]eaters?|chicken[- ]eaters?)\\b`));
  const inTotal = /\b(in total|total|in all|including|altogether|mila ?ke)\b/.test(t);

  if (total !== undefined) p.total = total;
  if (!isNaN(veg)) p.veg = veg;
  if (!isNaN(jain)) p.jain = jain;
  if (!isNaN(vegan)) p.vegan = vegan;
  if (!isNaN(kids)) p.kids = kids;
  // Jain and vegan diners are vegetarians. "Two Jain, four veg in total" means four, two of them Jain.
  if (!isNaN(veg) && (!isNaN(jain) || !isNaN(vegan)) && !inTotal) p.overlapAsk = p.jain + p.vegan > 0 && p.jain + p.vegan <= p.veg;
  if (isNaN(veg) && (!isNaN(jain) || !isNaN(vegan))) p.veg = Math.max(p.veg, p.jain + p.vegan);
  if (!isNaN(nonveg) && p.total === null) p.total = p.veg + nonveg;
  if (/\b(all|sab|sabhi|pure|everyone(?: is)?) ?veg\b|\bno meat\b|\bvegetarian table\b/.test(t)) {
    p.veg = Math.max(p.veg, headcount(p));
  }
  if (p.total === null && p.veg === 0 && !isNaN(kids)) p.total = null;

  // What the rest eat, only when someone said it.
  if (/\b(?:only|sirf|just) chicken\b|\bchicken only\b|\bonly non[- ]?veg\b/.test(t)) p.others = "chicken";
  else if (/\b(?:chicken (?:and|&|aur) veg|veg (?:and|&|aur) chicken|both|eat everything|eat anything|sab kuch|sab khate)\b/.test(t)) p.others = "both";

  const budget = t.match(/(?:₹|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d+)?\s*k?)|([\d,]{3,}|\d+(?:\.\d+)?\s*k)\s*(?:₹|rs\b|rupees?|bucks|mein|me\b|budget|ka budget|tak)/);
  if (budget) {
    const raw = (budget[1] ?? budget[2]).replace(/[,\s]/g, "");
    const n = raw.endsWith("k") ? parseFloat(raw) * 1000 : parseFloat(raw);
    if (n >= 50) p.budget = Math.round(n);
  }
  if (/\b(whole|full|poora|pura|entire) (meal|dinner|khana|bill)\b|\bsab mila ?ke\b/.test(t)) p.budgetScope = "meal";
  else if (/\b(this round|starters? (?:ke liye|only)|for (?:the )?starters)\b/.test(t)) p.budgetScope = "round";

  if (/\bstarters?\b|\bsnacks? first\b|\bappetizers?\b|\bchakhna\b/.test(t)) p.course = "starters";
  else if (/\bmains?\b|\bmain course\b|\bgravy\b|\bsabzi\b/.test(t)) p.course = "mains";
  else if (/\b(full|whole|poora|pura) (meal|khana|dinner)\b|\bdinner for\b/.test(t)) p.course = "meal";

  if (/\bkuch ?h?bhi\b|\banything\b|\byou decide\b|\b(?:tum|aap) (?:hi )?decide\b|\bsurprise\b|\bchalega\b/.test(t)) p.kuchBhi = true;
  if (/\bmild\b|\bless spicy\b|\bnot spicy\b|\bno spice\b|\bkam (?:teekha|tikha|mirchi)\b/.test(t)) p.spice = "mild";
  else if (/\bspicy\b|\bteekha\b|\btikha\b|\bextra hot\b/.test(t)) p.spice = "hot";
  if (/\blight\b|\bhalka\b|\bthoda\b/.test(t)) p.hunger = "light";
  else if (/\bvery hungry\b|\bhungry\b|\bbhook(?:h)? lagi\b|\bzyada\b/.test(t)) p.hunger = "hungry";

  if (/allerg|can't have|cannot have|no\s|avoid|nahi kha/.test(t)) {
    for (const [re, a] of ALLERGEN_WORDS) {
      if (re.test(t) && !p.allergies.some((x) => x.allergen === a)) {
        const c = grab(t, new RegExp(`\\b${NUM}\\s+(?:of us|people|log)?\\s*(?:are |is )?allergic`));
        p.allergies.push({ allergen: a, count: isNaN(c) ? 1 : c });
      }
    }
  }
  return p;
}

/** One-line summary for the editable card: "6 people · 2 veg confirmed · Starters first". */
export function summary(p: Party): string {
  const n = headcount(p);
  const bits = [
    n ? `${n} ${n === 1 ? "person" : "people"}` : "",
    p.veg ? `${p.veg} veg${p.jain ? ` (${p.jain} Jain included)` : ""}${p.vegan ? `${p.jain ? "," : ""} ${p.vegan} vegan` : ""}` : "",
    p.others === "both" ? `${restCount(p)} chicken & veg` : p.others === "chicken" ? `${restCount(p)} chicken only` : p.others === "mixed" ? `${p.mixedBoth} both, ${restCount(p) - p.mixedBoth} chicken only` : "",
    p.kids ? `${p.kids} ${p.kids === 1 ? "kid" : "kids"} included` : "",
    p.course === "starters" ? "Starters first" : p.course === "mains" ? "Mains" : p.course === "meal" ? "Full meal" : "",
    p.budget ? `₹${p.budget.toLocaleString("en-IN")}${p.budgetScope === "round" ? " this round" : p.budgetScope === "meal" ? " whole meal" : ""}` : "",
    p.spice === "mild" ? "Mild" : p.spice === "hot" ? "Spicy" : "",
    p.allergies.length ? `Avoiding ${p.allergies.map((a) => a.allergen.replace("_", " ")).join(", ")}` : "",
  ];
  return bits.filter(Boolean).join(" · ");
}

/** For the model: who is eating, without names. */
export function describeParty(p: Party): string {
  const ks = kinds(p).map((k) => `${k.count} ${k.key === "both" ? "eat chicken and veg" : k.key === "chicken" ? "eat chicken only" : k.key}`);
  return [
    `${headcount(p)} people`,
    ...ks,
    p.kids ? `${p.kids} of them are kids (no kid-specific claims)` : "",
    p.spice !== "any" ? `spice: ${p.spice}` : "",
    p.allergies.length ? `one or more guests avoid ${p.allergies.map((a) => a.allergen).join(", ")}; conflicting dishes are already removed` : "",
    p.hunger ? `hunger: ${p.hunger}` : "",
  ].filter(Boolean).join("; ") + (p.note ? `\nThey said: "${p.note.slice(0, 200)}"` : "");
}

// ---------- Breads: "Harshal ko ek garlic naan, Rahul ko do butter roti", "ek naan aur" ----------

const BREAD_NAMES: [RegExp, string][] = [
  [/garlic naan/, "garlic-naan"], [/butter naan/, "butter-naan"], [/cheese naan/, "cheese-naan"], [/plain naan/, "plain-naan"],
  [/butter roti/, "butter-roti"], [/tandoori roti/, "tandoori-roti"], [/laccha|lachha|paratha/, "laccha-paratha"],
  [/chapati|chapatti|phulka/, "chapati"], [/neer dosa/, "neer-dosa"], [/\bpav\b|\bpao\b/, "extra-pav"],
];

export interface BreadAsk { who: string | null; dishId: string; qty: number }

/** Additive bread asks. A bare "naan" or "roti" repeats the last naan or roti asked for, else the plain one. */
export function parseBreads(text: string, recent: string[] = []): BreadAsk[] {
  const out: BreadAsk[] = [];
  const clauses = text.toLowerCase().replace(/[’']/g, "'").split(/[,;.]|\baur\b(?=\s+\w+\s+ko\b)|\band\b(?=\s+\w+\s+(?:gets|wants|ko)\b)/);
  for (const c of clauses) {
    let dishId = BREAD_NAMES.find(([re]) => re.test(c))?.[1];
    if (!dishId && /\bnaan\b/.test(c)) dishId = [...recent].reverse().find((id) => id.endsWith("naan")) ?? "plain-naan";
    if (!dishId && /\broti\b/.test(c)) dishId = [...recent].reverse().find((id) => id.endsWith("roti")) ?? "tandoori-roti";
    if (!dishId || !DISH_BY_ID[dishId]) continue;
    const q = grab(" " + c + " ", new RegExp(`\\b${NUM}\\s+(?:more\\s+)?(?:\\w+\\s+)?(?:naan|roti|paratha|chapati|pav|dosa|bread)`));
    const who = c.match(/\b([a-z][a-z]+)\s+ko\b/)?.[1] ?? c.match(/\bfor\s+([a-z][a-z]+)\b/)?.[1] ?? null;
    const name = who && !["sab", "sabko", "us", "me", "mujhe", "the", "table", "everyone"].includes(who) ? who[0].toUpperCase() + who.slice(1) : null;
    out.push({ who: name, dishId, qty: isNaN(q) ? 1 : q });
  }
  return out;
}

export const looksLikeBreadAsk = (text: string) => /\b(naan|roti|paratha|chapati|pav|neer dosa)\b/i.test(text) && !/\bof us\b|\bpeople\b|\bveg\b/i.test(text);

export { MENU };
