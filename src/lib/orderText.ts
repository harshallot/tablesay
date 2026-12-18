// Dishes someone asked for by name, typed or spoken, read against today's menu. Names are matched whole,
// a dish that isn't on the menu is kept as asked with the nearest dish we do have, and a correction changes
// only the lines it names. Prices and counts always come from the menu, never from the words.
import { DISH_BY_ID, MENU } from "../data/menu";
import type { Dish } from "../data/types";
import { buildIndex, fold, readDishes, type DishIndex } from "./guide/state";
import { BREAD_NAMES, parseBreads } from "./party";

export interface ItemMatch {
  /** The words as said, shown back so the diner sees what we heard. */
  phrase: string;
  qty: number;
  person: string | null;
  mode: "add" | "replace";
  /** The menu dish, once settled. */
  dishId: string | null;
  /** Dishes that fit the words: the diner picks one. Never picked for them. */
  options: string[];
  /** Not on today's menu: shown as asked, with `alt` offered, and settled before Add. */
  missing?: boolean;
  alt?: string | null;
  skipped?: boolean;
  /** The dish named in place of a missing one, kept so the line can say "instead of …". */
  insteadOf?: string;
}

const INDEX: DishIndex = buildIndex(MENU);

const GRAVY = /\b(masala|curry|gravy|makhani|lababdar|korma|kadai|kadhai|handi|kofta|tadka|kolhapuri|saagwala|palak)\b/;
const DRY = /\b(tikka|kebab|kabab|tandoori|chilli|lollipop|fry|65|sizzler|roll)\b/;
const RICE = /\b(rice|biryani|pulao)\b/;
const BREAD = /\b(naan|roti|paratha|kulcha|chapati|pav)\b/;
const MEAT = ["chicken", "mutton", "fish", "prawn", "prawns", "egg", "keema", "surmai", "pomfret", "crab"];

/** What kind of plate the words ask for, so a curry is never swapped for a starter. */
function wantedKind(words: string): ((d: Dish) => boolean) | null {
  if (RICE.test(words)) return (d) => d.course === "main" && /rice|biryani|pulao/.test(d.role);
  if (BREAD.test(words)) return (d) => d.course === "bread";
  if (GRAVY.test(words)) return (d) => d.course === "main" && /gravy|dal|dry_main|comfort_bowl/.test(d.role);
  if (DRY.test(words)) return (d) => d.course === "starter" || d.course === "snack";
  return null;
}

/** The nearest dish we can serve for words that name nothing on today's menu, or null. */
export function closestDish(said: string, menu: Dish[] = MENU, exclude: string[] = []): string | null {
  const t = fold(said);
  const words = t.split(/\s+/).filter(Boolean);
  const kind = wantedKind(t);
  const meat = MEAT.filter((m) => words.includes(m));
  let best: { id: string; score: number; price: number } | null = null;
  for (const d of menu) {
    if (!d.available || d.alcohol || exclude.includes(d.id)) continue;
    if (kind && !kind(d)) continue;
    const name = fold([d.name, ...d.aliases].join(" ")).split(/\s+/);
    // Keep to the same main ingredient: paneer for paneer, chicken for chicken, veg for veg.
    if (meat.length ? !meat.some((m) => name.includes(m) || fold(d.ingredient) === m) : d.veg !== "yes" && words.includes("paneer")) continue;
    const shared = words.filter((w) => w.length > 2 && name.includes(w)).length;
    const score = shared + (words.includes(fold(d.ingredient)) ? 2 : 0);
    if (score < 2) continue;
    if (!best || score > best.score || (score === best.score && d.price < best.price)) best = { id: d.id, score, price: d.price };
  }
  return best?.id ?? null;
}

const asLine = (dishId: string, qty: number | null, phrase: string, person: string | null = null): ItemMatch => {
  const d = DISH_BY_ID[dishId];
  const n = Math.max(1, Math.min(20, qty ?? 1));
  if (!d.available || d.alcohol) return { phrase: d.name, qty: n, person, mode: "add", dishId: null, options: [], missing: true, alt: closestDish(d.name, MENU, [d.id]) };
  return { phrase, qty: n, person, mode: "add", dishId, options: [dishId] };
};

/**
 * Every dish named in a typed request, in the order said. Words that aren't a dish (who is eating, the budget)
 * are left for the party reader. A bare "naan" repeats the last naan asked for, as before.
 */
export function readOrderItems(text: string, recent: string[] = [], index: DishIndex = INDEX): ItemMatch[] {
  const { named, unknown } = readDishes(text, index);
  const breads = parseBreads(text, recent);
  const out: { at: number; item: ItemMatch }[] = [];
  for (const n of named) {
    const who = breads.find((b) => b.dishId === n.dishId)?.who ?? null;
    out.push({ at: n.at, item: asLine(n.dishId, n.qty, DISH_BY_ID[n.dishId].name, who) });
  }
  for (const u of unknown) {
    const said = u.phrase.replace(/\b\w/g, (c) => c.toUpperCase());
    out.push({ at: u.at, item: { phrase: said, qty: Math.max(1, Math.min(20, u.qty ?? 1)), person: null, mode: "add", dishId: null, options: [], missing: true, alt: closestDish(u.phrase) } });
  }
  // "Harshal ko ek naan": a bread named only by its kind.
  for (const b of breads) {
    if (out.some((o) => o.item.dishId === b.dishId)) continue;
    out.push({ at: Number.MAX_SAFE_INTEGER, item: asLine(b.dishId, b.qty, DISH_BY_ID[b.dishId].name, b.who) });
  }
  return out.sort((a, b) => a.at - b.at).map((o) => o.item);
}

/** Spoken dish phrases from a voice note, read the same way as typed ones. */
export function matchSpoken(items: { phrase: string; qty: number; person: string | null; mode: "add" | "replace" }[], recent: string[] = []): ItemMatch[] {
  return items.map((it) => {
    const t = fold(it.phrase).trim();
    const read = readOrderItems(t, recent).filter((x) => !x.dishId || x.dishId);
    const first = read[0];
    if (first) return { ...first, qty: it.qty, person: it.person, mode: it.mode, phrase: first.missing ? first.phrase : first.phrase };
    // Words we can't place: offer what fits, and let them choose. Never choose for them.
    const bread = BREAD_NAMES.find(([re]) => re.test(t))?.[1];
    const words = t.split(/\s+/).filter((w) => w.length > 2);
    const kind = wantedKind(t);
    const options = bread
      ? [bread]
      : MENU.filter((d) => d.available && !d.alcohol && (!kind || kind(d)) && words.length > 0 && words.every((w) => fold([d.name, ...d.aliases].join(" ")).includes(w))).slice(0, 4).map((d) => d.id);
    if (options.length) return { phrase: it.phrase, qty: it.qty, person: it.person, mode: it.mode, dishId: bread ?? null, options };
    return { phrase: it.phrase, qty: it.qty, person: it.person, mode: it.mode, dishId: null, options: [], missing: true, alt: closestDish(it.phrase) };
  });
}

const CHANGE = /\b(change|swap|replace|instead|rather|make (?:it|that|the)|badal|badlo)\b/;
const MORE = /\b(more|another|extra|aur ek|one more|ek aur)\b/;

/** Dishes of the same kind and main ingredient as a line, for "change only the paneer". */
function sameKind(dishId: string): string[] {
  const d = DISH_BY_ID[dishId];
  return MENU.filter((x) => x.available && !x.alcohol && x.id !== d.id && x.course === d.course && x.ingredient === d.ingredient).slice(0, 4).map((x) => x.id);
}

const wordsOf = (i: ItemMatch) => fold(`${i.phrase} ${i.dishId ? DISH_BY_ID[i.dishId].name : ""} ${i.insteadOf ?? ""} ${i.dishId ? DISH_BY_ID[i.dishId].ingredient : ""}`).split(/\s+/);

/**
 * A follow-up to items already on screen. Lines it doesn't mention stay exactly as they were: their counts,
 * who they're for and any choice already made. "Keep the naans and rice, change only the paneer" reopens the
 * paneer line with paneer dishes of the same kind; "make it two garlic naan" changes that count only.
 */
export function correctItems(prev: ItemMatch[], text: string, recent: string[] = []): ItemMatch[] {
  const t = fold(text);
  const next = readOrderItems(text, recent);
  const out = prev.map((p) => ({ ...p }));
  const changing = CHANGE.test(t);
  for (const n of next) {
    const same = out.findIndex((p) => (n.dishId && p.dishId === n.dishId) || (n.missing && p.missing && fold(p.phrase) === fold(n.phrase)));
    if (same >= 0) {
      out[same] = { ...out[same], qty: MORE.test(t) && !changing ? out[same].qty + n.qty : n.qty, person: n.person ?? out[same].person };
      continue;
    }
    // A new dish in place of one that shares its main ingredient ("make the paneer one Kadai Paneer").
    const ing = n.dishId ? fold(DISH_BY_ID[n.dishId].ingredient) : "";
    const swap = changing ? out.findIndex((p) => ing && wordsOf(p).includes(ing)) : -1;
    if (swap >= 0) out[swap] = { ...n, qty: /\b\d+|one|two|three|ek|do|teen\b/.test(t) ? n.qty : out[swap].qty, person: out[swap].person };
    else out.push(n);
  }
  if (!next.length && changing) {
    // "Change only the paneer": the line whose words they used opens up for a choice.
    const said = t.split(/\s+/).filter((w) => w.length > 2 && !["change", "only", "keep", "the", "and", "swap", "replace", "instead"].includes(w));
    const hit = out.findIndex((p) => said.some((w) => wordsOf(p).includes(w) || wordsOf(p).includes(w.replace(/s$/, ""))));
    if (hit >= 0) {
      const base = out[hit].dishId ?? out[hit].alt ?? null;
      const options = base ? [base, ...sameKind(base)].slice(0, 4) : [];
      out[hit] = { ...out[hit], dishId: null, options, missing: options.length ? false : out[hit].missing, skipped: false };
    }
  }
  return out;
}

/** Lines that will be added: settled dishes, with missing ones either swapped for their alternative or skipped. */
export const settledItems = (items: ItemMatch[]) => items.filter((i) => i.dishId && !i.skipped);
/** True while any line still needs the diner: a missing dish not yet swapped or skipped, or a choice not made. */
export const unsettled = (items: ItemMatch[]) => items.some((i) => !i.skipped && !i.dishId && (i.missing || i.options.length > 0));
export const itemsTotal = (items: ItemMatch[]) => settledItems(items).reduce((t, i) => t + (DISH_BY_ID[i.dishId!]?.price ?? 0) * i.qty, 0);

/** "Use Paneer Butter Masala" on a missing line. */
export const useAlternative = (items: ItemMatch[], n: number): ItemMatch[] =>
  items.map((x, k) => (k === n && x.alt ? { ...x, dishId: x.alt, insteadOf: x.phrase, missing: false, options: [x.alt] } : x));
export const skipItem = (items: ItemMatch[], n: number): ItemMatch[] => items.map((x, k) => (k === n ? { ...x, skipped: true } : x));
export const pickOption = (items: ItemMatch[], n: number, id: string): ItemMatch[] =>
  items.map((x, k) => (k === n ? { ...x, dishId: id, missing: false } : x));
