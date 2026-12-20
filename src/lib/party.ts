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
  rest: number | null; // people described as eating chicken, when someone counted them
  others: Others | null; // what everyone who isn't veg eats; null until someone says
  eatsChicken: boolean; // the rest eat chicken, but nobody said yet whether they share veg plates
  mixedBoth: number; // with others "mixed": how many of them share veg plates too
  allVeg: boolean; // "sab veg hain": no meat for anyone, even before anyone is counted
  kids: number; // part of the count, never extra
  budget: number | null; // rupees
  budgetScope: "round" | "meal" | null;
  spice: "any" | "mild" | "hot";
  allergies: { allergen: Allergen; count: number }[];
  course: CourseAsk | null;
  hunger: "light" | "regular" | "hungry" | null;
  riceLater: boolean; // "rice baad mein": keep rice out of this round
  craving: "crispy" | "tandoor" | "mild" | "spicy" | null;
  piecesEach: number; // editable starter heuristic for comparable bites
  surprise: boolean;
  overlapAsk: boolean; // Jain/vegan and veg both given; need to know if they overlap
  note: string;
}

export const EMPTY_PARTY: Party = {
  total: null, veg: 0, jain: 0, vegan: 0, rest: null, others: null, eatsChicken: false, mixedBoth: 0, allVeg: false, kids: 0,
  budget: null, budgetScope: null, spice: "any", allergies: [], course: null, hunger: null, riceLater: false, craving: null,
  piecesEach: 3, surprise: false, overlapAsk: false, note: "",
};

export const headcount = (p: Party) => Math.max(p.total ?? 0, p.veg + (p.allVeg ? 0 : p.rest ?? 0));
/** People who aren't vegetarian. */
export const restCount = (p: Party) => (p.allVeg ? 0 : Math.max(0, headcount(p) - p.veg));
/**
 * Rules that hold for every plate this table adds, from what the table said about everyone: "both Jain" on a
 * table of two, or "sab veg". A table where only some are Jain or veg has no table-wide rule: those diners'
 * needs are shown, never imposed on the others. Unknown preferences are not prohibitions.
 */
export function tableRules(p: Party | null): { jain: boolean; veg: boolean } {
  const head = p && p.total ? headcount(p) : 0;
  return {
    jain: Boolean(p && p.jain > 0 && ((head > 0 && p.jain >= head) || (p.allVeg && p.jain >= p.veg))),
    veg: Boolean(p && (p.allVeg || (head > 0 && p.veg >= head))),
  };
}

/**
 * The diner says the table-wide rule doesn't cover everyone ("One of us isn't Jain", "Someone eats non-veg").
 * Only the count it names changes; everything else about the table stays.
 */
export function relaxRule(p: Party, rule: "jain" | "veg"): Party {
  if (rule === "jain") return { ...p, jain: Math.max(0, p.jain - 1) };
  const head = headcount(p);
  return { ...p, allVeg: false, veg: Math.max(0, Math.min(p.veg, head - 1)), others: p.others ?? "both", eatsChicken: true, total: p.total ?? head };
}

/** People at the table nobody has described yet: their choices are an optional refinement, never assumed. */
export const othersOpen = (p: Party) => restCount(p) > 0 && p.others === null && !p.eatsChicken;

/** Guests whose allergy we can't plan around automatically (all allergen data here is unverified). */
export const allergyGuests = (p: Party) => Math.min(headcount(p), p.allergies.reduce((s, a) => Math.max(s, a.count), 0));

/** Anything about the counts that the guest has to settle before quantities mean anything. */
export function countProblems(p: Party): string[] {
  const out: string[] = [];
  if (p.jain + p.vegan > p.veg) out.push(`${p.jain} Jain and ${p.vegan} vegan add up to more than ${p.veg} veg. Is someone both?`);
  if (p.total !== null && p.veg > p.total) out.push(`${p.veg} veg but only ${p.total} people in all.`);
  if (p.total !== null && p.rest !== null && p.veg + p.rest > p.total) out.push(`${p.veg} veg and ${p.rest} more add up to more than ${p.total}.`);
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
  // Diners nobody described yet share what the others can eat. That is a starting point, never a rule:
  // "Something for the others" adds their own dishes once someone says what they eat.
  const open = p.others === null && !p.eatsChicken ? rest : 0;
  const vegLabel = open && plainVeg ? `${plainVeg} veg, ${open} not said` : open ? n(open, "1 not said yet", "# not said yet") : n(plainVeg, "1 veg diner", "# veg diners");
  const list: Kind[] = [
    { key: "jain", label: n(p.jain, "1 Jain diner", "# Jain diners"), count: p.jain, ok: jainOk },
    { key: "vegan", label: n(p.vegan, "1 vegan diner", "# vegan diners"), count: p.vegan, ok: veganOk },
    { key: "veg", label: vegLabel, count: plainVeg + open, ok: (d) => d.veg === "yes" },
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

/**
 * Who a dish suits at this table, from the same rules as filters, plans and the deck. "Everyone" only
 * when every group here can eat it as prepared or with a listed change.
 */
export function suitsLabel(d: Dish, p: Party): string {
  const ks = kinds(p);
  if (!ks.length) return d.veg === "yes" ? "Veg" : d.veg === "no" ? "Non-veg" : "Ask your server";
  const fits = ks.filter((k) => k.ok(d));
  if (!fits.length) return "Nobody at this table";
  if (fits.length === ks.length) return "Everyone";
  if (fits.every((k) => k.key === "chicken" || k.key === "both")) return "The chicken eaters";
  const names: Record<Kind["key"], string> = { jain: "Jain", vegan: "Vegan", veg: "Veg", chicken: "Chicken", both: "Sharing" };
  return `${fits.map((k) => names[k.key]).join(", ")} only`;
}

export type Ask = "people" | "total" | "overlap" | "others" | "sharing";

/** Whether the table's needs are settled enough to work out plates, and the one question to ask if not. */
export function readyToPlan(p: Party): { ok: boolean; ask: Ask | null } {
  if (headcount(p) === 0) return { ok: false, ask: "people" };
  if (p.overlapAsk || countProblems(p).length) return { ok: false, ask: "overlap" };
  if (p.total === null && !p.allVeg) return { ok: false, ask: "total" };
  // "And the other four?" no longer blocks a plan: shared choices come first, and what the others eat is an
  // optional refinement. Only "they eat chicken" without saying whether they share veg still asks.
  if (restCount(p) > 0 && p.others === null && p.eatsChicken) return { ok: false, ask: "sharing" };
  return { ok: true, ask: null };
}

const ALLERGEN_WORDS: [RegExp, Allergen][] = [
  [/peanut|groundnut|moongfali/, "peanut"], [/cashew|almond|pista|tree ?nut|\bnuts?\b|kaju/, "tree_nut"], [/milk|dairy|lactose|doodh/, "milk"],
  [/\beggs?\b|anda/, "egg"], [/gluten|wheat|celiac|coeliac|maida/, "wheat"], [/\bsoy|soya/, "soy"], [/sesame|\btil\b/, "sesame"],
  [/prawn|shrimp|crab|lobster|shellfish|crustacean/, "crustacean"], [/\bfish\b|seafood/, "fish"], [/mustard|rai\b/, "mustard"],
];

/** Allergens named in a short phrase ("peanuts", "no dairy"). Unknown words return nothing. */
export function allergensIn(text: string): Allergen[] {
  const t = text.toLowerCase();
  return ALLERGEN_WORDS.filter(([re]) => re.test(t)).map(([, a]) => a);
}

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
  gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, athaarah: 18, atharah: 18,
  unnees: 19, bees: 20, dedh: 1.5, dhai: 2.5, dhaai: 2.5,
};
const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|an?|ek|do|teen|chaa?r|paa?nch|chhe|chhah|chah|cheh|che|saat|aath|nau|das|gyaa?rah|baa?rah|terah|chaudah|pandrah|solah|satrah|athaa?rah|unnees|bees)";
const MONEY_NUM = "(\\d+(?:\\.\\d+)?|ek|do|teen|chaa?r|paa?nch|chhe|saat|aath|nau|das|gyaa?rah|baa?rah|terah|chaudah|pandrah|solah|satrah|athaa?rah|unnees|bees|dedh|dhaa?i|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen)";
const EN: Record<string, number> = { fifteen: 15 };
const num = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : WORDS[s] ?? EN[s] ?? NaN);
/** The last match wins, so "six, sorry, seven people" means seven. */
const grab = (t: string, re: RegExp) => {
  const all = [...t.matchAll(new RegExp(re.source, "g"))];
  const m = all.at(-1);
  const g = m?.slice(1).find((x) => x !== undefined);
  return g ? num(g) : NaN;
};

function moneyIn(t: string): number | null {
  const sym = [...t.matchAll(/(?:₹|rs\.?|inr|rupees?)\s*([\d,]+(?:\.\d+)?\s*k?)\b|\b([\d,]{3,}|\d+(?:\.\d+)?\s*k)\s*(?:₹|rs\b|rupees?|bucks|mein\b|me\b|budget|ka budget|tak\b|ke andar|max\b)|\b(?:budget|under|within|upto|up to)\s*(?:of\s*|hai\s*)?([\d,]{3,}|\d+(?:\.\d+)?\s*k)\b/g)].at(-1);
  if (sym) {
    const raw = (sym[1] ?? sym[2] ?? sym[3]).replace(/[,\s]/g, "");
    const n = raw.endsWith("k") ? parseFloat(raw) * 1000 : parseFloat(raw);
    if (n >= 50) return Math.round(n);
  }
  const spoken = [...t.matchAll(new RegExp(`\\b${MONEY_NUM}\\s+(sau|hundred|hazaa?r|thousand)\\b`, "g"))].at(-1);
  if (spoken) {
    const n = num(spoken[1]) * (/sau|hundred/.test(spoken[2]) ? 100 : 1000);
    if (n >= 50) return Math.round(n);
  }
  return null;
}

const NEW_TABLE: (keyof Party)[] = ["total", "veg", "jain", "vegan", "rest", "others", "eatsChicken", "mixedBoth", "allVeg", "kids", "allergies", "overlapAsk"];

/**
 * Reads "Six of us, two veg. Starters first." or "Hum chhe hain, do veg" into taps. Best effort; every field stays
 * editable. A note that gives a new head count describes a new table, so earlier answers about who eats what are
 * dropped; a note without one only changes what it mentions.
 */
export function parseNote(text: string, base: Party = EMPTY_PARTY): Party {
  const t = " " + text.toLowerCase().replace(/[’']/g, "'").replace(/[.!?]+(?=\s|$)/g, " , ") + " ";
  const p: Party = { ...base, allergies: [...base.allergies], note: text.trim(), surprise: false, craving: null };

  const totalN = grab(t, new RegExp(`\\b${NUM}\\s*(?:,\\s*)?(?:of us|people|persons|pax|guests|log|jan|jane|friends|adults)\\b|\\bhum\\s+${NUM}\\s+(?:hain|he|log)|\\bwe(?:'re| are)\\s+${NUM}\\b|\\btable (?:for|of)\\s+${NUM}\\b`));
  if (!isNaN(totalN)) {
    for (const k of NEW_TABLE) (p as unknown as Record<string, unknown>)[k] = (EMPTY_PARTY as unknown as Record<string, unknown>)[k];
    p.total = totalN;
  }
  const ofThem = "(?:of (?:them|those|these)|un (?:dono |teeno |sab )?(?:mein|me) se|unmein se|unme se|in (?:dono |teeno )?(?:mein|me) se|dono (?:mein|me) se)";
  const veg = grab(t, new RegExp(`\\b${NUM}\\s+(?:pure\\s+)?(?:veg(?:etarians?|gies|s)?|vegetarian)\\b(?!an)`));
  const jain = grab(t, new RegExp(`\\b${NUM}\\s+(?:${ofThem}\\s+)?(?:is |are |hai |hain )?jains?\\b|\\b${ofThem}\\s+${NUM}\\s+jains?\\b`));
  const vegan = grab(t, new RegExp(`\\b${NUM}\\s+(?:${ofThem}\\s+)?(?:is |are |hai |hain )?vegans?\\b|\\b${ofThem}\\s+${NUM}\\s+vegans?\\b`));
  const kids = grab(t, new RegExp(`\\b${NUM}\\s+(?:kids?|child(?:ren)?|toddlers?|bach?che?|bacchas?)\\b`));
  const nonveg = grab(t, new RegExp(`\\b${NUM}\\s+(?:non[- ]?veg(?:etarians?)?|meat[- ]eaters?|chicken[- ]?(?:eaters?|khaate|khate|waale|wale|eat))\\b|\\bbaa?ki\\s+(?:ke\\s+)?${NUM}\\b|\\b(?:the )?other\\s+${NUM}\\b`));
  const included = new RegExp(ofThem).test(t) || /\b(in total|total|in all|including|altogether|mila ?ke)\b/.test(t);

  if (!isNaN(veg)) p.veg = veg;
  if (!isNaN(jain)) p.jain = jain;
  if (!isNaN(vegan)) p.vegan = vegan;
  if (!isNaN(kids)) p.kids = kids;
  if (!isNaN(nonveg)) p.rest = nonveg;
  // Jain and vegan diners are vegetarians. "Two Jain, four veg in total" means four, two of them Jain.
  if (!isNaN(veg) && (!isNaN(jain) || !isNaN(vegan)) && !included) p.overlapAsk = p.jain + p.vegan > 0 && p.jain + p.vegan <= p.veg;
  if (included) p.overlapAsk = false;
  if (isNaN(veg) && (!isNaN(jain) || !isNaN(vegan))) p.veg = Math.max(p.veg, p.jain + p.vegan);

  // "Two of us, both Jain": everyone at the table is Jain, so everyone is veg too. "Both" here is not "eats both".
  if (/\b(?:both|all|sab|sabhi|everyone(?: is)?|we'?re all|we are all|all of us)(?: are| hain| hai)? jains?\b/.test(t)) {
    const n = Math.max(p.total ?? 0, p.veg, p.jain, 1);
    p.jain = n;
    p.veg = n;
    p.allVeg = true;
    p.rest = null;
    p.others = null;
    p.eatsChicken = false;
    p.overlapAsk = false;
  }

  const noChicken = /\b(?:chicken|meat|non[- ]?veg) (?:nahi|nahin|mat|not)\b|\bno (?:chicken|meat|non[- ]?veg)\b/.test(t);
  if (/\b(all|sab|sabhi|pure|everyone(?: is)?|we're all|we are all) ?veg(?:etarian)?\b|\bno meat\b|\bvegetarian table\b/.test(t) || (noChicken && /\bveg\b/.test(t) && isNaN(nonveg))) {
    p.allVeg = true;
    p.rest = null;
    p.others = null;
    p.eatsChicken = false;
    p.veg = Math.max(p.veg, p.total ?? 0);
  }

  // What the rest eat, only when someone said it.
  if (!p.allVeg) {
    if (/\b(?:only|sirf|just) (?:chicken|non[- ]?veg)\b|\bchicken only\b|\bpaneer nahi\b|\bveg nahi khaate\b|\bsirf chicken\b/.test(t)) {
      p.others = "chicken";
      p.eatsChicken = true;
    } else if (/\bchicken (?:and|&|aur) veg|veg (?:and|&|aur) chicken|\bboth\b|\beat (?:everything|anything)\b|\bsab kuch kha|\bsab khate|\b(?:paneer|veg) bhi (?:chalega|chalta|khaa?yenge|kha lenge|kha lete|khaate|khate|ok)\b|\bhaan,? dono\b/.test(t)) {
      p.others = "both";
      p.eatsChicken = true;
    } else if (!noChicken && /\bchicken (?:khaa?te|khaa?ta|kha lete|eaters?)\b|\beats? chicken\b|\bnon[- ]?veg\b|\bbaa?ki chicken\b/.test(t)) {
      p.eatsChicken = true;
      if (p.others === null || !isNaN(totalN)) p.others = null;
    }
  }

  const budget = moneyIn(t);
  if (budget !== null) p.budget = budget;
  // Negated "whole dinner" ("pura dinner nahi") means this round only.
  if (/\b(?:whole|full|poora|pura|entire) (?:meal|dinner|khana|bill) (?:nahi|nahin|not)\b|\bnot (?:for )?the (?:whole|full) (?:meal|dinner)\b|\bthis round\b|\bstarters? (?:ke liye|only|tak)\b|\bfor (?:the )?starters\b/.test(t)) p.budgetScope = budget !== null || base.budget ? "round" : p.budgetScope;
  else if (/\b(?:whole|full|poora|pura|entire) (?:meal|dinner|khana|bill)\b|\bsab mila ?ke\b|\bfor (?:the )?(?:whole )?meal\b/.test(t)) p.budgetScope = "meal";

  if (/\bmains?\b|\bmain course\b|\bgravy\b|\bsabzi\b/.test(t) && !/\bstarters? (?:first|pehle|pahle)\b/.test(t)) p.course = "mains";
  else if (/\bstarters?\b|\bsnacks? first\b|\bappetizers?\b|\bchakhna\b/.test(t)) p.course = "starters";
  else if (/\b(full|whole|poora|pura) (meal|khana|dinner)\b(?! nahi)|\bdinner for\b/.test(t)) p.course = "meal";

  if (/\brice (?:baad (?:mein|me)|later|after)\b|\bno rice\b|\brice nahi\b/.test(t)) p.riceLater = true;
  const crave = t.match(/\b(?:kuch|something|anything) (crispy|crunchy|tandoori|grilled|smoky|mild|halka|spicy|teekha|tikha)\b/);
  if (crave) {
    const w = crave[1];
    p.craving = /crispy|crunchy/.test(w) ? "crispy" : /tandoori|grilled|smoky/.test(w) ? "tandoor" : /mild|halka/.test(w) ? "mild" : "spicy";
    p.surprise = true;
  }
  if (/\bkuch ?h?bhi\b|\byou decide\b|\b(?:tum|aap) (?:hi )?decide\b|\bsurprise (?:us|me)\b|\bsab chalega\b|\banything (?:is fine|works|goes)\b/.test(t)) p.surprise = true;
  if (/\b(?:zyada |too |very |bahut )?(?:spicy|teekha|tikha) (?:nahi|nahin|mat|not)\b|\bnot (?:too |very )?spicy\b|\bmild\b|\bless spicy\b|\bno spice\b|\bkam (?:teekha|tikha|mirchi|spicy)\b/.test(t)) p.spice = "mild";
  else if (/\bspicy\b|\bteekha\b|\btikha\b|\bextra hot\b/.test(t)) p.spice = "hot";
  if (/\blight\b|\bhalka\b|\bthoda\b/.test(t)) p.hunger = "light";
  else if (/\bvery hungry\b|\bhungry\b|\bbhook(?:h)? lagi\b|\bzyada bhook\b/.test(t)) p.hunger = "hungry";

  if (/allerg|can't have|cannot have|\bno\s|avoid|nahi kha/.test(t)) {
    for (const [re, a] of ALLERGEN_WORDS) {
      if (re.test(t) && !p.allergies.some((x) => x.allergen === a)) {
        const c = grab(t, new RegExp(`\\b${NUM}\\s+(?:of us|people|log)?\\s*(?:are |is )?allergic`));
        p.allergies.push({ allergen: a, count: isNaN(c) ? 1 : c });
      }
    }
  }
  if (p.allVeg && p.total !== null) p.veg = Math.max(p.veg, p.total);
  return p;
}

/** One-line summary for the editable card: "6 people · 2 veg · Starters". */
export function summary(p: Party): string {
  const n = headcount(p);
  const rest = restCount(p);
  const bits = [
    n ? `${n} ${n === 1 ? "person" : "people"}${p.total === null && !p.allVeg ? " so far" : ""}` : "",
    p.allVeg ? (p.jain && p.jain >= p.veg ? "All Jain" : "All veg") : p.veg ? `${p.veg} veg${p.jain || p.vegan ? ` (${[p.jain ? `${p.jain} Jain` : "", p.vegan ? `${p.vegan} vegan` : ""].filter(Boolean).join(", ")} included)` : ""}` : "",
    p.allVeg || !rest ? "" : p.others === "both" ? `${rest} chicken & veg` : p.others === "chicken" ? `${rest} chicken only` : p.others === "mixed" ? `${p.mixedBoth} both, ${rest - p.mixedBoth} chicken only` : p.eatsChicken ? `${rest} eat chicken` : "",
    p.kids ? `${p.kids} ${p.kids === 1 ? "kid" : "kids"} included` : "",
    p.course === "starters" ? "Starters" : p.course === "mains" ? "Mains" : p.course === "meal" ? "Full meal" : "",
    p.hunger === "light" ? "Light" : p.hunger === "hungry" ? "Hungry" : "",
    p.riceLater ? "Rice later" : "",
    p.budget ? `₹${p.budget.toLocaleString("en-IN")}${p.budgetScope === "round" ? " this round" : p.budgetScope === "meal" ? " whole meal" : ""}` : "",
    p.spice === "mild" ? "Not spicy" : p.spice === "hot" ? "Spicy" : "",
    p.craving ? `Kuch ${p.craving === "tandoor" ? "tandoori" : p.craving}` : p.surprise ? "Kuch bhi" : "",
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
    p.craving ? `they feel like something ${p.craving}` : "",
  ].filter(Boolean).join("; ") + (p.note ? `\nThey said: "${p.note.slice(0, 200)}"` : "");
}

// ---------- Breads: "Harshal ko ek garlic naan, Rahul ko do butter roti", "ek naan aur" ----------

export const BREAD_NAMES: [RegExp, string][] = [
  [/garlic naan/, "garlic-naan"], [/butter naan/, "butter-naan"], [/cheese naan/, "cheese-naan"], [/plain naan/, "plain-naan"],
  [/butter roti/, "butter-roti"], [/tandoori roti/, "tandoori-roti"], [/laccha|lachha|paratha/, "laccha-paratha"],
  [/chapati|chapatti|phulka/, "chapati"], [/neer dosa/, "neer-dosa"], [/(?<!vada |misal |bhaji )\b(?:pav|pao)\b(?!\s*bhaji)/, "extra-pav"],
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
