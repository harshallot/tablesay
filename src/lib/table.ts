// The table's draft order, shortlist, swipe reactions and rounds. One store, saved on this phone only.
// Nothing here is a kitchen ticket: the server confirms the real order at the table.
import { useSyncExternalStore } from "react";
import { DISH_BY_ID, RESTAURANT } from "../data/menu";
import { migrateLines } from "../data/legacy";
import { EMPTY_PARTY, type Party } from "./party";
import type { ItemMatch } from "./orderText";

export type Prep = "jain" | "vegan";
/** `note` is what the diner asked the kitchen for in their own words ("No onion or garlic"). Staff confirm it. */
export interface DraftLine { key: string; dishId: string; qty: number; who: string | null; round: string | null; prep?: Prep | null; note?: string | null }
export interface BarLine { key: string; dishId: string; who: string | null }
export interface Reaction { session: string; participant: string; dishId: string; round: number; value: "like" | "pass"; at: number }
export type RoundAdd = { dishId: string; qty: number; prep?: Prep | null; note?: string | null };
/** One saved round. `prev` is the round as it stood before its last update, so that update can be undone on its own. */
export interface Round { id: string; title: string; course: string; at: number; adds: RoundAdd[]; prev?: RoundAdd[] }

/**
 * The one editable proposal for this table and meal: dishes someone named, typed or spoken, not yet added.
 * Ask on the home screen and "Change these dishes" in the planner both edit this same list.
 */
export interface Proposal { id: string; meal: string; from: string; items: ItemMatch[]; placedCourse?: "starters" | "mains" | "all" | null }

export interface TableState {
  v: 1;
  /** Goes up by one with every saved change, in any tab. A tab holding an older number re-reads before it writes. */
  rev: number;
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
  /** When a diner last did something on this table (an add, an edit, a choice). Never set by renders or focus. */
  lastActionAt: number | null;
  /** Suggestions this table said no to this session ("dessert", "mains"). They aren't offered again. */
  declined: string[];
  /** Plates the table told us they already ordered with their server, by line identity. Never set by time. */
  placed: Record<string, number>;
  proposal: Proposal | null;
}

let clock = () => Date.now();
/** The time used for every timestamp the table keeps. Tests swap it for a fake clock. */
export const now = () => clock();
/** Test hook. */
export function __setClock(f: (() => number) | null) {
  clock = f ?? (() => Date.now());
}

const fresh = (table: string = RESTAURANT.defaultTable, rev = 0): TableState => ({
  v: 1,
  rev,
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
  lastActionAt: null,
  declined: [],
  placed: {},
  proposal: null,
});

export const SERVER_TABLE: TableState = { ...fresh(), session: "server" };
let state: TableState = SERVER_TABLE;
let hydrated = false;
const subs = new Set<() => void>();
/** Each step keeps the table before and after it, so Undo can take back that one step from the latest order. */
const history: { label: string; before: TableState; after: TableState }[] = [];
let undoTick = 0;

const keyFor = (table: string) => `${RESTAURANT.storagePrefix}:table:${table}`;
const USUAL_KEY = `${RESTAURANT.storagePrefix}:usual`;
const LEGACY_USUAL_KEY = "kesar-lantern-usual";

/** Saved at once, never on a timer: another tab reads the latest order before it writes. */
function persist() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(keyFor(state.table), JSON.stringify(state));
  } catch {
    /* private mode or full storage: the draft still works for this visit */
  }
}

/**
 * The latest saved order for this table. Every change starts here, so two tabs on one table never write over
 * each other: a tab that is behind takes the newer order (or the new meal) first, then applies its own step.
 */
function current(): TableState {
  if (!hydrated || typeof window === "undefined") return state;
  const saved = readStored(state.table);
  if (saved && (saved.rev !== state.rev || saved.session !== state.session)) state = saved;
  return state;
}

function commit(next: TableState, undoLabel?: string) {
  const before = state;
  state = { ...next, rev: before.rev + 1, lastActionAt: now() };
  if (undoLabel) {
    history.push({ label: undoLabel, before, after: state });
    if (history.length > 30) history.shift();
    undoTick++;
  }
  persist();
  subs.forEach((f) => f());
}

const known = (id: string) => Boolean(DISH_BY_ID[id]);
const newKey = () => Math.random().toString(36).slice(2, 9);

/** The saved table, cleaned against today's menu, or null when there is none or it can't be read. */
function readStored(table: string): TableState | null {
  try {
    const raw = localStorage.getItem(keyFor(table));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<TableState>;
    if (!saved || saved.v !== 1) return null;
    const food = migrateLines((saved.lines ?? []).filter((l) => l && typeof l.qty === "number" && l.qty > 0), known);
    const bar = migrateLines(saved.bar ?? [], (id) => known(id) && DISH_BY_ID[id].alcohol);
    const base = fresh(table);
    return {
      ...base,
      ...saved,
      rev: typeof saved.rev === "number" ? saved.rev : 0,
      party: { ...EMPTY_PARTY, ...(saved.party ?? {}) },
      lines: food.lines,
      bar: bar.lines,
      shortlist: (saved.shortlist ?? []).filter(known),
      reactions: (saved.reactions ?? []).filter((r) => known(r.dishId)),
      review: [...new Set([...(saved.review ?? []), ...food.review, ...bar.review])],
      lastActionAt: typeof saved.lastActionAt === "number" ? saved.lastActionAt : null,
      declined: Array.isArray(saved.declined) ? saved.declined.filter((x): x is string => typeof x === "string") : [],
      placed: saved.placed && typeof saved.placed === "object" ? saved.placed : {},
      proposal: saved.proposal && saved.proposal.meal === saved.session ? saved.proposal : null,
    } as TableState;
  } catch {
    return null; /* a broken save starts a fresh table */
  }
}

/** Read the saved draft once, on the client, after the first paint. Later changes from other tabs arrive by event. */
export function hydrateTable(table: string = RESTAURANT.defaultTable) {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  state = readStored(table) ?? fresh(table);
  if (typeof window.addEventListener === "function") {
    window.addEventListener("storage", (e) => {
      if (e.key !== keyFor(state.table)) return;
      const before = state;
      current();
      if (state !== before) subs.forEach((f) => f());
    });
  }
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

/** Which plates a line holds, for matching the same food across tabs: dish, who, preparation and note. */
export const lineId = (l: { dishId: string; who?: string | null; prep?: Prep | null; note?: string | null }) =>
  `${l.dishId}|${l.who ?? ""}|${l.prep ?? ""}|${l.note ?? ""}`;
const qtyById = (lines: DraftLine[]) => {
  const m = new Map<string, number>();
  for (const l of lines) m.set(lineId(l), (m.get(lineId(l)) ?? 0) + l.qty);
  return m;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Takes one step back out of the latest order. Only what that step changed is reversed: plates another tab
 * added since stay, and a field someone changed again since is left as they set it.
 */
function revert(cur: TableState, before: TableState, after: TableState): TableState {
  const b = qtyById(before.lines);
  const a = qtyById(after.lines);
  let lines = cur.lines.map((l) => ({ ...l }));
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    let d = (b.get(id) ?? 0) - (a.get(id) ?? 0); // plates to put back (+) or take out (−)
    if (d < 0) {
      for (const l of [...lines].reverse()) {
        if (!d) break;
        if (lineId(l) !== id) continue;
        const take = Math.min(l.qty, -d);
        l.qty -= take;
        d += take;
      }
    } else if (d > 0) {
      const l = lines.find((x) => lineId(x) === id);
      if (l) l.qty += d;
      else {
        const was = before.lines.find((x) => lineId(x) === id)!;
        lines.push({ ...was, key: lines.some((x) => x.key === was.key) ? newKey() : was.key, qty: d });
      }
    }
  }
  lines = lines.filter((l) => l.qty > 0);
  // Rounds by id: one this step added comes out, one it removed comes back, one it changed goes back if untouched since.
  let rounds = cur.rounds.filter((r) => !(after.rounds.some((x) => x.id === r.id) && !before.rounds.some((x) => x.id === r.id)));
  for (const r of before.rounds) {
    const now_ = rounds.find((x) => x.id === r.id);
    const then = after.rounds.find((x) => x.id === r.id);
    if (!then && !now_) rounds = [...rounds, r];
    else if (then && now_ && !same(then, r) && same(now_, then)) rounds = rounds.map((x) => (x.id === r.id ? r : x));
  }
  const next: TableState = { ...cur, lines, rounds };
  for (const k of ["bar", "shortlist", "reactions", "names", "party", "review", "declined", "deckRound", "placed"] as const) {
    if (!same(before[k], after[k]) && same(cur[k], after[k])) (next as unknown as Record<string, unknown>)[k] = before[k];
  }
  return next;
}

export function undo(): string | null {
  const last = history.pop();
  if (!last) return null;
  const cur = current();
  undoTick++;
  let next: TableState | null = null;
  if (last.before.session !== last.after.session) {
    // "New table" undone: the earlier meal comes back only if nobody has started on the new one since.
    if (cur.session === last.after.session && !tableInUse(cur)) next = { ...last.before };
  } else if (cur.session === last.after.session) next = revert(cur, last.before, last.after);
  if (!next) {
    subs.forEach((f) => f());
    return null;
  }
  state = { ...next, rev: cur.rev + 1, lastActionAt: now() };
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
  // The kitchen's words end with a full stop; the screens add their own, so it is dropped here (no "..").
  return change ? `${prep === "jain" ? "Jain" : "Vegan"}: ${change.trim().replace(/[.\s]+$/, "")}` : `${prep === "jain" ? "Jain" : "Vegan"} preparation`;
}

/** Everything asked of the kitchen for one line, in one sentence with no trailing full stop. Null when nothing was. */
export function lineRequest(l: { dishId: string; prep?: Prep | null; note?: string | null }): string | null {
  const parts = [l.prep ? `${l.prep === "jain" ? "Jain" : "Vegan"} preparation requested` : "", l.note ? l.note.trim().replace(/[.\s]+$/, "") : ""].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}, pending staff confirmation` : null;
}
const samePrep = (a: Prep | null | undefined, b: Prep | null | undefined) => (a ?? null) === (b ?? null);

// ---------- one add path ----------
// Every add (a row's +, the dish sheet, a planned round, a guided proposal) goes through checkAdd, so the
// same dish, preparation and price rules hold everywhere. A Jain or vegan request on a dish that is only
// changed "on request" stays its own line and is never merged into a regular plate.

export type AddProblem = "unknown" | "unavailable" | "alcohol" | "qty" | "prep" | "price" | "held";
export interface AddRequest { dishId: string; qty: number; prep?: Prep | null; who?: string | null; price?: number; note?: string | null }
export interface CheckedAdd { dishId: string; qty: number; prep: Prep | null; who: string | null; note: string | null }

/** The preparation that goes on the line: a Jain or vegan request only where the kitchen lists that change. */
export function resolvePrep(d: { jain: string; vegan: string }, prep: Prep | null | undefined): Prep | null | "invalid" {
  if (!prep) return null;
  const v = prep === "jain" ? d.jain : d.vegan;
  if (v === "on_request") return prep;
  if (v === "yes") return null; // already Jain or vegan as served: a regular plate is the same food
  return "invalid";
}

/**
 * Checks one add against today's menu. `price` is the price the guest was shown: if the menu has moved
 * since, the add stops so they see the new price first. `held` lists dish ids on hold for an allergy.
 */
export function checkAdd(a: AddRequest, held: readonly string[] = []): { ok: true; line: CheckedAdd } | { ok: false; problem: AddProblem } {
  const d = DISH_BY_ID[a.dishId];
  if (!d) return { ok: false, problem: "unknown" };
  if (!d.available) return { ok: false, problem: "unavailable" };
  if (d.alcohol) return { ok: false, problem: "alcohol" };
  if (!Number.isInteger(a.qty) || a.qty <= 0 || a.qty > 40) return { ok: false, problem: "qty" };
  if (a.price !== undefined && a.price !== d.price) return { ok: false, problem: "price" };
  if (held.includes(d.id)) return { ok: false, problem: "held" };
  const prep = resolvePrep(d, a.prep);
  if (prep === "invalid") return { ok: false, problem: "prep" };
  const note = typeof a.note === "string" && a.note.trim() ? a.note.trim().slice(0, 80) : null;
  return { ok: true, line: { dishId: d.id, qty: a.qty, prep, who: a.who ?? null, note } };
}

const asRoundAdd = ({ dishId, qty, prep, note }: CheckedAdd): RoundAdd => ({ dishId, qty, ...(prep ? { prep } : {}), ...(note ? { note } : {}) });

function mergeInto(lines: DraftLine[], adds: CheckedAdd[], round: string | null): DraftLine[] {
  let out = [...lines];
  for (const a of adds) {
    // A Jain plate, or one with a request, is its own line: never merged into a regular plate of the same dish.
    const match = out.find((l) => lineId(l) === lineId(a));
    out = match
      ? out.map((l) => (l === match ? { ...l, qty: l.qty + a.qty } : l))
      : [...out, { key: newKey(), dishId: a.dishId, qty: a.qty, who: a.who, round, ...(a.prep ? { prep: a.prep } : {}), ...(a.note ? { note: a.note } : {}) }];
  }
  return out;
}

/**
 * Adds several lines as one step with one undo, or nothing at all if any line fails. With an id it is
 * recorded as a round, so a second tap on the same proposal can never add it twice.
 */
export function addLines(
  adds: AddRequest[],
  opts: { id?: string; title?: string; course?: string; held?: readonly string[]; meal?: string } = {},
): { ok: true } | { ok: false; problem: AddProblem | "duplicate" | "empty" | "stale"; dishId?: string } {
  const s = current();
  // A proposal made for an earlier meal (a new table was started, here or in another tab) is never saved.
  if (opts.meal && opts.meal !== s.session) return { ok: false, problem: "stale" };
  // The same confirmed action twice (a double tap, a retry, a second tab) goes in once.
  if (opts.id && s.rounds.some((r) => r.id === opts.id)) return { ok: false, problem: "duplicate" };
  if (!adds.length) return { ok: false, problem: "empty" };
  const checked: CheckedAdd[] = [];
  for (const a of adds) {
    const c = checkAdd(a, opts.held);
    if (!c.ok) return { ok: false, problem: c.problem, dishId: a.dishId };
    checked.push(c.line);
  }
  const lines = mergeInto(s.lines, checked, opts.id ?? null);
  const label = opts.title ?? checked.map((c) => `${DISH_BY_ID[c.dishId].name}${c.prep ? ` (${c.prep === "jain" ? "Jain" : "vegan"})` : ""}`).join(", ");
  const rounds = opts.id
    ? [...s.rounds, { id: opts.id, title: label, course: opts.course ?? "guide", at: now(), adds: checked.map(asRoundAdd) }]
    : s.rounds;
  // Saving the proposal's dishes ends the proposal: it can't be added a second time from another screen.
  const proposal = opts.id && s.proposal?.id === opts.id ? null : s.proposal;
  commit({ ...s, lines, rounds, proposal }, `Added ${label}`);
  return { ok: true };
}

export function addDish(dishId: string, qty = 1, who: string | null = null, prep: Prep | null = null): boolean {
  const d = DISH_BY_ID[dishId];
  if (d?.alcohol) return d.available ? addBar(dishId, who) : false;
  return addLines([{ dishId, qty, who, prep }]).ok;
}

/** A stepper tap: one more or one fewer on the latest order, so a tap in one tab never undoes another tab's change. */
export function stepLine(key: string, by: number) {
  const s = current();
  const line = s.lines.find((l) => l.key === key);
  if (line) setLineQty(key, line.qty + by);
}

export function setLineQty(key: string, qty: number) {
  const s = current();
  const line = s.lines.find((l) => l.key === key);
  if (!line) return;
  const name = DISH_BY_ID[line.dishId]?.name ?? "item";
  const lines = qty <= 0 ? s.lines.filter((l) => l.key !== key) : s.lines.map((l) => (l.key === key ? { ...l, qty } : l));
  commit({ ...s, lines }, qty <= 0 ? `Removed ${name}` : `Changed ${name}`);
}

export function setLineWho(key: string, who: string | null) {
  const s = current();
  commit({ ...s, lines: s.lines.map((l) => (l.key === key ? { ...l, who } : l)) });
}

/**
 * Adds a reviewed round in one step. The same round can't be added twice, and earlier rounds stay.
 * Returns false when it was already added.
 */
export function addRound(id: string, title: string, course: string, adds: { dishId: string; qty: number; who?: string | null; prep?: Prep | null }[]): boolean {
  // Plans may name a dish that has since gone off the menu or a drink with alcohol: leave those out, keep the rest.
  const clean = adds.filter((a) => checkAdd({ ...a, qty: a.qty }).ok);
  return addLines(clean, { id, title, course }).ok;
}

export const roundAdded = (id: string) => state.rounds.some((r) => r.id === id);
export const getRound = (id: string, s: TableState = state) => s.rounds.find((r) => r.id === id) ?? null;
export const roundTotal = (r: { adds: RoundAdd[] }) => r.adds.reduce((t, a) => t + (DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty, 0);
export const roundPlates = (r: { adds: RoundAdd[] }) => r.adds.reduce((t, a) => t + a.qty, 0);

/** Takes a round's plates back out of the draft, from that round's own lines first. */
function subtract(lines: DraftLine[], adds: RoundAdd[], roundId: string): DraftLine[] {
  let out = lines.map((l) => ({ ...l }));
  for (const a of adds) {
    let left = a.qty;
    const order = [...out.filter((l) => l.round === roundId), ...out.filter((l) => l.round !== roundId)];
    for (const l of order) {
      if (!left) break;
      if (l.dishId !== a.dishId || !samePrep(l.prep, a.prep) || (l.note ?? null) !== (a.note ?? null)) continue;
      const take = Math.min(l.qty, left);
      l.qty -= take;
      left -= take;
    }
  }
  out = out.filter((l) => l.qty > 0);
  return out;
}

const sameAdds = (a: RoundAdd[], b: RoundAdd[]) => {
  const k = (x: RoundAdd[]) => x.map((y) => `${y.dishId}|${y.prep ?? ""}|${y.note ?? ""}|${y.qty}`).sort().join(",");
  return k(a) === k(b);
};

export type RoundProblem = AddProblem | "missing" | "unchanged" | "empty";

/**
 * Replaces one saved round with its corrected plates, in one step with one undo. Every plate is checked again
 * against today's menu first; if any fails, the order stays exactly as it was. Other rounds and lines are untouched.
 */
export function replaceRound(id: string, adds: AddRequest[], opts: { held?: readonly string[] } = {}): { ok: true } | { ok: false; problem: RoundProblem; dishId?: string } {
  const s = current();
  const round = getRound(id, s);
  if (!round) return { ok: false, problem: "missing" };
  if (!adds.length) return { ok: false, problem: "empty" };
  const checked: CheckedAdd[] = [];
  for (const a of adds) {
    const c = checkAdd(a, opts.held);
    if (!c.ok) return { ok: false, problem: c.problem, dishId: a.dishId };
    checked.push(c.line);
  }
  const next: RoundAdd[] = checked.map(asRoundAdd);
  if (sameAdds(next, round.adds)) return { ok: false, problem: "unchanged" };
  const lines = mergeInto(subtract(s.lines, round.adds, id), checked, id);
  const rounds = s.rounds.map((r) => (r.id === id ? { ...r, adds: next, prev: r.adds } : r));
  commit({ ...s, lines, rounds }, `Updated ${round.title}`);
  return { ok: true };
}

/** Takes one round out of the order, leaving every other round and line as it is. */
export function removeRound(id: string): boolean {
  const s = current();
  const round = getRound(id, s);
  if (!round) return false;
  commit({ ...s, lines: subtract(s.lines, round.adds, id), rounds: s.rounds.filter((r) => r.id !== id) }, `Removed ${round.title}`);
  return true;
}

/** Undo for one round: an updated round goes back to how it was saved before; a new round comes out. */
export function undoRound(id: string): "reverted" | "removed" | null {
  const round = getRound(id, current());
  if (!round) return null;
  if (round.prev) {
    const s = current();
    const lines = mergeInto(subtract(s.lines, round.adds, id), round.prev.map((a) => ({ dishId: a.dishId, qty: a.qty, prep: a.prep ?? null, who: null, note: a.note ?? null })), id);
    commit({ ...s, lines, rounds: s.rounds.map((r) => (r.id === id ? { ...r, adds: round.prev!, prev: undefined } : r)) }, `Undid the change to ${round.title}`);
    return "reverted";
  }
  return removeRound(id) ? "removed" : null;
}

// ---------- bar ----------

/** A drink with alcohol goes only to the drinkers-only tally, one line per glass or bottle. */
export function addBar(dishId: string, who: string | null = null): boolean {
  const d = DISH_BY_ID[dishId];
  if (!d || !d.alcohol || !d.available) return false;
  const s = current();
  commit({ ...s, bar: [...s.bar, { key: newKey(), dishId, who }] }, `Added ${d.name} to the bar tally`);
  return true;
}
export function assignBar(key: string, who: string | null) {
  const s = current();
  commit({ ...s, bar: s.bar.map((b) => (b.key === key ? { ...b, who } : b)) });
}
export function removeBar(key: string) {
  const s = current();
  commit({ ...s, bar: s.bar.filter((b) => b.key !== key) }, "Removed a drink");
}

// ---------- shortlist and swipes ----------

export function toggleShortlist(dishId: string) {
  const s = current();
  const on = s.shortlist.includes(dishId);
  commit({ ...s, shortlist: on ? s.shortlist.filter((x) => x !== dishId) : [...s.shortlist, dishId] }, on ? `Unsaved ${DISH_BY_ID[dishId]?.name}` : `Saved ${DISH_BY_ID[dishId]?.name}`);
}

/** A swipe. Right shortlists, left passes for this round only. Never touches the order. No network. */
export function react(dishId: string, value: "like" | "pass", participant = "me") {
  const s = current();
  const r: Reaction = { session: s.session, participant, dishId, round: s.deckRound, value, at: Date.now() };
  const shortlist = value === "like" && !s.shortlist.includes(dishId) ? [...s.shortlist, dishId] : s.shortlist;
  commit({ ...s, reactions: [...s.reactions, r], shortlist }, value === "like" ? "Liked" : "Passed");
}

/** Undo the last swipe: the same card comes back and a like leaves the shortlist again. */
export function undoReaction(): Reaction | null {
  const s = current();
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
  const s = current();
  commit({ ...s, deckRound: s.deckRound + 1 });
}

export function roundReactions(s: TableState = state) {
  return s.reactions.filter((r) => r.round === s.deckRound && r.session === s.session);
}

// ---------- party and names ----------

export function setParty(party: Party) {
  commit({ ...current(), party });
}
export function setNames(names: string[]) {
  commit({ ...current(), names: [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20) });
}
export function addName(name: string) {
  const n = name.trim();
  if (!n) return;
  const cap = n[0].toUpperCase() + n.slice(1);
  if (!state.names.some((x) => x.toLowerCase() === cap.toLowerCase())) setNames([...state.names, cap]);
}
export function clearReview() {
  commit({ ...current(), review: [] });
}

export function clearOrder() {
  commit({ ...current(), lines: [], bar: [], rounds: [] }, "Cleared the order");
}

/** Anything the last group left on this phone: dishes, drinks, saved ideas, swipes, names or who's eating. */
export function tableInUse(s: TableState = state) {
  return Boolean(
    s.lines.length || s.bar.length || s.shortlist.length || s.reactions.length || s.rounds.length || s.names.length ||
      JSON.stringify(s.party) !== JSON.stringify(EMPTY_PARTY),
  );
}

/** The table said no to a suggestion. It isn't offered again this session unless they ask for it. */
export function declineOffer(kind: string) {
  const s = current();
  if (!s.declined.includes(kind)) commit({ ...s, declined: [...s.declined, kind] });
}
/** "Same meal": the table is still here, so the old session carries on from now. */
export function continueTable() {
  commit({ ...current() });
}

/** For the next group at this table: empties everything saved for it. "Our usual" stays, and Undo brings it back. */
export function startNewTable() {
  const s = current();
  commit({ ...fresh(s.table), rev: s.rev }, "Started a new table");
}

// ---------- the proposal ----------

/** Keeps the one editable proposal for this meal, or clears it. Not an order change, so there is nothing to undo. */
export function setProposal(p: Omit<Proposal, "meal"> | null, meal?: string) {
  const s = current();
  if (meal && meal !== s.session) return false;
  if (same(s.proposal, p ? { ...p, meal: s.session } : null)) return true;
  commit({ ...s, proposal: p ? { ...p, meal: s.session } : null });
  return true;
}

// ---------- already ordered with the server ----------

const COURSE_OF: Record<string, "starters" | "mains"> = { starter: "starters", snack: "starters", main: "mains", bread: "mains", side: "mains" };

/** The courses in the draft that aren't marked as ordered yet. Used to ask which round they meant. */
export function unplacedCourses(s: TableState = current()): ("starters" | "mains")[] {
  const out = new Set<"starters" | "mains">();
  const { fresh: rest } = splitPlaced(s);
  for (const l of rest) {
    const c = COURSE_OF[DISH_BY_ID[l.dishId]?.course ?? ""];
    if (c) out.add(c);
  }
  return [...out];
}

/**
 * The table said they already ordered these with their server. Only their words set this: never elapsed time,
 * never opening the server view. It is its own step, so undoing a later add leaves it as it is.
 */
export function markPlaced(course: "starters" | "mains" | "all", exceptRound?: string) {
  const s = current();
  const placed = { ...s.placed };
  // Plates the request itself just added are new for the server, never "already ordered".
  const fresh = new Map<string, number>();
  for (const a of s.rounds.find((r) => r.id === exceptRound)?.adds ?? []) {
    const k = `${a.dishId}|${a.prep ?? ""}|${a.note ?? ""}`;
    fresh.set(k, (fresh.get(k) ?? 0) + a.qty);
  }
  for (const l of s.lines) {
    const c = COURSE_OF[DISH_BY_ID[l.dishId]?.course ?? ""];
    if (course !== "all" && c !== course) continue;
    const k = `${l.dishId}|${l.prep ?? ""}|${l.note ?? ""}`;
    const skip = Math.min(l.qty, fresh.get(k) ?? 0);
    fresh.set(k, (fresh.get(k) ?? 0) - skip);
    const earlier = l.qty - skip;
    if (earlier > (placed[lineId(l)] ?? 0)) placed[lineId(l)] = earlier;
  }
  if (!same(placed, s.placed)) commit({ ...s, placed });
}

/** The draft split into what is new for the server and what the table already ordered with them. */
export function splitPlaced(s: TableState = state): { fresh: DraftLine[]; earlier: DraftLine[] } {
  const left = { ...s.placed };
  const fresh_: DraftLine[] = [];
  const earlier: DraftLine[] = [];
  for (const l of s.lines) {
    const id = lineId(l);
    const was = Math.min(l.qty, left[id] ?? 0);
    left[id] = (left[id] ?? 0) - was;
    if (was > 0) earlier.push({ ...l, qty: was });
    if (l.qty - was > 0) fresh_.push({ ...l, qty: l.qty - was });
  }
  return { fresh: fresh_, earlier };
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
  if (review.length) commit({ ...current(), review: [...new Set([...state.review, ...review])] });
  return { added, review };
}

/** Test hook: start from a clean table with no storage. */
export function __resetTable() {
  state = fresh();
  history.length = 0;
  hydrated = false;
}
/** Test hook: read the saved table as if this tab had just loaded (a second tab, or a reload). */
export function __hydrateForTest(table: string = RESTAURANT.defaultTable) {
  hydrated = false;
  hydrateTable(table);
}
