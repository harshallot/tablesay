// One reading of everything a diner said in a single request: the dishes they named (with counts), words
// that name nothing on the menu, a request for ideas, who it is for, and any protein intent. Typing, voice
// and the home examples all come through here, so no part of a request is dropped because another matched.
// Matching works on words and menu data only; there are no stored sentences, scenarios or case ids.
import { DISH_BY_ID, MENU, jainOk } from "../data/menu";
import type { Dish } from "../data/types";
import { decide, readAsk, type Read } from "./ask/decide";
import { fold } from "./guide/state";
import { readDiet, readOrderItems, type ItemMatch } from "./orderText";
import { EMPTY_PARTY, headcount, type Party } from "./party";

/** Who a suggestion is for. Never invented: a count is kept only when someone said it. */
export type Scope =
  | { kind: "table"; n: number | null }
  | { kind: "subset"; n: number; of: number | null }
  | { kind: "self"; inGroup: boolean };

export interface ProteinAsk {
  /** group: suggestions for the table or a subset. solo: one diner, may use a target. general: healthy or macros. fact: grams in a dish. */
  kind: "group" | "solo" | "general" | "fact";
  /** Grams for this meal, only when the diner said a protein amount. */
  target: number | null;
  /** "At least 30 g per serving": narrows measured servings, never a goal. */
  perServingMin: number | null;
  healthy: boolean;
  /** A whole meal rather than one dish. */
  meal: boolean;
  /** A daily goal with an amount already eaten: confirmed before it is used. */
  daily: { goal: number; eaten: number } | null;
}

export interface Advice {
  course: "starter" | "main" | "dessert" | "drink" | "bread";
  craving: string[];
  mild: boolean;
  spicy: boolean;
  veg: boolean;
  jain: boolean;
  /** "Kuch naya": something unlike what they named. */
  fresh: boolean;
}

export interface Request {
  said: string;
  /** Named dishes, each with its own diet check applied. */
  items: ItemMatch[];
  /** Words that name nothing on the menu, kept as said. */
  unknown: string[];
  advice: Advice | null;
  /** People at the table, only when said. */
  people: number | null;
  scope: Scope | null;
  protein: ProteinAsk | null;
  /** "No protein", "skip the protein": protein words never trigger anything. */
  noProtein: boolean;
  read: Read;
}

const NUM_WORDS: Record<string, number> = { one: 1, ek: 1, a: 1, an: 1, two: 2, do: 2, three: 3, teen: 3, four: 4, char: 4, chaar: 4, five: 5, paanch: 5, panch: 5, six: 6, chhe: 6, che: 6, cheh: 6, seven: 7, saat: 7, eight: 8, aath: 8 };
const NUM = `(\\d{1,2}|${Object.keys(NUM_WORDS).filter((w) => w.length > 1).join("|")})`;
const toNum = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUM_WORDS[w] ?? NaN);

const COURSE_WORD: [RegExp, Advice["course"]][] = [
  [/\b(starters?|appetizers?|snacks?|nashta)\b/, "starter"],
  [/\b(mains?|main course|sabzi|curry|meal|dinner|lunch|khana)\b/, "main"],
  [/\b(desserts?|sweets?|meetha|mithai)\b/, "dessert"],
  [/\b(drinks?|beverages?|peene)\b/, "drink"],
];
/** Words that ask for ideas rather than name a dish. */
const ADVICE = /\b(suggest\w*|recommend\w*|batao|bata do|bataiye|kya (achha|accha|acha|achchha) hai|kya (le|lein|loon|mangaye)|try karte|try karna|kuch naya|something new|koi|any|kuch|something|ideas?|options?|what'?s good|which is good)\b/;
const NO_PROTEIN = /\b(no|skip|without|bina|nahi|nahin|not)\s+(the\s+|any\s+)?protein\b|\bprotein\s+(nahi|nahin|skip|chhodo|rehne do)\b/;
const PROTEIN = /\b(protein|proteins|high[- ]protein|protien)\b/;
const HEALTHY = /\b(healthy|healthier|sehatmand|macros?|nutritious|balanced)\b/;
const GROUP_WORDS = /\b(we|we'?re|we are|us|our|hum|humare|hamare|humein|sab|sabke|sab ke|everyone|all of us|for all|the table|table ke)\b/;
const SELF_WORDS = /\b(i|i'?m|i am|me|my|myself|mera|meri|mere|mujhe|main|mai|apne liye|just me|only me|sirf mere)\b/;

/** The protein part of a request, or null. Other grams ("100 g paneer", "30 g carbs") never become a goal. */
export function readProtein(text: string, people: number | null, subset: boolean): { ask: ProteinAsk | null; none: boolean } {
  const t = fold(text);
  if (NO_PROTEIN.test(t)) return { ask: null, none: true };
  const protein = PROTEIN.test(t);
  const healthy = HEALTHY.test(t);
  if (!protein && !healthy) return { ask: null, none: false };
  const fact = /\b(how much|kitna|kitni|kitne)\b[^.?!]*\bprotein\b|\bprotein\b[^.?!]*\b(kitna|kitni|in (this|it|that)|hai\?)/.test(t) && !/\b(want|need|chahiye|complete|short)\b/.test(t);
  // A protein amount: "45 g more protein", "protein 30g", "30 grams of protein". Not carbs, fat or a dish weight.
  const m = t.match(/(\d{1,3}(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b\s*(?:(?:more|aur|of|ka|ki)\s+)?protein\b/) ?? t.match(/\bprotein\s*(?:of\s*)?(\d{1,3}(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b/);
  const perServing = /\b(per (serving|plate|portion)|each serving|har serving)\b/.test(t) ? Number(t.match(/(\d{1,3})\s*(?:g|gm|grams?)/)?.[1]) : NaN;
  const dailyM = t.match(/\b(\d{2,3})\s*(?:g|grams?)\b[^.]*\b(a day|daily|per day|roz)\b[^.]*\b(?:had|eaten|kha liya|already)\b[^.\d]*(\d{1,3})\s*(?:g|grams?)?/);
  const target = Number.isFinite(perServing) ? null : m ? Number(m[1]) : null;
  const group = subset || (people !== null && people > 1) || GROUP_WORDS.test(t);
  const self = SELF_WORDS.test(t) && !/\b(for (all|the table|everyone)|sab ke liye)\b/.test(t);
  const meal = /\b(meal|dinner|lunch|khana|complete|full)\b/.test(t);
  const kind: ProteinAsk["kind"] = fact ? "fact" : protein && (!group || (self && !subset && /\b(only|just|sirf)\b/.test(t))) ? (group ? "group" : "solo") : protein ? "group" : "general";
  // "There are five of us. Just I want a protein meal": personal intent inside a group stays a group response.
  const soloInGroup = protein && group && self && /\b(only|just|sirf)\b/.test(t);
  const finalKind: ProteinAsk["kind"] = kind === "solo" && !group ? "solo" : soloInGroup ? "group" : kind === "general" && !protein ? "general" : kind;
  return {
    ask: {
      kind: !protein && healthy ? "general" : finalKind,
      target: target !== null && target > 0 && target < 400 ? target : null,
      perServingMin: Number.isFinite(perServing) && perServing > 0 ? perServing : null,
      healthy,
      meal,
      daily: dailyM ? { goal: Number(dailyM[1]), eaten: Number(dailyM[3]) } : null,
    },
    none: false,
  };
}

/** Who the ideas are for: the table, a named part of it, or one diner. */
export function readScope(text: string, people: number | null): Scope | null {
  const t = fold(text);
  // "for two of six": both numbers are said, and the second is the table.
  const ofN = t.match(new RegExp(`\\b(?:for\\s+)?${NUM}\\s+of\\s+(?:the\\s+)?${NUM}\\b`));
  if (ofN) {
    const n = toNum(ofN[1]);
    const of = toNum(ofN[2]);
    if (n > 0 && of > n) return { kind: "subset", n, of };
  }
  // "the two Jain guests", "for the two Jain diners".
  const named = t.match(new RegExp(`\\bthe\\s+${NUM}\\s+(?:[a-z-]+\\s+){0,2}(?:guests|diners|people|log|of them)\\b`));
  if (named) {
    const n = toNum(named[1]);
    if (n > 0 && (people === null || n < people)) return { kind: "subset", n, of: people };
  }
  // "Six of us. For two, …": a smaller number after the table size is a subset.
  const forN = people ? t.match(new RegExp(`\\bfor\\s+${NUM}\\b(?!\\s+of\\s+us)`)) : null;
  if (forN && people) {
    const n = toNum(forN[1]);
    if (n > 0 && n < people) return { kind: "subset", n, of: people };
  }
  const sub = t.match(new RegExp(`\\b(?:for|sirf)\\s+${NUM}\\s+(?:of us|of them|people|log|logon|guests)\\b|\\b${NUM}\\s+(?:logon|log|people|guests)\\s+(?:ke liye|for)\\b|\\bfor\\s+${NUM}\\s+of\\s+(?:us|the)\\b|\\b(?:just|only)\\s+${NUM}\\s+of\\s+us\\b|\\bthose\\s+${NUM}\\b|\\bfor\\s+the\\s+${NUM}\\b`));
  if (sub) {
    const n = toNum(sub.slice(1).find(Boolean) ?? "");
    if (n > 0 && (people === null || n < people)) return { kind: "subset", n, of: people };
  }
  const groupSaid = (people !== null && people > 1) || GROUP_WORDS.test(t);
  if (/\b(just|only|sirf)\s+(i|me|mere|mujhe|main)\b|\b(for me|mere liye|apne liye|for myself)\b|\bi (want|need|am short|'m short)\b|\bmujhe\b/.test(t)) return { kind: "self", inGroup: groupSaid };
  if (groupSaid) return { kind: "table", n: people };
  return null;
}

/** Words after a count that name nothing on the menu ("One Truffle Burrata"), when the request is a list of dishes. */
function unnamed(text: string, items: ItemMatch[]): string[] {
  if (!items.some((i) => i.explicitQty && i.dishId)) return [];
  const STOP = /^(of|us|them|people|log|logon|guests|jain|veg|vegan|plates?|pieces?|more|each|ke|liye|for|and|aur|the|with|minutes?|hours?|sabzi|starters?|mains?|drinks?|desserts?|chaas|masala)$/;
  const t = fold(text).replace(/[^\p{L}\p{N} ]+/gu, " , ");
  const named = items.map((i) => fold(i.phrase));
  const out: string[] = [];
  for (const seg of t.split(/\s*,\s*|\s+(?:and|aur|plus|with|also)\s+/)) {
    const m = seg.trim().match(new RegExp(`^${NUM}\\s+([a-z]+(?:\\s+[a-z]+){0,2})$`));
    if (!m) continue;
    const words = m[2].split(" ");
    if (words.some((w) => STOP.test(w))) continue;
    const phrase = words.join(" ");
    if (named.some((n) => n.includes(phrase) || phrase.includes(n))) continue;
    if (MENU.some((d) => fold(d.name).includes(phrase) || d.aliases.some((a) => fold(a).includes(phrase)))) continue;
    out.push(phrase.replace(/\b\w/g, (c) => c.toUpperCase()));
  }
  return out;
}

/** The whole request, read once. */
export function readRequest(text: string, party: Party = EMPTY_PARTY): Request {
  const read = readAsk(text, party);
  const t = fold(text);
  const subsetOf = (() => { const m = fold(text).match(new RegExp(`\\b${NUM}\\s+of\\s+(?:the\\s+)?${NUM}\\b`)); return m && toNum(m[2]) > toNum(m[1]) ? toNum(m[2]) : null; })();
  const people = subsetOf ?? read.people;
  const items = readDiet(readOrderItems(text), text, party);
  const unknown = [...new Set([...items.filter((i) => i.missing).map((i) => i.phrase), ...unnamed(text, items)])];
  const scope = readScope(text, people);
  const { ask: protein, none: noProtein } = readProtein(text, people, scope?.kind === "subset");
  const named = items.filter((i) => i.dishId).map((i) => i.dishId!);
  // The words that remain once the named dishes are taken out decide whether ideas were asked for.
  let rest = t;
  for (const i of items) rest = rest.replace(fold(i.phrase), " ");
  const courseWord = COURSE_WORD.find(([re]) => re.test(rest))?.[1] ?? null;
  const asked = read.craving.length > 0 || ADVICE.test(rest) || Boolean(protein && protein.kind !== "fact");
  let advice: Advice | null = null;
  if (asked && (courseWord || read.craving.length || protein || /\b(naya|new|achha|accha|good|suggest\w*|recommend\w*)\b/.test(rest))) {
    const namedCourse = named.length ? DISH_BY_ID[named[named.length - 1]].course : null;
    const course: Advice["course"] = courseWord ?? (read.craving.includes("sweet") ? "dessert" : read.craving.includes("cold") ? "drink" : namedCourse && namedCourse !== "drink" && ["starter", "main", "dessert"].includes(namedCourse) ? (namedCourse as Advice["course"]) : "starter");
    advice = {
      course,
      craving: read.craving.filter((c) => c !== "sweet" || course === "dessert"),
      mild: read.mild,
      spicy: read.spicy,
      veg: read.veg,
      jain: read.jain,
      fresh: /\b(naya|new|different|kuch aur)\b/.test(rest),
    };
  }
  return { said: text.trim(), items, unknown, advice, people, scope, protein, noProtein, read: { ...read, dishes: read.dishes.filter((d) => named.includes(d.dishId)) } };
}

/** Named dishes plus a request for ideas: one proposal shows both, and neither waits on the other. */
export const isMixed = (r: Request) => r.items.some((i) => i.dishId || i.missing) && Boolean(r.advice);

const mildOk = (d: Dish) => d.spice === "none" || d.spice === "mild";

/**
 * Up to two meaningfully different dishes for the advice part, never one the diner already named.
 * Ranking comes from the same decision used for questions, so the menu, availability and diet rules agree.
 */
export function suggestFor(r: Request, party: Party, exclude: string[] = []): string[] {
  if (!r.advice) return [];
  const a = r.advice;
  const named = r.items.filter((i) => i.dishId).map((i) => i.dishId!);
  const skip = new Set([...named, ...exclude]);
  const read: Read = { ...r.read, dishes: [], unknown: [], fact: null, choosing: false, protein: null, service: null, allergyAsk: false, surprise: false, more: false, subject: [], course: a.course, craving: a.craving, mild: a.mild, spicy: a.spicy, veg: a.veg, jain: a.jain };
  const d = decide(read, { party, subtotal: 0, seen: [...skip] });
  let pool = (d.kind === "shortlist" ? d.allowed : []).map((id) => DISH_BY_ID[id]).filter((x): x is Dish => Boolean(x) && !skip.has(x.id) && x.available);
  if (!pool.length) {
    pool = MENU.filter((x) => x.available && !x.alcohol && !skip.has(x.id) && x.course === a.course && (!a.veg || x.veg === "yes") && (!a.jain || jainOk(x)) && (!a.mild || mildOk(x)));
  }
  if (a.fresh && named.length) {
    const ing = new Set(named.map((id) => DISH_BY_ID[id].ingredient));
    const fresh = pool.filter((x) => !ing.has(x.ingredient));
    if (fresh.length) pool = fresh;
  }
  // Pieces worth sharing: a plate that gives the table more than one bite each ranks first.
  const people = r.people ?? (headcount(party) || null);
  const share = (x: Dish) => (people && x.pieces ? (x.pieces >= people * 1.5 ? 1 : x.pieces >= people ? 0 : -1) : 0);
  const ranked = pool.map((x, i) => ({ x, s: share(x) - i * 0.01 })).sort((p, q) => q.s - p.s).map((p) => p.x);
  const first = ranked[0];
  if (!first) return [];
  const second = ranked.find((x) => x.id !== first.id && x.ingredient !== first.ingredient && x.course === first.course) ?? ranked.find((x) => x.id !== first.id && x.ingredient !== first.ingredient) ?? ranked.find((x) => x.id !== first.id);
  return second ? [first.id, second.id] : [first.id];
}

/** "Do masala chaas dena": named dishes only, nothing to suggest. */
export const isItemsOnly = (r: Request) => r.items.some((i) => i.dishId || i.missing) && !r.advice && !r.protein;
