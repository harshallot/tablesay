// A typed request becomes a small change to what we already know about the table. No model here:
// language, people, goal, budget, heat, allergies and the dishes named are read separately, and any
// field the request doesn't mention keeps its value until the table starts over.
// Diet and spice tolerance are never guessed from the language someone writes in.
import type { Allergen, Dish } from "../../data/types";
import type { Lang } from "../i18n";

export type Goal = "discover" | "compare" | "tasting" | "direct" | "identify" | "allergy" | "plan" | "unknown";

export interface GuideState {
  lang: Lang;
  /** The last request was in a language we don't support yet (not English or Hinglish). Nothing was read from it. */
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
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};
const NUM = `(\\d{1,2}|${Object.keys(NUMBERS).filter((k) => k.length > 1 && k !== "an" && k !== "both").join("|")})`;
const num = (w: string | undefined) => (w === undefined ? NaN : /^\d+$/.test(w) ? Number(w) : NUMBERS[w] ?? NaN);

const ES_WORDS = /\b(somos|queremos|quiero|por favor|que|se|come|mejor|sean|hasta|para|tipos|probar|alergia|podemos|pedir|cual|os|gracias|suaves?|picante|personas?|platos?|nos|una?|los|las|el|de|y|en|es|hay|tiene|lleva)\b/g;
const EN_WORDS = /\b(we|us|i|the|what|how|please|want|try|allergic|allergy|can|eat|don't|dont|is|it|of|and|for|have|good|people|dishes|something|which)\b/g;

// Romanised Hindi counts as English for us: it is read with the same rules.
const HI_WORDS = /\b(hai|hain|kya|kyaa|ek|bas|aur|nahi|nahin|chahiye|wala|wale|log|hum|mujhe|humko|thoda|zyada|kitna|kuch|bhi|ya|mein|karo|dena|lao|mangaye|accha|theek|dikhao)\b/g;

/**
 * "en" for English or Hinglish, "other" for a language we don't serve yet (Spanish words, or a script
 * other than Latin), null when it can't tell. Only "other" changes anything: such a request is not read.
 */
export function detectLang(text: string): "en" | "other" | null {
  const letters = text.replace(/[^\p{L}]/gu, "");
  const latin = text.replace(/[^\p{Script=Latin}]/gu, "");
  if (letters.length >= 3 && latin.length < letters.length / 2) return "other";
  const t = fold(text);
  let es = (t.match(ES_WORDS) ?? []).length + (/[¿¡ñ]/.test(text) ? 3 : 0) + (/[áéíóú]/.test(text) ? 1 : 0);
  let en = (t.match(EN_WORDS) ?? []).length + (t.match(HI_WORDS) ?? []).length;
  if (/\b(i'm|we're|don't|what's|it's)\b/.test(t)) en += 2;
  if (es === en) return null;
  if (Math.max(es, en) < 2) return null;
  return es > en ? "other" : "en";
}

const ALLERGY_WORDS: [RegExp, Allergen][] = [
  [/cacahuet|\bmani\b|peanut|groundnut|moongphali/, "peanut"],
  [/frutos secos|tree ?nut|\bnuts?\b|almond|cashew|almendra|anacardo/, "tree_nut"],
  [/lact|leche|\bmilk|dairy/, "milk"],
  [/gluten|trigo|wheat/, "wheat"],
  [/marisco|shellfish|prawn|gamba|crustace/, "crustacean"],
  [/huevo|\beggs?\b/, "egg"],
  [/sesam/, "sesame"],
  [/pescado|\bfish\b/, "fish"],
  [/soja|\bsoy/, "soy"],
  [/mostaza|mustard/, "mustard"],
];

/** Words in dish names too general to point at one dish on their own. */
const STOP = new Set(["chicken", "paneer", "veg", "masala", "butter", "dal", "jeera", "plain", "mutton", "fish", "egg", "garlic", "tandoori", "malai", "mix", "kadhai", "special", "fresh", "sweet", "cold", "hot", "royal", "jain", "french", "mysore", "classic", "lemon", "green", "fried", "bombay", "mumbai", "goan", "punjabi"]);

export interface DishIndex { phrases: [string, string][] }

/** Names and aliases, longest first, plus first words that name exactly one dish. */
export function buildIndex(menu: Dish[]): DishIndex {
  const phrases: [string, string][] = [];
  for (const d of menu) for (const p of [d.name, ...d.aliases]) phrases.push([fold(p), d.id]);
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
  return { phrases };
}

/** Dishes named in the text, in order, with a count when a number comes right before the name. */
export function namedDishes(text: string, index: DishIndex): { dishId: string; qty: number | null; at: number }[] {
  let t = ` ${fold(text).replace(/[^\p{L}\p{N}₹ ]+/gu, " ").replace(/\s+/g, " ")} `;
  const out: { dishId: string; qty: number | null; at: number }[] = [];
  for (const [phrase, id] of index.phrases) {
    for (;;) {
      const at = t.indexOf(` ${phrase} `);
      if (at < 0) break;
      // also accept a simple plural: "vada pavs", "puris"
      const before = t.slice(0, at).trim().split(" ");
      const q = num(before[before.length - 1]);
      if (!out.some((o) => o.dishId === id)) out.push({ dishId: id, qty: Number.isFinite(q) ? q : null, at });
      t = t.slice(0, at + 1) + " ".repeat(phrase.length) + t.slice(at + 1 + phrase.length);
    }
    const plural = t.indexOf(` ${phrase}s `);
    if (plural >= 0 && !out.some((o) => o.dishId === id)) {
      const before = t.slice(0, plural).trim().split(" ");
      const q = num(before[before.length - 1]);
      out.push({ dishId: id, qty: Number.isFinite(q) ? q : null, at: plural });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

function people(t: string): number | null {
  const pats = [
    new RegExp(`\\bsomos\\s+${NUM}\\b`), new RegExp(`\\bpara\\s+${NUM}(?!\\s*(?:\\d|rupias|rs|₹|euros))\\b(?!\\s*(?:vada|plato|unidad))`),
    new RegExp(`\\b${NUM}\\s+(?:personas|people|persons|of us|adults|guests)\\b`), new RegExp(`\\bwe(?: are|'re)\\s+${NUM}\\b`),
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
  const m = t.match(/(?:₹|\brs\.?\s*|\binr\s*)(\d[\d,]{1,6})/) ?? t.match(/(\d[\d,]{1,6})\s*(?:rupees|rupias|rs\b|₹)/) ?? t.match(/\b(?:hasta|under|below|max(?:imum)?|budget|presupuesto|menos de|up to)\s+(\d{2,6})\b/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const perHead = /por persona|per person|per head|each\b|cada uno/.test(t);
  return perHead && ppl ? n * ppl : n;
}

const DISCOVER = /que se come|que (nos )?recomiend|que (esta|es) (bueno|tipico)|que pedimos|que probamos|primera vez|tipico|what('s| is) good|recommend|what should we (try|eat|order|have)|first time|what do (people|you) eat|what to (eat|try)|something (local|typical)|local food|surprise us|sorprend/;
const COMPARE = /compar|diferencia|difference|\bvs\b|versus|cual (es )?(mejor|mas)|which (one|is)|or the\b| o el /;
const TASTING = /tipos|tipo de|kinds|types|varieties|variedades|degusta|tasting|sampler|probar (los )?(dos|tres|ambos|varios)|try (two|both|a few|three)|probar dos|probar tres/;
const ORDER = /\b(add|order|quiero|queremos|dame|danos|ponme|ponnos|por favor|please|we'?ll have|i'?ll have|we want|i want|get us|traenos|traeme)\b/;
const IDENTIFY = /que es|que lleva|what is|what's|is it|is that|eat fish|eat meat|como es|es pescado|es carne|i don'?t eat|no como|\?/;
const PLAN = /\b(veg|vegetarian|vegetarianos?|non.?veg|jain|vegan|veganos?|starters|mains|entrantes|principales|chicken|pollo|kids|ninos)\b/;
const WIDEN = /mas aperitivos|otros aperitivos|otro aperitivo|other snacks|more snacks|more mild|mas suaves|something else|algo mas/;
const RESET = /empezar de nuevo|start over|nueva mesa|new table|olvida|forget that/;

/**
 * Reads one request against the current state. Returns the new state; nothing outside it changes.
 * `menu` is today's menu, so dish names resolve against what the restaurant actually lists.
 */
export function normalize(text: string, prev: GuideState, index: DishIndex): GuideState {
  const t = fold(text).replace(/\s+/g, " ").trim();
  let s: GuideState = { ...prev, seq: prev.seq + 1, direct: [], allergens: [...prev.allergens], focus: [...prev.focus], seen: [...prev.seen] };
  if (!t) return s;
  // A language we don't serve: keep what we knew, read nothing from it, and let the view offer English,
  // Hinglish, typing or the menu. Guessing an order from half-understood words is worse than asking.
  if (detectLang(text) === "other") return { ...s, unsupported: true, lang: "en" };
  s.unsupported = false;
  s.lang = "en";
  if (RESET.test(t)) s = { ...EMPTY_GUIDE, seq: prev.seq + 1 };

  const n = people(t);
  if (n) s.people = n;
  const b = budget(t, s.people);
  if (b) s.budget = b;
  if (/\bsuaves?\b|poco picante|sin picante|no (muy )?picante|nada picante|\bmild\b|not spicy|less spicy|no spice|not too spicy/.test(t)) s.mild = true;
  else if (/picante (esta|va) bien|spicy is (fine|ok)|we like (it )?spicy|nos gusta (el )?picante/.test(t)) s.mild = false;
  if (/\bchaat\b/.test(t)) s.scope = "chaat";
  else if (/bombay|mumbai|maharashtra/.test(t) && !s.scope) s.scope = "region";

  const allergyTalk = /alergi|alergic|allerg|intoleran/.test(t);
  if (allergyTalk) for (const [re, a] of ALLERGY_WORDS) if (re.test(t) && !s.allergens.includes(a)) s.allergens.push(a);

  const named = namedDishes(text, index);
  const withQty = named.filter((d) => d.qty !== null && d.qty > 0);
  if (named.length) s.focus = named.map((d) => d.dishId);
  if (WIDEN.test(t)) s.widen = true;

  let goal: Goal | null = null;
  const prepAsk = /\bjain\b/.test(t) ? "jain" : /\bvegan[oa]?s?\b/.test(t) ? "vegan" : null;
  const addAsk = /\b(add|anade|anadir|another|otro|otra|one more|uno mas|una mas)\b/.test(t);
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
    const k = t.match(new RegExp(`${NUM}\\s+(?:tipos|tipo|kinds|types|varieties|variedades)`));
    const kk = num(k?.[1]) || (/both|ambos|los dos|las dos/.test(t) ? 2 : NaN);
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
