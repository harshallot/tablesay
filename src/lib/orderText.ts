// Dishes someone asked for by name, typed or spoken, read against today's menu. Names are matched whole,
// a dish that isn't on the menu is kept as asked with the nearest dish we do have, and a correction changes
// only the lines it names. Prices and counts always come from the menu, never from the words.
import { DISH_BY_ID, MENU, jainOk, jainVersion } from "../data/menu";
import type { Dish } from "../data/types";
import { buildIndex, fold, readDishes, type DishIndex } from "./guide/state";
import { BREAD_NAMES, parseBreads, tableRules, type Party } from "./party";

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
  /** True when a number was said for this dish, so a later correction only changes counts it names. */
  explicitQty?: boolean;
  /** Where the dish was named in the request, used to tie "Jain" and "no garlic" to the right dish. */
  at?: number;
  /** What this line was asked to respect. Kept on the line through swaps, so a new dish is checked again. */
  diet?: Diet;
  /** Always null for Jain now: a Jain request moves the line to the listed Jain dish, which has its own id. */
  prep?: "jain" | null;
  /** Exclusions said for this dish, like "No onion or garlic". */
  note?: string | null;
  /** The dish doesn't fit what they said (a Jain diner and garlic naan, vegetarians and chicken). Held, never added, until they choose. */
  conflict?: Conflict | null;
  /** They chose to keep the dish as served after a conflict. */
  kept?: boolean;
}

export interface Diet { jain: "party" | "asked" | null; excl: string[]; vegOnly: boolean }
export interface Conflict { kind: "jain" | "veg" | "exclude"; text: string; alt: string | null; altPrep: "jain" | null; keepLabel: string }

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
  const explicitQty = qty !== null && qty !== undefined;
  if (!d.available || d.alcohol) return { phrase: d.name, qty: n, person, mode: "add", dishId: null, options: [], missing: true, alt: closestDish(d.name, MENU, [d.id]), explicitQty };
  return { phrase, qty: n, person, mode: "add", dishId, options: [dishId], explicitQty };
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
    out.push({ at: n.at, item: { ...asLine(n.dishId, n.qty, DISH_BY_ID[n.dishId].name, who), at: n.at } });
  }
  for (const u of unknown) {
    const said = u.phrase.replace(/\b\w/g, (c) => c.toUpperCase());
    out.push({ at: u.at, item: { phrase: said, qty: Math.max(1, Math.min(20, u.qty ?? 1)), person: null, mode: "add", dishId: null, options: [], missing: true, alt: closestDish(u.phrase), explicitQty: u.qty !== null, at: u.at } });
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

const CHANGE = /\b(change|swap|replace|instead|rather|make (?:it|that|the)|badal|badlo|ki jagah|ke badle)\b/;
const MORE = /\b(more|another|extra|aur ek|one more|ek aur)\b/;
/** "Keep the naans and rice": what stays is named only to say so, never as a new count. */
const KEEP = /\b(?:keep|rakho|rakhna|rehne do)\b.*?(?=[.;!?]|\b(?:change|swap|replace|but|make|badal\w*|instead)\b|$)/g;

/** Dishes of the same kind and main ingredient as a line, for "change only the paneer". */
function sameKind(dishId: string): string[] {
  const d = DISH_BY_ID[dishId];
  return MENU.filter((x) => x.available && !x.alcohol && x.id !== d.id && x.course === d.course && x.ingredient === d.ingredient).slice(0, 4).map((x) => x.id);
}

const wordsOf = (i: ItemMatch) => fold(`${i.phrase} ${i.dishId ? DISH_BY_ID[i.dishId].name : ""} ${i.insteadOf ?? ""} ${i.dishId ? DISH_BY_ID[i.dishId].ingredient : ""}`).split(/\s+/);
const sameLine = (p: ItemMatch, n: ItemMatch) => Boolean((n.dishId && p.dishId === n.dishId) || (n.missing && p.missing && fold(p.phrase) === fold(n.phrase)));
const lineKey = (i: ItemMatch) => `${i.dishId ?? ""}|${i.qty}|${i.person ?? ""}|${i.skipped ? 1 : 0}|${i.options.join(",")}|${i.prep ?? ""}|${i.note ?? ""}|${i.conflict ? 1 : 0}`;
/** True when a correction changed nothing, so the screen can say it couldn't tell what to change. */
export const sameItems = (a: ItemMatch[], b: ItemMatch[]) => a.length === b.length && a.every((x, k) => lineKey(x) === lineKey(b[k]));

/**
 * A follow-up to items already on screen. Lines it doesn't mention stay exactly as they were: their counts,
 * who they're for and any choice already made. "Keep the naans and rice, change only the paneer" reopens the
 * paneer line with paneer dishes of the same kind; "Replace Paneer Butter Masala with Kadai Paneer" swaps that
 * line only and keeps its count; "make it two garlic naan" changes that count only. A dish named without a
 * number never resets a count. Nothing it can't place changes anything.
 */
export function correctItems(prev: ItemMatch[], text: string, recent: string[] = []): ItemMatch[] {
  const t = fold(text).replace(KEEP, " ");
  const next = readOrderItems(t, recent);
  const out = prev.map((p) => ({ ...p }));
  const changing = CHANGE.test(t);
  const used = new Set<ItemMatch>();
  if (changing) {
    // "Replace A with B", "B instead of A", "A ki jagah B": the line already there becomes the new dish.
    const olds = next.filter((n) => out.some((p) => sameLine(p, n)));
    const news = next.filter((n) => !out.some((p) => sameLine(p, n)));
    for (let k = 0; k < Math.min(olds.length, news.length); k++) {
      const at = out.findIndex((p) => sameLine(p, olds[k]));
      const was = out[at];
      out[at] = fitDiet({ ...news[k], qty: news[k].explicitQty ? news[k].qty : was.qty, person: was.person ?? news[k].person, diet: was.diet, kept: false });
      used.add(olds[k]).add(news[k]);
    }
  }
  for (const n of next) {
    if (used.has(n)) continue;
    const same = out.findIndex((p) => sameLine(p, n));
    if (same >= 0) {
      const add = MORE.test(t) && !changing;
      const qty = n.explicitQty ? (add ? out[same].qty + n.qty : n.qty) : add ? out[same].qty + 1 : out[same].qty;
      out[same] = { ...out[same], qty: Math.min(20, qty), person: n.person ?? out[same].person };
      continue;
    }
    // A new dish in place of one that shares its main ingredient ("make the paneer one Kadai Paneer").
    const ing = n.dishId ? fold(DISH_BY_ID[n.dishId].ingredient) : "";
    const swap = changing ? out.findIndex((p) => ing && wordsOf(p).includes(ing)) : -1;
    if (swap >= 0) out[swap] = fitDiet({ ...n, qty: n.explicitQty ? n.qty : out[swap].qty, person: out[swap].person, diet: out[swap].diet, kept: false });
    else out.push(fitDiet({ ...n, diet: out.find((p) => p.diet?.jain === "party" || p.diet?.vegOnly)?.diet ?? n.diet }));
  }
  // "One more" with nothing named: one more of the only dish on the list. With several dishes it's unclear, so nothing changes.
  if (!next.length && !changing && MORE.test(t)) {
    const live = out.filter((p) => p.dishId && !p.skipped);
    if (live.length === 1) {
      const k = out.indexOf(live[0]);
      out[k] = { ...out[k], qty: Math.min(20, out[k].qty + 1) };
    }
    return out;
  }
  if (!next.length && changing) {
    // "Change only the paneer": the line whose words they used opens up for a choice. The rest stay.
    const said = t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !["change", "only", "keep", "the", "and", "swap", "replace", "instead", "please", "one", "dish"].includes(w));
    const hit = out.findIndex((p) => said.some((w) => wordsOf(p).includes(w) || wordsOf(p).includes(w.replace(/s$/, ""))));
    if (hit >= 0) {
      const base = out[hit].dishId ?? out[hit].alt ?? null;
      const options = base ? [base, ...sameKind(base)].slice(0, 4) : [];
      out[hit] = { ...out[hit], phrase: base ? DISH_BY_ID[base].name : out[hit].phrase, dishId: null, options, missing: options.length ? false : out[hit].missing, skipped: false, conflict: null, prep: null, kept: false };
    }
  }
  return out;
}

// ---------- what each dish was asked to respect ----------
// A Jain request, an exclusion ("no onion or garlic") or a table that said it is all vegetarian. The words only
// ever ask: the menu decides whether a dish can be made that way, and staff confirm it. A dish that can't is held
// with a choice (a dish that fits, Skip, or a word that it is for someone else); it is never swapped or dropped quietly.

const EXCL: [RegExp, string][] = [[/^(onions?|pyaa?z|kanda)$/, "onion"], [/^(garlic|lehsun|lahsun|lasun|lehsan)$/, "garlic"], [/^(ginger|adrak)$/, "ginger"], [/^(potato(?:es)?|aloo|alu)$/, "potato"]];
const exclWord = (w: string) => EXCL.find(([re]) => re.test(w))?.[1] ?? null;
const NO = /^(no|without|bina|nahi|nahin|minus|skip)$/;
const LINK = /^(or|and|aur|ya|nor|no|bina|without|nahi|nahin|bhi)$/;
const PARTY_BEFORE = /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|char|chaar|paanch|both|all|sab|sabhi|are|hai|hain|is|we|us|everyone|everybody|only)$/;
const PARTY_AFTER = /^(people|diners?|guests?|of|included|hain|hai|log|friends?|members?|wale|waale)$/;

const listWords = (ws: string[]) => (ws.length <= 1 ? ws.join("") : `${ws.slice(0, -1).join(", ")} or ${ws[ws.length - 1]}`);
export const exclusionNote = (ws: string[]) => (ws.length ? `No ${listWords(ws)}` : null);
const nameHas = (d: Dish, w: string) => fold([d.name, ...d.aliases].join(" ")).split(/[^\p{L}]+/u).some((x) => exclWord(x) === w);

/** A dish that fits instead: same course, vegetarian, on the Jain menu where asked, nothing excluded, closest in kind and price. */
function fittingDish(d: Dish, jain: boolean, excl: string[]): { id: string; prep: "jain" | null } | null {
  const words = fold(d.name).split(/\s+/);
  let best: { id: string; score: number } | null = null;
  for (const x of MENU) {
    if (!x.available || x.alcohol || x.id === d.id || x.course !== d.course || x.veg !== "yes") continue;
    if (jain && !jainOk(x)) continue;
    if (excl.some((w) => nameHas(x, w))) continue;
    const shared = fold(x.name).split(/\s+/).filter((w) => words.includes(w) && w.length > 2).length;
    const score = (x.role === d.role ? 3 : 0) + (x.ingredient === d.ingredient ? 2 : 0) + shared - Math.abs(x.price - d.price) / 100;
    if (!best || score > best.score) best = { id: x.id, score };
  }
  return best ? { id: best.id, prep: null } : null;
}

/** Checks a line against what it was asked to respect. Run again whenever its dish changes. */
export function fitDiet(i: ItemMatch): ItemMatch {
  const diet = i.diet;
  if (!diet || !i.dishId) return { ...i, prep: null, conflict: null };
  const d = DISH_BY_ID[i.dishId];
  const note = exclusionNote(diet.excl);
  const hits = diet.excl.filter((w) => nameHas(d, w));
  if (i.kept) return { ...i, prep: null, note: hits.length ? null : i.note ?? note, conflict: null };
  if (diet.jain) {
    // A dish already on the Jain menu is ordered as it is. A regular dish with a listed Jain version becomes
    // that dish, with its own name and price. Nothing else is made Jain by a request.
    if (jainOk(d) && !hits.length) return { ...i, prep: null, note, conflict: null };
    const jv = jainVersion(d);
    const jvHits = jv ? diet.excl.filter((w) => nameHas(jv, w)) : [];
    if (jv && jv.available && !jvHits.length) return { ...i, dishId: jv.id, options: [jv.id], phrase: jv.name, prep: null, note, conflict: null };
    const alt = fittingDish(jv ?? d, true, diet.excl);
    const why = jv && !jv.available ? `${jv.name} is sold out right now.`
      : d.veg !== "yes" ? `${d.name} isn't vegetarian, so it isn't on the Jain menu.`
      : hits.length ? `${d.name} has ${listWords(hits)}.`
      : d.jain === "unknown" ? `The kitchen hasn't said whether ${d.name} suits a Jain diner.`
      : `${d.name} isn't on the Jain menu.`;
    const keepLabel = diet.jain === "party" ? "Not for a Jain diner" : d.jain === "unknown" && d.veg === "yes" ? "Ask staff to check" : `Regular ${d.name}`;
    // A sold-out Jain version is never swapped for the regular dish: the regular one is a choice they make.
    return { ...i, prep: null, note, conflict: { kind: "jain", text: why, alt: alt?.id ?? null, altPrep: null, keepLabel } };
  }
  if (diet.vegOnly && d.veg !== "yes") {
    const alt = fittingDish(d, false, diet.excl);
    return { ...i, prep: null, note, conflict: { kind: "veg", text: `You said everyone eats veg. ${d.name} has ${d.ingredient}.`, alt: alt?.id ?? null, altPrep: null, keepLabel: "Someone eats non-veg" } };
  }
  if (hits.length) {
    const alt = fittingDish(d, false, diet.excl);
    return { ...i, prep: null, note, conflict: { kind: "exclude", text: `${d.name} is made with ${listWords(hits)}.`, alt: alt?.id ?? null, altPrep: null, keepLabel: "Keep it as served" } };
  }
  return { ...i, prep: null, note, conflict: null };
}

const norm = (text: string) => ` ${fold(text).replace(/[^\p{L}\p{N}₹ ]+/gu, " ").replace(/\s+/g, " ")} `;

/**
 * Ties the request's diet words to its dishes. "1 Paneer Butter Masala, Jain" and "Jain sev puri" mark that
 * dish; "both Jain" or "2 Jain" is about the people, read from the table's party. "No onion or garlic" goes
 * with the dish it follows, or with every dish when said before any. A table that is all Jain or all veg has
 * every dish checked.
 */
export function readDiet(items0: ItemMatch[], text: string, party: Party | null): ItemMatch[] {
  if (!items0.length) return items0;
  const t = norm(text);
  // "Two Paneer Butter Masala, one regular and one Jain": two lines of one count each, the Jain one its own dish.
  const { items, jainSplit, regularSplit } = splitMixed(items0, t);
  const words: { w: string; at: number }[] = [];
  for (let k = 0, at = 0; ; ) {
    const sp = t.indexOf(" ", at + 1);
    if (sp < 0) break;
    const w = t.slice(at + 1, sp);
    if (w) words.push({ w, at });
    at = sp;
    if (++k > 400) break;
  }
  const { named, unknown } = readDishes(text, INDEX);
  const pos = items.map((i) => i.at ?? (i.dishId ? named.find((n) => n.dishId === i.dishId)?.at : unknown.find((u) => fold(u.phrase) === fold(i.phrase))?.at) ?? null);
  const before = (at: number) => {
    let k = -1;
    pos.forEach((p, n) => { if (p !== null && p < at && (k < 0 || p > pos[k]!)) k = n; });
    return k;
  };
  const after = (at: number) => {
    let k = -1;
    pos.forEach((p, n) => { if (p !== null && p > at && (k < 0 || p < pos[k]!)) k = n; });
    return k;
  };
  // Only a table that said how many they are, or "all Jain", is all Jain: "1 Jain sev puri" alone is a dish.
  const { jainAll, vegOnly } = partyFlags(party);
  const asked = new Set<number>();
  words.forEach(({ w, at }, k) => {
    if (w !== "jain") return;
    const next = words[k + 1];
    const startsDish = next ? pos.findIndex((p) => p === next.at) : -1;
    if (startsDish >= 0) return void asked.add(startsDish);
    if ((words[k - 1] && PARTY_BEFORE.test(words[k - 1].w)) || (next && PARTY_AFTER.test(next.w))) return;
    if (items.length === 1) return void asked.add(0);
    const b = before(at);
    if (b >= 0) asked.add(b);
    else if (after(at) >= 0) asked.add(after(at));
  });
  items.forEach((i, n) => { if (/\bjain\b/.test(fold(i.phrase))) asked.add(n); });
  regularSplit.forEach((n) => asked.delete(n));
  jainSplit.forEach((n) => asked.add(n));
  // Exclusions: each "no …" run, tied to a dish.
  const excl = new Map<number, Set<string>>();
  const all = new Set<string>();
  for (let k = 0; k < words.length; k++) {
    if (!NO.test(words[k].w)) continue;
    const found: string[] = [];
    let j = k + 1;
    for (; j < words.length; j++) {
      const e = exclWord(words[j].w);
      if (e) found.push(e);
      else if (!LINK.test(words[j].w)) break;
    }
    if (!found.length) continue;
    const at = words[k].at;
    const targets = asked.size ? [...asked] : jainAll ? items.map((_, n) => n) : (() => {
      const b = before(at);
      return b >= 0 ? [b] : items.length === 1 ? [0] : [];
    })();
    if (!targets.length) found.forEach((f) => all.add(f));
    for (const n of targets) {
      const set = excl.get(n) ?? new Set<string>();
      found.forEach((f) => set.add(f));
      excl.set(n, set);
    }
    k = j - 1;
  }
  const ORDER = ["onion", "garlic", "ginger", "potato"];
  return items.map((i, n) => {
    const ex = [...new Set([...(excl.get(n) ?? []), ...all])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    const diet: Diet = { jain: jainAll ? "party" : asked.has(n) ? "asked" : null, excl: ex, vegOnly };
    if (!diet.jain && !ex.length && !vegOnly) return { ...i, diet: undefined, prep: null, note: null, conflict: null };
    return fitDiet({ ...i, diet });
  });
}

const REGULAR_WORD = "(?:regular|normal|plain|simple|sada|non[- ]?jain|usual)";
const COUNT_WORD = "(\\d{1,2}|one|two|three|four|ek|do|teen|char|chaar)";
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3, char: 4, chaar: 4 };
const countOf = (w: string) => (/^\d+$/.test(w) ? Number(w) : COUNT[w] ?? NaN);

/**
 * Splits a dish asked for as some regular and some Jain ("two PBM, one regular and one Jain") into two lines,
 * only when the counts add up to what was asked. The words about each part stay with that part.
 */
function splitMixed(items: ItemMatch[], t: string): { items: ItemMatch[]; jainSplit: number[]; regularSplit: number[] } {
  const out: ItemMatch[] = [];
  const jainSplit: number[] = [];
  const regularSplit: number[] = [];
  const reg = new RegExp(`\\b${COUNT_WORD}\\s+${REGULAR_WORD}\\b`);
  const jn = new RegExp(`\\b${COUNT_WORD}\\s+jain\\b`);
  items.forEach((i, n) => {
    const next = items.slice(n + 1).map((x) => x.at).find((a) => typeof a === "number" && a > (i.at ?? -1));
    const span = t.slice(i.at ?? 0, next ?? t.length);
    const r = span.match(reg);
    const j = span.match(jn);
    const nr = r ? countOf(r[1]) : NaN;
    const nj = j ? countOf(j[1]) : NaN;
    if (i.dishId && i.qty >= 2 && nr > 0 && nj > 0 && nr + nj === i.qty) {
      regularSplit.push(out.length);
      out.push({ ...i, qty: nr, explicitQty: true });
      jainSplit.push(out.length);
      out.push({ ...i, qty: nj, explicitQty: true });
    } else out.push(i);
  });
  return { items: out, jainSplit, regularSplit };
}

const partyFlags = (party: Party | null) => {
  const r = tableRules(party);
  return { jainAll: r.jain, vegOnly: r.veg };
};


/**
 * The table's party changed (a correction, "Someone eats non-veg"): every line is checked again. A Jain request
 * already on a line is never dropped because the party changed; it stays as asked.
 */
export function applyParty(items: ItemMatch[], party: Party | null): ItemMatch[] {
  const { jainAll, vegOnly } = partyFlags(party);
  return items.map((i) => {
    const was = i.diet ?? { jain: null, excl: [], vegOnly: false };
    const diet: Diet = { jain: jainAll ? "party" : was.jain ? "asked" : null, excl: was.excl, vegOnly };
    if (!diet.jain && !diet.excl.length && !vegOnly) return i.diet ? { ...i, diet: undefined, prep: null, note: i.kept ? i.note : null, conflict: null } : i;
    return fitDiet({ ...i, diet });
  });
}

/** Diet words in a follow-up ("make the paneer Jain", "no garlic in the dal") add to what the lines already carry. */
export function mergeDiet(items: ItemMatch[], text: string, party: Party | null): ItemMatch[] {
  if (!/\bjain\b/.test(fold(text)) && !norm(text).split(" ").some((w, k, a) => NO.test(a[k - 1] ?? "") && exclWord(w))) return applyParty(items, party);
  const read = readDiet(items.map((i) => ({ ...i, at: undefined, diet: undefined, kept: false })), text, party);
  return applyParty(items.map((i, n) => {
    const d = read[n].diet;
    if (!d || (!d.jain && !d.excl.length)) return i;
    const was = i.diet ?? { jain: null, excl: [], vegOnly: false };
    return { ...i, kept: false, diet: { jain: was.jain ?? (d.jain ? "asked" : null), excl: [...new Set([...was.excl, ...d.excl])], vegOnly: was.vegOnly } };
  }), party);
}

/** "We already ordered the starters with our server": only these words mark earlier plates as ordered. */
export function placedClaim(text: string): { claimed: boolean; course: "starters" | "mains" | "all" | null } {
  const t = fold(text);
  const claimed = /\b(already|pehle(?: hi)?|abhi)\b[^.;!?]*\b(ordered|order kiya|order kar (?:diya|chuke)|placed|told|bata (?:diya|chuke))\b/.test(t) || /\bordered\b[^.;!?]*\bwith (?:our|the|your) (?:server|waiter|captain)\b/.test(t);
  if (!claimed) return { claimed, course: null };
  const sentence = t.split(/[.;!?]/).find((x) => /\b(ordered|placed|order kiya|told|bata)\b/.test(x)) ?? t;
  const starters = /\b(starters?|snacks?|appeti[sz]ers?)\b/.test(sentence);
  const mains = /\b(mains?|main course|curr(?:y|ies)|biryani)\b/.test(sentence);
  const everything = /\b(everything|all of it|sab kuch|whole order|everything so far)\b/.test(sentence);
  return { claimed, course: everything || (starters && mains) ? "all" : starters ? "starters" : mains ? "mains" : null };
}

/** Lines that will be added: settled dishes, with missing ones swapped or skipped, and nothing held for a conflict. */
export const settledItems = (items: ItemMatch[]) => items.filter((i) => i.dishId && !i.skipped && !i.conflict);
/** True while any line still needs the diner: a missing dish, a choice not made or a dish that doesn't fit what they said. */
export const unsettled = (items: ItemMatch[]) => items.some((i) => !i.skipped && ((!i.dishId && (i.missing || i.options.length > 0)) || Boolean(i.conflict)));
export const itemsTotal = (items: ItemMatch[]) => settledItems(items).reduce((t, i) => t + (DISH_BY_ID[i.dishId!]?.price ?? 0) * i.qty, 0);

/** "Use Paneer Butter Masala" on a missing line. */
export const useAlternative = (items: ItemMatch[], n: number): ItemMatch[] =>
  items.map((x, k) => (k === n && x.alt ? fitDiet({ ...x, dishId: x.alt, insteadOf: x.phrase, missing: false, options: [x.alt], kept: false }) : x));
export const skipItem = (items: ItemMatch[], n: number): ItemMatch[] => items.map((x, k) => (k === n ? { ...x, skipped: true } : x));
export const pickOption = (items: ItemMatch[], n: number, id: string): ItemMatch[] =>
  items.map((x, k) => (k === n ? fitDiet({ ...x, dishId: id, missing: false, kept: false }) : x));
/** The dish offered for a conflict, in place of the one that didn't fit. Its count and who it's for stay. */
export const useFitting = (items: ItemMatch[], n: number): ItemMatch[] =>
  items.map((x, k) => (k === n && x.conflict?.alt ? fitDiet({ ...x, dishId: x.conflict.alt, insteadOf: DISH_BY_ID[x.dishId!].name, options: [x.conflict.alt], kept: false }) : x));
/** Keep the dish as served after a conflict. An unclear Jain dish goes to staff with the request on it. */
export const keepAsServed = (items: ItemMatch[], n: number): ItemMatch[] =>
  items.map((x, k) => {
    if (k !== n || !x.conflict) return x;
    const d = DISH_BY_ID[x.dishId!];
    if (x.conflict.kind === "jain" && d.jain === "unknown" && d.veg === "yes") return { ...x, kept: true, conflict: null, prep: null, note: ["Jain requested, staff to check", x.note].filter(Boolean).join(" · ") };
    return fitDiet({ ...x, kept: true });
  });

/** Words that ask for dishes rather than ideas: a count, an order word, a Jain or "no garlic" ask, or a change. */
const ORDER_WORDS = /\b(add|order|want|we'?ll have|i'?ll have|get us|give us|please|chahiye|de do|dedo|lao|lena|replace|swap|change|instead|keep|ordered|jain|without|no onion|no garlic|bina)\b/;
export function asksForItems(text: string, hasProposal = false): boolean {
  const t = fold(text);
  const items = readOrderItems(text);
  if (hasProposal && (CHANGE.test(t) || /\b(keep|only|make it)\b/.test(t))) return true;
  if (!items.length) return false;
  // "Gulab jamun or rasmalai for four?" is a choice between dishes, not an order for four of the first one.
  if (items.length >= 2 && /\b(or|ya|vs|versus|which|kaunsa|better)\b/.test(t) && !ORDER_WORDS.test(t)) return false;
  return items.some((i) => i.explicitQty) || ORDER_WORDS.test(t);
}

/**
 * Dishes that fit a table rule in place of one that doesn't: the listed Jain version first when there is one,
 * then the closest dishes of the same course. Only what the menu offers right now.
 */
export function eligibleSwaps(dishId: string, rule: "jain" | "veg", n = 2): string[] {
  const d = DISH_BY_ID[dishId];
  if (!d) return [];
  const out: string[] = [];
  const jv = rule === "jain" ? jainVersion(d) : null;
  if (jv && jv.id !== d.id && jv.available) out.push(jv.id);
  const pool = MENU.filter((x) => x.available && !x.alcohol && x.id !== d.id && !out.includes(x.id) && x.course === d.course && x.veg === "yes" && (rule !== "jain" || jainOk(x)));
  const words = fold(d.name).split(/\s+/);
  const score = (x: Dish) => (x.role === d.role ? 3 : 0) + (x.ingredient === d.ingredient ? 2 : 0) + fold(x.name).split(/\s+/).filter((w) => w.length > 2 && words.includes(w)).length - Math.abs(x.price - d.price) / 100;
  for (const x of pool.sort((a, b) => score(b) - score(a))) {
    if (out.length >= n) break;
    out.push(x.id);
  }
  return out;
}
