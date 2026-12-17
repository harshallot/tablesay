// The table's draft order, shortlist, swipe reactions and rounds. One store, saved on this phone only.
// Nothing here is a kitchen ticket: the server confirms the real order at the table.
import { useSyncExternalStore } from "react";
import { DISH_BY_ID, RESTAURANT } from "../data/menu";
import { migrateLines } from "../data/legacy";
import { EMPTY_PARTY, type Party } from "./party";

export type Prep = "jain" | "vegan";
export interface DraftLine { key: string; dishId: string; qty: number; who: string | null; round: string | null; prep?: Prep | null }
export interface BarLine { key: string; dishId: string; who: string | null }
export interface Reaction { session: string; participant: string; dishId: string; round: number; value: "like" | "pass"; at: number }
export interface Round { id: string; title: string; course: string; at: number; adds: { dishId: string; qty: number; prep?: Prep | null }[] }

export interface TableState {
  v: 1;
  table: string;
  session: string;
  lines: DraftLine[];
  bar: BarLine[];
  shortlist: string[];
  reactions: Reaction[];
  deckRound: number;
  rounds: Round[];
  names: string[];
  party: Party;
  review: string[]; // saved items that no longer match today's menu
}

const fresh = (table: string = RESTAURANT.defaultTable): TableState => ({
  v: 1,
  table,
  session: Math.random().toString(36).slice(2, 10),
  lines: [],
  bar: [],
  shortlist: [],
  reactions: [],
  deckRound: 1,
  rounds: [],
  names: [],
  party: EMPTY_PARTY,
  review: [],
});

export const SERVER_TABLE: TableState = { ...fresh(), session: "server" };
let state: TableState = SERVER_TABLE;
let hydrated = false;
const subs = new Set<() => void>();
const history: { label: string; state: TableState }[] = [];
let undoTick = 0;

const keyFor = (table: string) => `${RESTAURANT.storagePrefix}:table:${table}`;
const USUAL_KEY = `${RESTAURANT.storagePrefix}:usual`;
const LEGACY_USUAL_KEY = "kesar-lantern-usual";

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (typeof window === "undefined") return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(keyFor(state.table), JSON.stringify(state));
    } catch {
      /* private mode or full storage: the draft still works for this visit */
    }
  }, 150);
}

function commit(next: TableState, undoLabel?: string) {
  if (undoLabel) {
    history.push({ label: undoLabel, state });
    if (history.length > 30) history.shift();
    undoTick++;
  }
  state = next;
  persist();
  subs.forEach((f) => f());
}

const known = (id: string) => Boolean(DISH_BY_ID[id]);
const newKey = () => Math.random().toString(36).slice(2, 9);

/** Read the saved draft once, on the client, after the first paint. */
export function hydrateTable(table = RESTAURANT.defaultTable) {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  let next = fresh(table);
  try {
    const raw = localStorage.getItem(keyFor(table));
    if (raw) {
      const saved = JSON.parse(raw) as Partial<TableState>;
      if (saved && saved.v === 1) {
        const food = migrateLines((saved.lines ?? []).filter((l) => l && typeof l.qty === "number" && l.qty > 0), known);
        const bar = migrateLines(saved.bar ?? [], (id) => known(id) && DISH_BY_ID[id].alcohol);
        next = {
          ...next,
          ...saved,
          party: { ...EMPTY_PARTY, ...(saved.party ?? {}) },
          lines: food.lines,
          bar: bar.lines,
          shortlist: (saved.shortlist ?? []).filter(known),
          reactions: (saved.reactions ?? []).filter((r) => known(r.dishId)),
          review: [...new Set([...(saved.review ?? []), ...food.review, ...bar.review])],
        } as TableState;
      }
    }
  } catch {
    /* a broken save starts a fresh table */
  }
  state = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const getTable = () => state;
export function useTable(): TableState {
  return useSyncExternalStore(subscribe, getTable, () => SERVER_TABLE);
}
export function useUndo(): { label: string | null; tick: number } {
  const tick = useSyncExternalStore(subscribe, () => undoTick, () => 0);
  return { label: history.length ? history[history.length - 1].label : null, tick };
}

export function undo(): string | null {
  const last = history.pop();
  if (!last) return null;
  state = last.state;
  undoTick++;
  persist();
  subs.forEach((f) => f());
  return last.label;
}

// ---------- food ----------

/** Plus on a row: one more plate of this dish in the draft. Never adds alcohol: drinks with alcohol go to the bar tally. */
/** The kitchen's own words for a Jain or vegan preparation of this dish, or null when there is none to ask for. */
export function prepNote(dishId: string, prep: Prep | null | undefined): string | null {
  const d = DISH_BY_ID[dishId];
  if (!d || !prep) return null;
  const change = prep === "jain" ? d.jainChange : d.veganChange;
  return change ? `${prep === "jain" ? "Jain" : "Vegan"}: ${change}` : `${prep === "jain" ? "Jain" : "Vegan"} preparation`;
}
const samePrep = (a: Prep | null | undefined, b: Prep | null | undefined) => (a ?? null) === (b ?? null);

export function addDish(dishId: string, qty = 1, who: string | null = null, prep: Prep | null = null): boolean {
  const d = DISH_BY_ID[dishId];
  if (!d || !d.available || qty <= 0) return false;
  if (d.alcohol) return addBar(dishId, who);
  const s = state;
  const existing = s.lines.find((l) => l.dishId === dishId && l.who === who && samePrep(l.prep, prep));
  const lines = existing
    ? s.lines.map((l) => (l === existing ? { ...l, qty: l.qty + qty } : l))
    : [...s.lines, { key: newKey(), dishId, qty, who, round: null, ...(prep ? { prep } : {}) }];
  commit({ ...s, lines }, `Added ${d.name}${prep ? ` (${prep === "jain" ? "Jain" : "vegan"})` : ""}`);
  return true;
}

export function setLineQty(key: string, qty: number) {
  const s = state;
  const line = s.lines.find((l) => l.key === key);
  if (!line) return;
  const name = DISH_BY_ID[line.dishId]?.name ?? "item";
  const lines = qty <= 0 ? s.lines.filter((l) => l.key !== key) : s.lines.map((l) => (l.key === key ? { ...l, qty } : l));
  commit({ ...s, lines }, qty <= 0 ? `Removed ${name}` : `Changed ${name}`);
}

export function setLineWho(key: string, who: string | null) {
  const s = state;
  commit({ ...s, lines: s.lines.map((l) => (l.key === key ? { ...l, who } : l)) });
}

/**
 * Adds a reviewed round in one step. The same round can't be added twice, and earlier rounds stay.
 * Returns false when it was already added.
 */
export function addRound(id: string, title: string, course: string, adds: { dishId: string; qty: number; who?: string | null; prep?: Prep | null }[]): boolean {
  const s = state;
  if (s.rounds.some((r) => r.id === id)) return false;
  const clean = adds.filter((a) => DISH_BY_ID[a.dishId] && !DISH_BY_ID[a.dishId].alcohol && a.qty > 0);
  if (!clean.length) return false;
  let lines = [...s.lines];
  for (const a of clean) {
    const who = a.who ?? null;
    const prep = a.prep ?? null;
    const same = lines.find((l) => l.dishId === a.dishId && l.who === who && samePrep(l.prep, prep));
    lines = same
      ? lines.map((l) => (l === same ? { ...l, qty: l.qty + a.qty } : l))
      : [...lines, { key: newKey(), dishId: a.dishId, qty: a.qty, who, round: id, ...(prep ? { prep } : {}) }];
  }
  const adds2 = clean.map(({ dishId, qty, prep }) => (prep ? { dishId, qty, prep } : { dishId, qty }));
  commit({ ...s, lines, rounds: [...s.rounds, { id, title, course, at: Date.now(), adds: adds2 }] }, `Added ${title}`);
  return true;
}

export const roundAdded = (id: string) => state.rounds.some((r) => r.id === id);

// ---------- bar ----------

/** A drink with alcohol goes only to the drinkers-only tally, one line per glass or bottle. */
export function addBar(dishId: string, who: string | null = null): boolean {
  const d = DISH_BY_ID[dishId];
  if (!d || !d.alcohol || !d.available) return false;
  const s = state;
  commit({ ...s, bar: [...s.bar, { key: newKey(), dishId, who }] }, `Added ${d.name} to the bar tally`);
  return true;
}
export function assignBar(key: string, who: string | null) {
  const s = state;
  commit({ ...s, bar: s.bar.map((b) => (b.key === key ? { ...b, who } : b)) });
}
export function removeBar(key: string) {
  const s = state;
  commit({ ...s, bar: s.bar.filter((b) => b.key !== key) }, "Removed a drink");
}

// ---------- shortlist and swipes ----------

export function toggleShortlist(dishId: string) {
  const s = state;
  const on = s.shortlist.includes(dishId);
  commit({ ...s, shortlist: on ? s.shortlist.filter((x) => x !== dishId) : [...s.shortlist, dishId] }, on ? `Unsaved ${DISH_BY_ID[dishId]?.name}` : `Saved ${DISH_BY_ID[dishId]?.name}`);
}

/** A swipe. Right shortlists, left passes for this round only. Never touches the order. No network. */
export function react(dishId: string, value: "like" | "pass", participant = "me") {
  const s = state;
  const r: Reaction = { session: s.session, participant, dishId, round: s.deckRound, value, at: Date.now() };
  const shortlist = value === "like" && !s.shortlist.includes(dishId) ? [...s.shortlist, dishId] : s.shortlist;
  commit({ ...s, reactions: [...s.reactions, r], shortlist }, value === "like" ? "Liked" : "Passed");
}

/** Undo the last swipe: the same card comes back and a like leaves the shortlist again. */
export function undoReaction(): Reaction | null {
  const s = state;
  const last = s.reactions.filter((r) => r.round === s.deckRound).at(-1);
  if (!last) return null;
  const before = s.reactions.filter((r) => r !== last);
  const stillLiked = before.some((r) => r.dishId === last.dishId && r.value === "like");
  const shortlist = last.value === "like" && !stillLiked ? s.shortlist.filter((x) => x !== last.dishId) : s.shortlist;
  commit({ ...s, reactions: before, shortlist });
  return last;
}

/** Passes only last for one deck round. */
export function nextDeckRound() {
  const s = state;
  commit({ ...s, deckRound: s.deckRound + 1 });
}

export function roundReactions(s: TableState = state) {
  return s.reactions.filter((r) => r.round === s.deckRound && r.session === s.session);
}

// ---------- party and names ----------

export function setParty(party: Party) {
  commit({ ...state, party });
}
export function setNames(names: string[]) {
  commit({ ...state, names: [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20) });
}
export function addName(name: string) {
  const n = name.trim();
  if (!n) return;
  const cap = n[0].toUpperCase() + n.slice(1);
  if (!state.names.some((x) => x.toLowerCase() === cap.toLowerCase())) setNames([...state.names, cap]);
}
export function clearReview() {
  commit({ ...state, review: [] });
}

export function clearOrder() {
  commit({ ...state, lines: [], bar: [], rounds: [] }, "Cleared the order");
}

/** Anything the last group left on this phone: dishes, drinks, saved ideas, swipes, names or who's eating. */
export function tableInUse(s: TableState = state) {
  return Boolean(
    s.lines.length || s.bar.length || s.shortlist.length || s.reactions.length || s.rounds.length || s.names.length ||
      JSON.stringify(s.party) !== JSON.stringify(EMPTY_PARTY),
  );
}

/** For the next group at this table: empties everything saved for it. "Our usual" stays, and Undo brings it back. */
export function startNewTable() {
  commit(fresh(state.table), "Started a new table");
}

// ---------- totals ----------

export function foodTotal(s: TableState = state) {
  return s.lines.reduce((t, l) => t + (DISH_BY_ID[l.dishId]?.price ?? 0) * l.qty, 0);
}
export function barTotal(s: TableState = state) {
  return s.bar.reduce((t, b) => t + (DISH_BY_ID[b.dishId]?.price ?? 0), 0);
}
export const plateCount = (s: TableState = state) => s.lines.reduce((t, l) => t + l.qty, 0) + s.bar.length;

// ---------- our usual ----------

export interface Usual { lines: { dishId: string; qty: number; prep?: Prep | null }[]; at: number }

/** Saves the food only. Drinks with alcohol are never saved into a usual. */
export function saveUsual(): number {
  // Jain and vegan preparations stay separate lines, so a reorder asks the kitchen for the same thing.
  const merged = new Map<string, { dishId: string; qty: number; prep?: Prep }>();
  for (const l of state.lines) {
    if (DISH_BY_ID[l.dishId]?.alcohol) continue;
    const k = `${l.dishId}|${l.prep ?? ""}`;
    const m = merged.get(k);
    if (m) m.qty += l.qty;
    else merged.set(k, l.prep ? { dishId: l.dishId, qty: l.qty, prep: l.prep } : { dishId: l.dishId, qty: l.qty });
  }
  const usual: Usual = { lines: [...merged.values()], at: Date.now() };
  try {
    localStorage.setItem(USUAL_KEY, JSON.stringify(usual));
  } catch {
    return 0;
  }
  return usual.lines.length;
}

export function readUsual(): { usual: Usual | null; review: string[] } {
  try {
    const raw = localStorage.getItem(USUAL_KEY);
    if (raw) {
      const u = JSON.parse(raw) as Usual;
      const m = migrateLines(u.lines ?? [], (id) => known(id) && !DISH_BY_ID[id].alcohol);
      return { usual: { ...u, lines: m.lines }, review: m.review };
    }
    const legacy = localStorage.getItem(LEGACY_USUAL_KEY);
    if (legacy) {
      const old = JSON.parse(legacy);
      const lines: { dishId: string; qty: number }[] = Array.isArray(old) ? old : old?.lines ?? [];
      const m = migrateLines(lines.filter((l) => l && typeof l.dishId === "string"), (id) => known(id) && !DISH_BY_ID[id].alcohol);
      return { usual: m.lines.length ? { lines: m.lines, at: 0 } : null, review: m.review };
    }
  } catch {
    /* ignore a broken save */
  }
  return { usual: null, review: [] };
}

/** Restores the usual as a round, so tapping twice can't double it. */
export function restoreUsual(): { added: boolean; review: string[] } {
  const { usual, review } = readUsual();
  if (!usual || !usual.lines.length) return { added: false, review };
  const added = addRound(`usual-${usual.at}-${state.session}`, "our usual", "usual", usual.lines.filter((l) => DISH_BY_ID[l.dishId].available));
  if (review.length) commit({ ...state, review: [...new Set([...state.review, ...review])] });
  return { added, review };
}

/** Test hook: start from a clean table with no storage. */
export function __resetTable() {
  state = fresh();
  history.length = 0;
  hydrated = false;
}
