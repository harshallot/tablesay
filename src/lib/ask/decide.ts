// What a diner's first words are for, and the smallest useful screen for it. Worked out here, on the phone,
// from today's menu and the table: a question gets an answer, a craving gets a short list, two named dishes
// get a comparison, a service request goes to the server unpriced, an unknown dish keeps the guest's words.
// Dishes asked for by name with a count, and a group asking for a plan, go to the order planner instead.
// No model here, and no exact-sentence matching: each field is read on its own, the same for typing,
// voice and the home examples. Prices, counts, eligibility and budgets are all computed here.
import { DISH_BY_ID, MENU, jainOk } from "../../data/menu";
import type { Allergen, Dish } from "../../data/types";
import { closestDish, readOrderItems } from "../orderText";
import { allergensIn, headcount, parseNote, tableRules, type Party } from "../party";
import { buildIndex, fold } from "../guide/state";
import { foodCap, sweetsDecision, type SweetOption } from "../sweets";
import { proteinCoverage } from "../protein";

export type AskKind = "answer" | "shortlist" | "compare" | "goal" | "service" | "allergy" | "budget" | "surprise" | "recover";
export type Route = "ask" | "planner";

export interface Read {
  said: string;
  /** People this request is about ("hum chaar", "four of us"). Never taken from a dish count. */
  people: number | null;
  /** Dishes named, with a count only when one was said for that dish. */
  dishes: { dishId: string; qty: number | null }[];
  /** Words that looked like a dish but aren't on the menu. */
  unknown: string[];
  /** A question about a fact: how many pieces, what it costs, how much it serves. */
  fact: "pieces" | "price" | "serves" | null;
  /** Two or more options weighed against each other ("ya", "or", "which"). */
  choosing: boolean;
  /** Words naming dishes by a word in their name rather than whole ("tikka", "paneer"). */
  subject: string[];
  craving: string[];
  course: "starter" | "main" | "dessert" | "drink" | "bread" | null;
  mild: boolean;
  spicy: boolean;
  veg: boolean;
  jain: boolean;
  budget: number | null;
  /** A limit said in this request itself, not one carried over from the table. */
  ownBudget: number | null;
  perPerson: boolean;
  /** "Ek-ek piece", "one each": pieces each person wants. */
  each: number | null;
  protein: { grams: number | null } | null;
  service: "water" | "waiter" | "bill" | "cutlery" | "other" | null;
  allergens: Allergen[];
  allergyAsk: boolean;
  surprise: boolean;
  more: boolean;
  /** Order words ("dena", "please", "add", a count): they want these dishes, not ideas. */
  ordering: boolean;
  /** Who is eating, with diet groups ("two Jain", "three veg"): a table describing itself. */
  group: Party;
}

const NUMS: Record<string, number> = { one: 1, ek: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5, six: 6, chhe: 6, cheh: 6, seven: 7, saat: 7, eight: 8, aath: 8, nine: 9, ten: 10, das: 10, twelve: 12 };
const NUM = `(\\d{1,2}|${Object.keys(NUMS).join("|")})`;
/** "for four", "4 of us", "chaar log": a head count said without the word "people". Never a price, plate or piece count. */
function headcountIn(t: string): number | null {
  const m = t.match(new RegExp(`\\b(?:for|hum)\\s+(?:all\\s+)?${NUM}\\b(?!\\s*(?:₹|rs\\b|rupees?|k\\b|pieces?|pcs|plates?|bowls?|glass(?:es)?|minutes?|mins?))|\\b${NUM}\\s+(?:of us|log|jan[ae]?|logon)\\b`));
  const w = m?.[1] ?? m?.[2];
  if (!w) return null;
  const n = /^\d+$/.test(w) ? Number(w) : NUMS[w];
  return n && n >= 1 && n <= 20 ? n : null;
}

const QWORDS = new Set(["kitne", "kitna", "kitni", "how", "many", "much", "pieces", "piece", "pcs", "mein", "me", "in", "a", "an", "the", "is", "are", "there", "hai", "hain", "kya", "what", "does", "do", "plate", "per", "one", "ek", "ka", "ki", "ke", "price", "cost", "costs", "rate", "daam", "serves", "serve", "log", "people", "for", "kitno", "ko", "aata", "aati", "milta", "milte", "milega", "of", "come", "comes", "with", "you", "your", "have", "got", "any", "kuch", "koi", "something", "anything", "please", "show", "me", "dikhao", "batao", "tell", "about", "bhi", "and", "aur", "or", "ya", "we", "us", "i", "hum", "humko", "mujhe", "chahiye", "want", "like", "would", "can", "get", "veg", "jain", "spicy", "mild", "nahi", "nahin", "zyada", "thoda", "not", "too", "very", "chaar", "char", "teen", "do", "two", "three", "four", "five", "six", "hum", "first", "pehle", "abhi", "now", "today", "aaj"]);

/** Words that appear in dish names: only these can name dishes by a shared word ("tikka", "paneer"). */
const VOCAB = buildIndex(MENU).vocab;

const CRAVINGS: [RegExp, string][] = [
  [/\b(crispy|crunchy|kurkura|crisp)\b/, "crispy"],
  [/\b(tandoori|tandoor|smoky|grilled|charred)\b/, "smoky"],
  [/\b(halka|light|lite|not heavy|kam heavy)\b/, "light"],
  [/\b(creamy|rich|malai)\b/, "creamy"],
  [/\b(tangy|khatta|chatpata)\b/, "tangy"],
  [/\b(cold|thanda|chilled|cool|cooling)\b/, "cold"],
  [/\b(sweet|meetha|mitha|dessert)\b/, "sweet"],
  [/\b(street food|chaat|chatpati)\b/, "street"],
];
const SERVICE: [RegExp, Read["service"]][] = [
  [/\b(paani|pani|water)\b/, "water"],
  [/\b(waiter|server|captain|bhaiya|call (?:someone|the)|someone)\b/, "waiter"],
  [/\b(bill|check please|cheque)\b/, "bill"],
  [/\b(spoons?|forks?|plates?|napkins?|tissues?|glass(?:es)?|cutlery|katori|chamach)\b/, "cutlery"],
];
const COURSE: [RegExp, Read["course"]][] = [
  [/\b(starters?|snacks?|appetizers?|chakhna)\b/, "starter"],
  [/\b(mains?|main course|curr(?:y|ies)|gravy|sabzi)\b/, "main"],
  [/\b(desserts?|sweets?|meetha|mithai)\b/, "dessert"],
  [/\b(drinks?|beverages?|juice|cooler|lassi|chaas|soda)\b/, "drink"],
  [/\b(breads?|roti|naan|paratha)\b/, "bread"],
];

/** Reads one request into separate facts. Nothing here depends on the exact sentence. */
export function readAsk(text: string, base: Party | null = null): Read {
  const t = fold(text).replace(/[’']/g, "'");
  const words = t.replace(/[^\p{L}\p{N}₹ ]+/gu, " ").split(/\s+/).filter(Boolean);
  const items = readOrderItems(text);
  const group = parseNote(text, base ?? undefined);
  const named = items.filter((i) => i.dishId && !i.missing).map((i) => ({ dishId: i.dishId!, qty: i.explicitQty ? i.qty : null }));
  const unknown = items.filter((i) => i.missing || (!i.dishId && !i.options.length)).map((i) => i.phrase);
  const fact = /\b(kitne|how many)\b.*\b(pieces?|pcs|piece)\b|\bpieces?\b.*\b(kitne|how many)\b/.test(t) ? "pieces"
    : /\b(kitne ka|kitne ki|kitna hai|how much|price|cost|rate|daam)\b/.test(t) && !/\bmein ho jayega\b/.test(t) ? "price"
    : /\b(kitne log|how many people|serves?|enough for)\b/.test(t) ? "serves"
    : null;
  const choosing = /\b(ya|or|vs|versus|which|kaunsa|kaun sa|better|compare)\b/.test(t) && (named.length >= 2 || /\b(which|kaunsa)\b/.test(t));
  const subject = words.filter((w) => w.length > 2 && !QWORDS.has(w) && (VOCAB.has(w) || VOCAB.has(w.replace(/s$/, ""))) && !CRAVINGS.some(([re]) => re.test(w)));
  const gramsM = t.match(/(\d{1,3})\s*(?:g|gm|gms|grams?)\b/);
  const protein = /\bprotein\b/.test(t) ? { grams: gramsM ? Number(gramsM[1]) : null } : null;
  // A dish counts as named for a service question only when its whole name was said ("extra plates" isn't Extra Pav).
  const wholeName = named.filter((n) => [DISH_BY_ID[n.dishId].name, ...DISH_BY_ID[n.dishId].aliases].some((x) => t.includes(fold(x))));
  const service = wholeName.length ? null : SERVICE.find(([re]) => re.test(t))?.[1] ?? (/\b(milega|mil sakta|can we get|could we get|can i get)\b/.test(t) && !named.length ? "other" : null);
  const allergens = allergensIn(t);
  const allergyAsk = /\b(allerg\w*|intoleran\w*|safe)\b/.test(t) && allergens.length > 0;
  const money = group.budget;
  return {
    said: text.trim(),
    people: group.total ?? headcountIn(t),
    dishes: service ? [] : named,
    unknown,
    fact,
    choosing,
    subject,
    craving: CRAVINGS.filter(([re]) => re.test(t)).map(([, c]) => c),
    course: COURSE.find(([re]) => re.test(t))?.[1] ?? null,
    mild: /\b(mild|not (too )?spicy|less spicy|kam (spicy|teekha|mirchi)|zyada spicy nahi|spicy nahi|teekha nahi|no spice)\b/.test(t),
    spicy: /\b(spicy|teekha|tikha|hot)\b/.test(t) && !/\b(not (too )?spicy|zyada spicy nahi|spicy nahi|less spicy)\b/.test(t),
    veg: /\b(veg|vegetarian|shakahari)\b/.test(t) && !/\bnon[- ]?veg\b/.test(t),
    jain: /\bjain\b/.test(t),
    budget: protein && gramsM && money === Number(gramsM[1]) ? null : money,
    ownBudget: protein ? null : parseNote(text).budget,
    perPerson: /\b(each|per (person|head)|har ek|ek ek)\b/.test(t) && money !== null,
    each: /\b(ek[- ]ek|one each|a piece each|one piece each|ek piece)\b/.test(t) ? 1 : /\b(do[- ]do|two each)\b/.test(t) ? 2 : null,
    protein,
    service,
    allergens,
    allergyAsk,
    surprise: group.surprise && !group.craving,
    more: /\b(one more|ek aur|aur ek|another|one extra|extra one)\b/.test(t),
    ordering: items.some((i) => i.explicitQty) || /\b(add|order|dena|dedo|de do|lao|la do|chahiye|we'?ll have|i'?ll have|get us|give us|please)\b/.test(t),
    group,
  };
}

/** Where a request goes: dishes named to order and a group asking for a plan go to the planner; the rest is answered here. */
export function routeFor(r: Read): Route {
  if (r.service || r.allergyAsk || r.protein || r.fact) return "ask";
  if (r.dishes.length && r.ordering && !r.choosing) return "planner";
  const describesGroup = r.group.veg + r.group.jain + r.group.vegan > 0 && (r.people ?? 0) > 0;
  if (describesGroup) return "planner";
  return "ask";
}

// ---------- the decision ----------

export interface ShortItem { dishId: string; reason: string; each: number | null; left: number | null }
export interface Decision {
  kind: AskKind;
  said: string;
  people: number | null;
  /** Every dish id this decision may show. A generated layout using any other id is refused. */
  allowed: string[];
  headline: string;
  answer?: { fact: "pieces" | "price" | "serves"; rows: { dishId: string; value: string }[]; same: string | null };
  shortlist?: { items: ShortItem[]; filters: string[]; more: number };
  compare?: { dishIds: string[]; count: number; each: number; cap: number | null; capFor: "these" | "round" | "meal"; options: SweetOption[] | null };
  goal?: { grams: number | null; coverage: "none" | "partial" | "all" };
  service?: { kind: NonNullable<Read["service"]>; question: string; priced: string | null };
  allergy?: { allergens: Allergen[]; listed: string[]; question: string };
  budget?: { cap: number; spent: number; left: number; scope: "table" | "each"; ids: string[] };
  surprise?: { choices: ("crispy" | "meal" | "drink")[] };
  recover?: { words: string; closest: string[] };
  /** Refinements that change the result in one tap. Never more than three. */
  refine: ("mild" | "veg" | "under-300" | "smaller" | "more")[];
}

const mildOk = (d: Dish) => d.spice === "none" || d.spice === "mild" || d.spice === "n/a";
const textureOf = (d: Dish) => d.textures.map(fold);
const HAS: Record<string, (d: Dish) => boolean> = {
  crispy: (d) => textureOf(d).some((x) => /crisp|crunch|fried/.test(x)),
  smoky: (d) => textureOf(d).some((x) => /smok|grill|char|tandoor/.test(x)),
  light: (d) => mildOk(d) && !textureOf(d).some((x) => /rich|butter|creamy|fried/.test(x)),
  creamy: (d) => textureOf(d).some((x) => /cream|rich|butter/.test(x)),
  tangy: (d) => textureOf(d).some((x) => /tang|sour|chatpat/.test(x)),
  cold: (d) => d.course === "drink" || textureOf(d).some((x) => /cool|chill|cold/.test(x)),
  sweet: (d) => d.course === "dessert" || textureOf(d).some((x) => /sweet/.test(x)),
  street: (d) => textureOf(d).some((x) => /street/.test(x)) || d.cuisine === "mumbai",
};
const COURSE_OK: Record<NonNullable<Read["course"]>, (d: Dish) => boolean> = {
  starter: (d) => d.course === "starter" || d.course === "snack",
  main: (d) => d.course === "main",
  dessert: (d) => d.course === "dessert",
  drink: (d) => d.course === "drink",
  bread: (d) => d.course === "bread",
};

/** The dishes whose names share a word the guest used ("tikka" → every tikka), whole words only. */
function bySubject(words: string[], pool: Dish[]): Dish[] {
  if (!words.length) return [];
  return pool.filter((d) => {
    const name = fold([d.name, ...d.aliases].join(" ")).split(/[^\p{L}\p{N}]+/u);
    return words.every((w) => name.includes(w) || name.includes(w.replace(/s$/, "")));
  });
}

function shareFor(d: Dish, people: number | null) {
  if (!people || !d.pieces) return { each: null, left: null };
  const each = Math.floor(d.pieces / people);
  return { each, left: d.pieces - each * people };
}

function reasonFor(d: Dish, r: Read): string {
  const bits: string[] = [];
  for (const c of r.craving) if (HAS[c]?.(d)) bits.push(c === "smoky" ? "From the tandoor" : c[0].toUpperCase() + c.slice(1));
  if ((r.mild || r.craving.includes("light")) && mildOk(d)) bits.push("Mild");
  if (d.pieces && d.pieces > 1) bits.push(`${d.pieces} pieces`);
  else if (d.portion) bits.push(d.portion);
  return [...new Set(bits)].join(" · ");
}

/** The usual eligibility for a list: on today's menu, no bar drinks, and the table's own rules. */
function eligiblePool(r: Read, party: Party): Dish[] {
  const rules = tableRules(party);
  return MENU.filter((d) => d.available && !d.alcohol && (!rules.jain || jainOk(d)) && (!rules.veg || d.veg === "yes") && (!r.veg || d.veg === "yes") && (!r.jain || jainOk(d)));
}

function rankFor(d: Dish, r: Read): number {
  let s = 0;
  for (const c of r.craving) if (HAS[c]?.(d)) s += 3;
  if ((r.mild || r.craving.includes("light")) && mildOk(d)) s += 2;
  if (d.course === "starter") s += 1;
  if (d.sharing === "shared") s += 0.5;
  if (d.pieces === 1) s -= 1;
  if (d.pieces && d.pieces > 1) s += 0.5;
  if (r.people && d.pieces) s += d.pieces % r.people === 0 ? 2 : d.pieces >= r.people ? 1 : -1;
  if (d.hasPhoto) s += 0.5;
  return s - d.price / 1000;
}

export interface DecideContext { party: Party; subtotal: number; lastDishIds?: string[]; seen?: string[]; /** Countable starter pieces already in this meal, for "one more starter?". */ startersNow?: number }

/** The one decision for a request routed here. Deterministic: same words and table, same result. */
export function decide(r: Read, ctx: DecideContext): Decision {
  const base: Omit<Decision, "kind" | "headline"> = { said: r.said, people: r.people ?? (headcount(ctx.party) || null), allowed: [], refine: [] };
  const party = ctx.party;

  if (r.service) {
    const water = r.service === "water" ? MENU.find((d) => d.id === "bottled-water" && d.available) ?? null : null;
    const question = r.service === "water" ? "Table water, please." : r.service === "bill" ? "The bill, please." : r.service === "cutlery" ? `Could we have ${r.said.replace(/[?.!]+$/, "").toLowerCase().replace(/^(please\s+)?((can|could) (we|i|you) (get|have|bring)( us)?|we need|i need|we want|please)\s+/, "").replace(/\s+please$/, "")}, please?` : r.service === "waiter" ? "Could someone come to the table, please?" : r.said;
    return { ...base, kind: "service", headline: r.service === "water" ? "Water for the table" : "A request for your server", allowed: water ? [water.id] : [], service: { kind: r.service, question, priced: water?.id ?? null } };
  }

  if (r.allergyAsk) {
    const listed = MENU.filter((d) => d.available && d.allergens.some((a) => r.allergens.includes(a as Allergen))).map((d) => d.id);
    const words = r.allergens.map((a) => a.replace("_", " ")).join(", ");
    return { ...base, kind: "allergy", headline: "Your server will check with the kitchen", allowed: listed.slice(0, 3), allergy: { allergens: r.allergens, listed, question: `Allergy: ${words}. Please check with the kitchen before we order.` } };
  }

  if (r.protein) {
    const coverage = proteinCoverage();
    const factAsk = /\b(how much|kitna|kitni)\b/.test(fold(r.said));
    const headline = coverage === "none" ? (factAsk ? "We don't have protein amounts for this dish yet" : "We don't have verified high-protein options yet") : r.protein.grams ? `About ${r.protein.grams} g of protein` : "How much protein do you want from this meal?";
    return { ...base, kind: "goal", headline, goal: { grams: r.protein.grams, coverage } };
  }

  const pool = eligiblePool(r, party);

  if (r.fact) {
    const named = r.dishes.map((d) => DISH_BY_ID[d.dishId]).filter(Boolean);
    const matches = (named.length ? named : bySubject(r.subject, MENU.filter((d) => d.available && !d.alcohol))).slice(0, 8);
    if (matches.length) {
      const counted = r.fact === "pieces" ? matches.filter((d) => d.pieces) : matches;
      const rows = (counted.length ? counted : matches).map((d) => ({
        dishId: d.id,
        value: r.fact === "pieces" ? (d.pieces ? `${d.pieces} pieces a plate` : d.portion || "Ask your server") : r.fact === "price" ? `₹${d.price.toLocaleString("en-IN")}` : `Serves ${d.servesMin === d.servesMax ? d.servesMin : `${d.servesMin}–${d.servesMax}`}`,
      }));
      const vals = new Set(rows.map((x) => x.value));
      const same = vals.size === 1 ? rows[0].value : null;
      const headline = r.fact === "pieces" && same ? `${rows.length === 1 ? DISH_BY_ID[rows[0].dishId].name : `Every one of these`}: ${same}` : r.fact === "pieces" ? "Pieces differ by dish" : r.fact === "price" ? "Prices on today's menu" : "How many each plate serves";
      return { ...base, kind: "answer", headline, allowed: rows.map((x) => x.dishId), answer: { fact: r.fact, rows, same } };
    }
  }

  if (r.choosing && r.dishes.length >= 2) {
    const ids = [...new Set(r.dishes.map((d) => d.dishId))].slice(0, 3);
    const allDessert = ids.every((id) => DISH_BY_ID[id]?.course === "dessert" && DISH_BY_ID[id]?.pieces);
    const count = r.people ?? (headcount(party) || 2);
    const each = r.each ?? 1;
    let options: SweetOption[] | null = null;
    let cap: number | null = null;
    if (allDessert) {
      // "Ek-ek piece" for everyone: plates, spare pieces and what fits the table's budget, worked out here.
      // A limit said in this question ("under 500") is for these desserts; otherwise the table's own budget applies.
      const own = r.ownBudget ? { ...party, budget: r.ownBudget, budgetScope: "round" as const } : party;
      const d = sweetsDecision({ count: count * each, party: own, subtotal: ctx.subtotal, dishIds: ids });
      options = d.options;
      cap = d.cap;
    }
    return { ...base, people: count, kind: "compare", headline: "Two ways to go", allowed: ids, compare: { dishIds: ids, count, each, cap: cap ?? foodCap(party, ctx.subtotal).cap, capFor: allDessert && r.ownBudget ? "these" : party.budgetScope === "round" ? "round" : "meal", options } };
  }

  const onlyPeople = Boolean(r.people) && !r.craving.length && !r.course && !r.subject.length && !r.mild && !r.veg && !r.jain && !r.spicy && !r.budget;
  if ((r.surprise && !r.craving.length && !r.course) || onlyPeople) {
    return { ...base, kind: "surprise", headline: "What sounds good?", surprise: { choices: ["crispy", "meal", "drink"] } };
  }

  if (r.budget && !r.craving.length && !r.course && !r.subject.length) {
    const cap = r.budget;
    const spent = ctx.subtotal;
    const under = pool.filter((d) => (d.course === "starter" || d.course === "snack") && d.price <= Math.max(0, cap - spent)).sort((a, b) => rankFor(b, r) - rankFor(a, r)).slice(0, 3);
    return { ...base, kind: "budget", headline: spent ? (spent <= cap ? "Your order fits" : "Your order is over that") : "What fits", allowed: under.map((d) => d.id), budget: { cap, spent, left: cap - spent, scope: r.perPerson ? "each" : "table", ids: under.map((d) => d.id) } };
  }

  // A craving, a kind of dish, an ingredient, or just who's eating: a short list to choose from.
  let candidates = pool;
  if (r.course) candidates = candidates.filter(COURSE_OK[r.course]);
  else if (r.craving.some((c) => c === "sweet")) candidates = candidates.filter(COURSE_OK.dessert);
  else if (r.craving.some((c) => c === "cold")) candidates = candidates.filter((d) => d.course === "drink" || d.course === "dessert");
  else if (r.craving.length || !r.subject.length) candidates = candidates.filter((d) => COURSE_OK.starter(d));
  if (r.subject.length) {
    const sub = bySubject(r.subject, candidates);
    if (sub.length) candidates = sub;
    else if (!r.craving.length) candidates = [];
  }
  for (const c of r.craving) {
    const f = candidates.filter((d) => HAS[c]?.(d));
    if (f.length) candidates = f;
  }
  if (r.mild) candidates = candidates.filter(mildOk);
  if (r.spicy) candidates = candidates.filter((d) => d.spice === "hot" || d.spice === "medium");
  const fresh = candidates.filter((d) => !(ctx.seen ?? []).includes(d.id));
  const ranked = (fresh.length ? fresh : candidates).sort((a, b) => rankFor(b, r) - rankFor(a, r));
  if (ranked.length && (r.craving.length || r.course || r.subject.length || r.people || r.mild || r.veg || r.jain || r.spicy)) {
    const items = ranked.slice(0, 3).map((d) => ({ dishId: d.id, reason: reasonFor(d, r), ...shareFor(d, r.people) }));
    const refine: Decision["refine"] = [];
    if (!r.mild && items.some((i) => !mildOk(DISH_BY_ID[i.dishId]))) refine.push("mild");
    if (!r.veg && items.some((i) => DISH_BY_ID[i.dishId].veg !== "yes")) refine.push("veg");
    if (r.craving.includes("light") || r.subject.includes("paneer")) refine.push("smaller");
    if (ranked.length > 3) refine.push("more");
    const filters = [...r.craving, ...(r.mild ? ["mild"] : []), ...(r.veg ? ["veg"] : []), ...(r.course ? [r.course] : [])];
    // "Aur ek starter le kya?": count what the table already has before offering more. Nothing is added.
    const have = r.more && (r.course === "starter" || !r.course) ? ctx.startersNow ?? 0 : 0;
    const ppl = r.people ?? (headcount(ctx.party) || null);
    if (have && ppl) {
      const each = Math.floor(have / ppl);
      const extra = have - each * ppl;
      const headline = `You have ${have} pieces, ${each} each${extra ? ` + ${extra} extra` : ""}. Having mains? This could be enough.`;
      return { ...base, kind: "shortlist", headline, allowed: ranked.slice(0, 6).map((d) => d.id), shortlist: { items, filters, more: Math.max(0, ranked.length - 3) }, refine: refine.slice(0, 3) };
    }
    return { ...base, kind: "shortlist", headline: r.craving.includes("crispy") ? "Something crispy" : "A few to choose from", allowed: ranked.slice(0, 6).map((d) => d.id), shortlist: { items, filters, more: Math.max(0, ranked.length - 3) }, refine: refine.slice(0, 3) };
  }

  // Nothing we can place: keep their words, offer the nearest dishes we do have, and other ways forward.
  const words = r.unknown.join(", ") || r.said;
  const near = [...new Set([...r.unknown.map((u) => closestDish(u)), closestDish(r.said)].filter((x): x is string => Boolean(x)))].slice(0, 2);
  return { ...base, kind: "recover", headline: "We couldn't find that on the menu", allowed: near, recover: { words, closest: near } };
}
