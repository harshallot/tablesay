// The table's draft order, shortlist, swipe reactions and rounds. One store, saved on this phone only.
// Nothing here is a kitchen ticket: the server confirms the real order at the table.
//
// Every change is one operation with its own id, applied by one reducer (`reduce`) against the latest saved
// table. A retry with the same id is applied once. Two tabs on one table converge: a tab whose write was
// overwritten by another tab re-applies its own operations on top of the newer table (quantities are deltas,
// so two "+" taps make two). An edit that no longer fits the latest table (a line removed elsewhere, an
// absolute count someone else changed) is refused with a conflict, never forced. Starting a new table rotates
// the meal id, and an operation made for an earlier meal is never saved.
import { useSyncExternalStore } from "react";
import { DISH_BY_ID, RESTAURANT, jainOk, jainVersion } from "../data/menu";
import { migrateLines } from "../data/legacy";
import { EMPTY_PARTY, tableRules, type Party } from "./party";
import type { ItemMatch } from "./orderText";
import { mark } from "./telemetry";
import { migrateLegacyStorage } from "./storageMigration";

export type Prep = "jain" | "vegan";
/**
 * `note` is what the diner asked the kitchen for in their own words ("No onion or garlic"). `price` is the
 * per-plate price when the plate was added, so an earlier order keeps its price if the menu changes.
 * `ver` goes up with every change to the line, so an absolute edit made against an older line is refused.
 */
export interface DraftLine { key: string; dishId: string; qty: number; who: string | null; round: string | null; prep?: Prep | null; note?: string | null; price?: number; ver?: number }
export interface BarLine { key: string; dishId: string; who: string | null }
export interface Reaction { session: string; participant: string; dishId: string; round: number; value: "like" | "pass"; at: number }
export type RoundAdd = { dishId: string; qty: number; prep?: Prep | null; note?: string | null; price?: number };
/** One saved round. `prev` is the round as it stood before its last update, so that update can be undone on its own. */
export interface Round { id: string; title: string; course: string; at: number; adds: RoundAdd[]; prev?: RoundAdd[] }

/**
 * The one editable proposal for this table and meal: dishes someone named, typed or spoken, not yet added.
 * Ask on the home screen and "Change these dishes" in the planner both edit this same list.
 */
export interface Proposal { id: string; meal: string; from: string; items: ItemMatch[]; placedCourse?: "starters" | "mains" | "all" | null }

export interface TableState {
  v: 2;
  /** Goes up by one with every saved change, in any tab. */
  rev: number;
  /** A new value with every write, so a tab can tell another tab's write from its own even at the same rev. */
  stamp: string;
  table: string;
  /** The meal id. "Start a new table" replaces it; anything made for an older meal is never saved. */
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
  /** Ids of the operations already applied to this meal (the latest few hundred), so a retry is applied once. */
  ops: string[];
  /** Things to ask the server that aren't dishes (water, an allergy check). Never priced, never on the bill. */
  questions: { id: string; text: string }[];
}

let clock = () => Date.now();
/** The time used for every timestamp the table keeps. Tests swap it for a fake clock. */
export const now = () => clock();
/** Test hook. */
export function __setClock(f: (() => number) | null) {
  clock = f ?? (() => Date.now());
}

const rid = (n = 8) => Math.random().toString(36).slice(2, 2 + n).padEnd(n, "0");
/** A fresh operation id. One per deliberate action: a retry of that action reuses it. */
export const newActionId = () => `${Date.now().toString(36)}-${rid(6)}`;

const fresh = (table: string = RESTAURANT.defaultTable, rev = 0, session = rid()): TableState => ({
  v: 2,
  rev,
  stamp: "",
  table,
  session,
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
  ops: [],
  questions: [],
});

export const SERVER_TABLE: TableState = { ...fresh(), session: "server" };
let state: TableState = SERVER_TABLE;
let hydrated = false;
/** True when this browser won't let us save (private mode, storage switched off): the draft lives in this tab only. */
let temporary = false;
const subs = new Set<() => void>();

// ---------- operations ----------

type OpKind =
  | "add" | "step" | "setQty" | "who" | "replaceRound" | "removeRound" | "undoRound" | "fixLine"
  | "barAdd" | "barWho" | "barRemove" | "shortlist" | "react" | "undoReaction" | "deck"
  | "question" | "questionDone" | "party" | "names" | "review" | "clearReview" | "clearOrder" | "decline" | "continue" | "reset" | "proposal" | "placed" | "undo";
interface Op { id: string; meal: string; kind: OpKind; p: Record<string, unknown> }

export type AddProblem = "unknown" | "unavailable" | "alcohol" | "qty" | "prep" | "price" | "held" | "diet";
export type OpProblem = AddProblem | "duplicate" | "empty" | "stale" | "storage" | "conflict" | "missing" | "unchanged";
export type OpResult =
  | { ok: true; rev: number; label: string | null; duplicate?: boolean }
  | { ok: false; problem: OpProblem; dishId?: string; rule?: "jain" | "veg" };

type Reduced = { ok: true; next: TableState; label: string | null } | { ok: false; problem: OpProblem; dishId?: string; rule?: "jain" | "veg" };

/** Each step keeps the table before and after it, so Undo can take back that one step from the latest order. */
const history: { label: string; before: TableState; after: TableState }[] = [];
let undoTick = 0;
/** Operations this tab saved that the stored table hasn't shown back yet. Re-applied if another tab's write replaced ours. */
let unacked: Op[] = [];

export type Notice = { kind: "conflict" | "stale" | "storage"; text: string };
const noticeSubs = new Set<(n: Notice) => void>();
/** Something the diner should hear about that no button reported: an edit from another tab won, or a save failed. */
export function onNotice(f: (n: Notice) => void): () => void {
  noticeSubs.add(f);
  return () => {
    noticeSubs.delete(f);
  };
}
const notice = (n: Notice) => noticeSubs.forEach((f) => f(n));
const notify = () => subs.forEach((f) => f());

const keyFor = (table: string) => `${RESTAURANT.storagePrefix}:table:${table}`;
const USUAL_KEY = `${RESTAURANT.storagePrefix}:usual`;
const LEGACY_USUAL_KEY = "kesar-lantern-usual";

let failWrites = 0;
let race: (() => void) | null = null;
/** Test hook: run `fn` (another tab's change) after this tab has read the table but before it writes. */
export function __raceBeforeWrite(fn: () => void) {
  race = fn;
}
/** Test hook: the next `n` saves fail as if storage were full. */
export function __failWrites(n: number) {
  failWrites = n;
}

/** Saves a table. False when the browser refused it: the change then didn't happen. */
function write(next: TableState): boolean {
  if (typeof window === "undefined" || temporary) return true;
  try {
    if (failWrites > 0) {
      failWrites--;
      throw new Error("QuotaExceededError");
    }
    localStorage.setItem(keyFor(next.table), JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/** The table after an operation, with its bookkeeping: next rev, a new stamp, the op id remembered. */
function sealed(next: TableState, base: TableState, op: Op): TableState {
  const touches = op.kind !== "proposal";
  return {
    ...next,
    rev: base.rev + 1,
    stamp: rid(10),
    ops: [...next.ops.filter((x) => x !== op.id), op.id].slice(-300),
    lastActionAt: touches ? now() : next.lastActionAt,
  };
}

/**
 * The latest saved table. Every change starts here: a tab that is behind takes the newer table (or the new
 * meal) first. Operations of ours that a newer write left out are applied again on top of it.
 */
function current(): TableState {
  if (!hydrated || typeof window === "undefined" || temporary) return state;
  const saved = readStored(state.table);
  if (saved && saved.stamp !== state.stamp) adopt(saved);
  replayLost();
  return state;
}

function adopt(saved: TableState) {
  if (saved.session !== state.session) {
    // A new meal (here or in another tab): nothing from the old meal can be undone into it.
    for (let k = history.length - 1; k >= 0; k--) if (history[k].after.session !== saved.session) history.splice(k, 1);
    undoTick++;
  }
  state = saved;
}

function replayLost() {
  if (!unacked.length) return;
  let s = state;
  const keep: Op[] = [];
  let changed = false;
  for (const op of unacked) {
    if (s.ops.includes(op.id)) continue; // saved: nothing to do
    const sameMeal = op.kind === "reset" ? s.session === op.p.from : s.session === op.meal;
    if (!sameMeal) {
      // Made for a meal that has since been replaced: never saved into the new one.
      notice({ kind: "stale", text: "A new table was started, so an earlier change wasn't saved." });
      continue;
    }
    const r = reduce(s, op);
    if (!r.ok) {
      notice({ kind: "conflict", text: "Someone changed this in another tab, so your edit wasn't applied. Showing the latest order." });
      continue;
    }
    s = sealed(r.next, s, op);
    changed = true;
    keep.push(op);
  }
  unacked = keep;
  if (changed && s !== state) {
    if (write(s)) state = s;
    else notice({ kind: "storage", text: "Your last change isn't saved yet." });
  }
}

function run(op: Op, undoable: boolean): OpResult {
  const s = current();
  if (s.ops.includes(op.id)) return { ok: true, rev: s.rev, label: null, duplicate: true };
  if (op.kind !== "reset" && op.meal !== s.session) return { ok: false, problem: "stale" };
  const r = reduce(s, op);
  if (!r.ok) return r;
  if (r.next === s) return { ok: true, rev: s.rev, label: null };
  const next = sealed(r.next, s, op);
  if (race) {
    const f = race;
    race = null;
    f();
  }
  if (!write(next)) return { ok: false, problem: "storage" };
  if (undoable && r.label) {
    history.push({ label: r.label, before: s, after: next });
    if (history.length > 30) history.shift();
    undoTick++;
  }
  state = next;
  if (op.kind === "add" || op.kind === "replaceRound") mark("committed", op.kind);
  if (!temporary && typeof window !== "undefined") unacked.push(op);
  if (op.kind === "reset") {
    for (let k = history.length - 1; k >= 0; k--) if (history[k].after.session !== next.session && history[k].before.session !== s.session) history.splice(k, 1);
  }
  notify();
  return { ok: true, rev: next.rev, label: r.label };
}

/** Builds an operation for the meal this tab is showing (not a meal another tab has started since). */
const opFor = (kind: OpKind, p: Record<string, unknown>, o: { id?: string; meal?: string } = {}): Op => ({
  id: o.id ?? newActionId(),
  meal: o.meal ?? state.session,
  kind,
  p,
});

const known = (id: string) => Boolean(DISH_BY_ID[id]);
const newKey = () => rid(7);

// ---------- reading and migrating a saved table ----------

/**
 * Version 1 tables kept a Jain request as a preparation on a regular dish. Listed Jain dishes are now their own
 * items. A line with one plate under a Jain request moves to the listed Jain version, keeping its count, note,
 * diner, round and the price it was added at. Anything less certain (two plates under one request, a dish with
 * no listed Jain version) stays as it was and is flagged for the diner to settle; it is never split by guess
 * and never turned into a regular plate. Plates already ordered with the server keep their snapshot.
 */
function migrateV1(saved: Omit<Partial<TableState>, "v">, lines: DraftLine[]): { lines: DraftLine[]; rounds: Round[] } {
  const placed = (saved.placed ?? {}) as Record<string, number>;
  const priced = (l: DraftLine): DraftLine => ({ ...l, price: typeof l.price === "number" ? l.price : DISH_BY_ID[l.dishId]?.price ?? 0, ver: l.ver ?? 1 });
  const moved = new Map<string, string>(); // dish|note of a moved one-plate Jain request -> listed Jain dish id
  const out = lines.map((l) => {
    const line = priced(l);
    if (line.prep !== "jain") return line;
    const d = DISH_BY_ID[line.dishId];
    if (!d) return line;
    if (jainOk(d)) return { ...line, prep: null };
    if ((placed[lineId(l)] ?? 0) > 0) return line; // history stays as it was
    const jv = jainVersion(d);
    if (!jv || line.qty !== 1) return line; // ambiguous: flagged, settled by the diner
    moved.set(`${l.dishId}|${l.note ?? ""}`, jv.id);
    return { ...line, dishId: jv.id, prep: null };
  });
  const rounds = (Array.isArray(saved.rounds) ? saved.rounds : []).map((r) => ({
    ...r,
    adds: r.adds.map((a) => {
      const to = a.prep === "jain" && a.qty === 1 ? moved.get(`${a.dishId}|${a.note ?? ""}`) : undefined;
      return to ? { ...a, dishId: to, prep: null } : a;
    }),
  }));
  return { lines: out, rounds };
}

/** The saved table, cleaned against today's menu, or null when there is none or it can't be read. */
function readStored(table: string): TableState | null {
  try {
    const raw = localStorage.getItem(keyFor(table));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Omit<Partial<TableState>, "v"> & { v?: number };
    if (!saved || (saved.v !== 1 && saved.v !== 2)) return null;
    const food = migrateLines((saved.lines ?? []).filter((l) => l && typeof l.qty === "number" && l.qty > 0), known);
    const bar = migrateLines(saved.bar ?? [], (id) => known(id) && DISH_BY_ID[id].alcohol);
    const base = fresh(table);
    const v1 = saved.v === 1;
    const m = v1 ? migrateV1(saved, food.lines) : { lines: food.lines.map((l) => ({ ...l, price: l.price ?? DISH_BY_ID[l.dishId].price, ver: l.ver ?? 1 })), rounds: saved.rounds ?? [] };
    return {
      ...base,
      ...saved,
      v: 2,
      stamp: typeof saved.stamp === "string" ? saved.stamp : v1 ? "v1" : "",
      rev: typeof saved.rev === "number" ? saved.rev : 0,
      party: { ...EMPTY_PARTY, ...(saved.party ?? {}) },
      lines: m.lines,
      rounds: m.rounds,
      bar: bar.lines,
      shortlist: (saved.shortlist ?? []).filter(known),
      reactions: (saved.reactions ?? []).filter((r) => known(r.dishId)),
      review: [...new Set([...(saved.review ?? []), ...food.review, ...bar.review])],
      lastActionAt: typeof saved.lastActionAt === "number" ? saved.lastActionAt : null,
      declined: Array.isArray(saved.declined) ? saved.declined.filter((x): x is string => typeof x === "string") : [],
      placed: saved.placed && typeof saved.placed === "object" ? saved.placed : {},
      proposal: saved.proposal && saved.proposal.meal === saved.session ? saved.proposal : null,
      ops: Array.isArray(saved.ops) ? saved.ops.filter((x): x is string => typeof x === "string") : [],
      questions: Array.isArray(saved.questions) ? saved.questions.filter((x) => x && typeof x.text === "string").slice(0, 10) : [],
    } as TableState;
  } catch {
    return null; /* a broken save starts a fresh table */
  }
}

function storageWorks(): boolean {
  try {
    const k = `${RESTAURANT.storagePrefix}:probe`;
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

/** Read the saved draft once, on the client, after the first paint. Later changes from other tabs arrive by event. */
export function hydrateTable(table: string = RESTAURANT.defaultTable) {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  temporary = !storageWorks();
  if (!temporary) migrateLegacyStorage();
  if (temporary) {
    state = fresh(table);
    notify();
    return;
  }
  const saved = readStored(table);
  state = saved ?? fresh(table);
  // A migrated table is written back once, in its new form, so reading it again changes nothing.
  if (saved && saved.stamp === "v1") {
    const next = { ...saved, stamp: rid(10) };
    if (write(next)) state = next;
  }
  if (typeof window.addEventListener === "function") {
    const sync = () => {
      const before = state;
      current();
      if (state !== before) notify();
    };
    window.addEventListener("storage", (e) => {
      if (e.key === keyFor(state.table)) sync();
    });
    // A tab coming back re-reads, even if it missed a notification while it slept.
    window.addEventListener("focus", sync);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && sync());
  }
  notify();
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const getTable = () => state;
/** Re-reads the saved table now (another tab may have changed it) and returns it. */
export const refreshTable = () => {
  const before = state;
  current();
  if (state !== before) notify();
  return state;
};
export const isTemporary = () => temporary;
export function useTable(): TableState {
  return useSyncExternalStore(subscribe, getTable, () => SERVER_TABLE);
}
export function useUndo(): { label: string | null; tick: number } {
  const tick = useSyncExternalStore(subscribe, () => undoTick, () => 0);
  const s = state;
  const last = [...history].reverse().find((h) => h.after.session === s.session);
  return { label: last?.label ?? null, tick };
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
/** The price a plate was added at, or today's price for a plate from before prices were kept. */
export const linePrice = (l: { dishId: string; price?: number }) => (typeof l.price === "number" ? l.price : DISH_BY_ID[l.dishId]?.price ?? 0);
const priceOf = (l: { dishId: string; price?: number }) => (typeof l.price === "number" ? l.price : DISH_BY_ID[l.dishId]?.price ?? 0);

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
        l.ver = (l.ver ?? 1) + 1;
        d += take;
      }
    } else if (d > 0) {
      const l = lines.find((x) => lineId(x) === id);
      if (l) {
        l.qty += d;
        l.ver = (l.ver ?? 1) + 1;
      } else {
        const was = before.lines.find((x) => lineId(x) === id)!;
        lines.push({ ...was, key: lines.some((x) => x.key === was.key) ? newKey() : was.key, qty: d, ver: (was.ver ?? 1) + 1 });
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
  const s = current();
  let k = history.length - 1;
  while (k >= 0 && history[k].after.session !== s.session && history[k].before.session === history[k].after.session) k--;
  if (k < 0) return null;
  const last = history.splice(k, 1)[0];
  undoTick++;
  const r = run(opFor("undo", { before: last.before, after: last.after }, { meal: s.session }), false);
  if (!r.ok || r.duplicate) {
    notify();
    return null;
  }
  return last.label;
}

// ---------- food ----------

/** The kitchen's own words for a vegan preparation of this dish, or null. Listed Jain dishes need none. */
export function prepNote(dishId: string, prep: Prep | null | undefined): string | null {
  const d = DISH_BY_ID[dishId];
  if (!d || !prep) return null;
  if (prep === "jain") return jainOk(d) ? null : "Jain asked for on a dish that isn't on the Jain menu";
  // The kitchen's words end with a full stop; the screens add their own, so it is dropped here (no "..").
  return d.veganChange ? `Vegan: ${d.veganChange.trim().replace(/[.\s]+$/, "")}` : "Vegan preparation";
}

/** Everything asked of the kitchen for one line, in one sentence with no trailing full stop. Null when nothing was. */
export function lineRequest(l: { dishId: string; prep?: Prep | null; note?: string | null }): string | null {
  const parts = [l.prep === "vegan" ? "Vegan preparation requested" : "", l.note ? l.note.trim().replace(/[.\s]+$/, "") : ""].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}, pending staff confirmation` : null;
}
const samePrep = (a: Prep | null | undefined, b: Prep | null | undefined) => (a ?? null) === (b ?? null);

// ---------- one add path ----------
// Every add (a row's +, the dish sheet, a planned round, a guided proposal, a generated card) goes through
// checkAdd, inside the operation, against the latest table: the same dish, price, stock and table-rule checks
// hold everywhere. A listed Jain dish is its own item, never a preparation on the regular one.

export interface AddRequest { dishId: string; qty: number; prep?: Prep | null; who?: string | null; price?: number; note?: string | null }
export interface CheckedAdd { dishId: string; qty: number; prep: Prep | null; who: string | null; note: string | null; price: number }

/** The preparation that goes on the line: vegan only where the kitchen lists that change. Jain is never a preparation. */
export function resolvePrep(d: { jain: string; vegan: string; veg?: string }, prep: Prep | null | undefined): Prep | null | "invalid" {
  if (!prep) return null;
  if (prep === "jain") return d.jain === "yes" && (d.veg ?? "yes") === "yes" ? null : "invalid";
  if (d.vegan === "on_request") return "vegan";
  if (d.vegan === "yes") return null; // already vegan as served: a regular plate is the same food
  return "invalid";
}

/** Which table-wide rule a dish breaks, if any: an all-Jain table and a dish off the Jain menu, an all-veg table and meat. */
export function dietBlock(dishId: string, party: Party | null): "jain" | "veg" | null {
  const d = DISH_BY_ID[dishId];
  if (!d || d.alcohol) return null;
  const rules = tableRules(party);
  if (rules.jain && !jainOk(d)) return "jain";
  if (rules.veg && d.veg !== "yes") return "veg";
  return null;
}

/**
 * Checks one add against today's menu and the table's rules. `price` is the price the guest was shown: if the
 * menu has moved since, the add stops so they see the new price first. `held` lists dish ids on hold for an allergy.
 */
export function checkAdd(a: AddRequest, held: readonly string[] = [], party: Party | null = null): { ok: true; line: CheckedAdd } | { ok: false; problem: AddProblem; rule?: "jain" | "veg" } {
  const d = DISH_BY_ID[a.dishId];
  if (!d) return { ok: false, problem: "unknown" };
  if (!d.available) return { ok: false, problem: "unavailable" };
  if (d.alcohol) return { ok: false, problem: "alcohol" };
  if (!Number.isInteger(a.qty) || a.qty <= 0 || a.qty > 40) return { ok: false, problem: "qty" };
  if (a.price !== undefined && a.price !== d.price) return { ok: false, problem: "price" };
  if (held.includes(d.id)) return { ok: false, problem: "held" };
  const prep = resolvePrep(d, a.prep);
  if (prep === "invalid") return { ok: false, problem: "prep" };
  const rule = dietBlock(d.id, party);
  if (rule) return { ok: false, problem: "diet", rule };
  const note = typeof a.note === "string" && a.note.trim() ? a.note.trim().slice(0, 80) : null;
  return { ok: true, line: { dishId: d.id, qty: a.qty, prep, who: a.who ?? null, note, price: d.price } };
}

const asRoundAdd = ({ dishId, qty, prep, note, price }: CheckedAdd): RoundAdd => ({ dishId, qty, ...(prep ? { prep } : {}), ...(note ? { note } : {}), price });

function mergeInto(lines: DraftLine[], adds: CheckedAdd[], round: string | null): DraftLine[] {
  let out = [...lines];
  for (const a of adds) {
    // A plate with a request, or at a different price, is its own line. A Jain dish has its own id already.
    const match = out.find((l) => lineId(l) === lineId(a) && priceOf(l) === a.price);
    out = match
      ? out.map((l) => (l === match ? { ...l, qty: l.qty + a.qty, ver: (l.ver ?? 1) + 1 } : l))
      : [...out, { key: newKey(), dishId: a.dishId, qty: a.qty, who: a.who, round, price: a.price, ver: 1, ...(a.prep ? { prep: a.prep } : {}), ...(a.note ? { note: a.note } : {}) }];
  }
  return out;
}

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
      l.ver = (l.ver ?? 1) + 1;
      left -= take;
    }
  }
  return out.filter((l) => l.qty > 0);
}

const sameAdds = (a: RoundAdd[], b: RoundAdd[]) => {
  const k = (x: RoundAdd[]) => x.map((y) => `${y.dishId}|${y.prep ?? ""}|${y.note ?? ""}|${y.qty}`).sort().join(",");
  return k(a) === k(b);
};

const dishLabel = (c: { dishId: string; prep?: Prep | null }) => `${DISH_BY_ID[c.dishId]?.name ?? "item"}${c.prep === "vegan" ? " (vegan)" : ""}`;

function checkAll(adds: AddRequest[], held: readonly string[], party: Party): { ok: true; checked: CheckedAdd[] } | { ok: false; problem: OpProblem; dishId: string; rule?: "jain" | "veg" } {
  const checked: CheckedAdd[] = [];
  for (const a of adds) {
    const c = checkAdd(a, held, party);
    if (!c.ok) return { ok: false, problem: c.problem, dishId: a.dishId, ...(c.rule ? { rule: c.rule } : {}) };
    checked.push(c.line);
  }
  return { ok: true, checked };
}

/** The one reducer. Pure: the latest table and one operation in, the next table (or why not) out. */
function reduce(s: TableState, op: Op): Reduced {
  const p = op.p as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (op.kind) {
    case "add": {
      const roundId: string | null = p.round ?? null;
      if (roundId && s.rounds.some((r) => r.id === roundId)) return { ok: false, problem: "duplicate" };
      const adds = p.adds as AddRequest[];
      if (!adds.length) return { ok: false, problem: "empty" };
      const c = checkAll(adds, p.held ?? [], s.party);
      if (!c.ok) return c;
      const lines = mergeInto(s.lines, c.checked, roundId);
      const label: string = p.title ?? c.checked.map(dishLabel).join(", ");
      const rounds = roundId ? [...s.rounds, { id: roundId, title: label, course: p.course ?? "guide", at: now(), adds: c.checked.map(asRoundAdd) }] : s.rounds;
      // Saving the proposal's dishes ends the proposal: it can't be added a second time from another screen.
      const proposal = roundId && s.proposal?.id === roundId ? null : s.proposal;
      return { ok: true, next: { ...s, lines, rounds, proposal }, label: `Added ${label}` };
    }
    case "step": {
      // A stepper tap is a change of one, applied to the latest line, so two taps in two tabs make two.
      const line = s.lines.find((l) => l.key === p.key) ?? s.lines.find((l) => lineId(l) === p.ident);
      if (!line) return { ok: false, problem: "conflict" };
      const by = p.by as number;
      if (by > 0) {
        const c = checkAdd({ dishId: line.dishId, qty: by, prep: line.prep ?? null, note: line.note ?? null }, [], s.party);
        if (!c.ok) return { ok: false, problem: c.problem, dishId: line.dishId, ...(c.rule ? { rule: c.rule } : {}) };
      }
      const qty = line.qty + by;
      const name = DISH_BY_ID[line.dishId]?.name ?? "item";
      const lines = qty <= 0 ? s.lines.filter((l) => l !== line) : s.lines.map((l) => (l === line ? { ...l, qty: Math.min(40, qty), ver: (l.ver ?? 1) + 1 } : l));
      return { ok: true, next: { ...s, lines }, label: qty <= 0 ? `Removed ${name}` : `Changed ${name}` };
    }
    case "setQty": {
      // An absolute count, made against the line as this tab saw it. If the line changed since, the diner decides again.
      const line = s.lines.find((l) => l.key === p.key);
      if (!line || (p.ver !== undefined && p.ver !== null && (line.ver ?? 1) !== p.ver)) return line ? { ok: false, problem: "conflict", dishId: line.dishId } : { ok: false, problem: "conflict" };
      const qty = p.qty as number;
      if (qty === line.qty) return { ok: true, next: s, label: null };
      if (qty > line.qty) {
        const c = checkAdd({ dishId: line.dishId, qty: qty - line.qty, prep: line.prep ?? null, note: line.note ?? null }, [], s.party);
        if (!c.ok) return { ok: false, problem: c.problem, dishId: line.dishId, ...(c.rule ? { rule: c.rule } : {}) };
      }
      const name = DISH_BY_ID[line.dishId]?.name ?? "item";
      const lines = qty <= 0 ? s.lines.filter((l) => l !== line) : s.lines.map((l) => (l === line ? { ...l, qty: Math.min(40, qty), ver: (l.ver ?? 1) + 1 } : l));
      return { ok: true, next: { ...s, lines }, label: qty <= 0 ? `Removed ${name}` : `Changed ${name}` };
    }
    case "who":
      return { ok: true, next: { ...s, lines: s.lines.map((l) => (l.key === p.key ? { ...l, who: p.who ?? null, ver: (l.ver ?? 1) + 1 } : l)) }, label: null };
    case "fixLine": {
      const line = s.lines.find((l) => l.key === p.key);
      if (!line) return { ok: false, problem: "conflict" };
      const d = DISH_BY_ID[line.dishId];
      if (p.action === "remove") return { ok: true, next: { ...s, lines: s.lines.filter((l) => l !== line) }, label: `Removed ${d?.name ?? "item"}` };
      if (p.action === "reprice") {
        if (!d || !d.available) return { ok: false, problem: "unavailable", dishId: line.dishId };
        return { ok: true, next: { ...s, lines: s.lines.map((l) => (l === line ? { ...l, price: d.price, ver: (l.ver ?? 1) + 1 } : l)) }, label: `Updated the price of ${d.name}` };
      }
      if (p.action === "jain-all" || p.action === "regular-all") {
        const jv = d ? jainVersion(d) : null;
        const to = p.action === "jain-all" ? jv : d;
        if (!to || !to.available) return { ok: false, problem: "unavailable", dishId: line.dishId };
        return { ok: true, next: { ...s, lines: s.lines.map((l) => (l === line ? { ...l, dishId: to.id, prep: null, price: to.price, ver: (l.ver ?? 1) + 1 } : l)) }, label: `Changed ${d?.name ?? "item"}` };
      }
      return { ok: false, problem: "unchanged" };
    }
    case "replaceRound": {
      const round = s.rounds.find((r) => r.id === p.round);
      if (!round) return { ok: false, problem: "missing" };
      const adds = p.adds as AddRequest[];
      if (!adds.length) return { ok: false, problem: "empty" };
      const c = checkAll(adds, p.held ?? [], s.party);
      if (!c.ok) return c;
      const nextAdds = c.checked.map(asRoundAdd);
      if (sameAdds(nextAdds, round.adds)) return { ok: false, problem: "unchanged" };
      const lines = mergeInto(subtract(s.lines, round.adds, round.id), c.checked, round.id);
      const rounds = s.rounds.map((r) => (r.id === round.id ? { ...r, adds: nextAdds, prev: r.adds } : r));
      return { ok: true, next: { ...s, lines, rounds }, label: `Updated ${round.title}` };
    }
    case "removeRound": {
      const round = s.rounds.find((r) => r.id === p.round);
      if (!round) return { ok: false, problem: "missing" };
      return { ok: true, next: { ...s, lines: subtract(s.lines, round.adds, round.id), rounds: s.rounds.filter((r) => r.id !== round.id) }, label: `Removed ${round.title}` };
    }
    case "undoRound": {
      const round = s.rounds.find((r) => r.id === p.round);
      if (!round) return { ok: false, problem: "missing" };
      if (round.prev) {
        const back = round.prev.map((a) => ({ dishId: a.dishId, qty: a.qty, prep: a.prep ?? null, who: null, note: a.note ?? null, price: priceOf(a) }));
        const lines = mergeInto(subtract(s.lines, round.adds, round.id), back, round.id);
        return { ok: true, next: { ...s, lines, rounds: s.rounds.map((r) => (r.id === round.id ? { ...r, adds: round.prev!, prev: undefined } : r)) }, label: `Undid the change to ${round.title}` };
      }
      return { ok: true, next: { ...s, lines: subtract(s.lines, round.adds, round.id), rounds: s.rounds.filter((r) => r.id !== round.id) }, label: `Removed ${round.title}` };
    }
    case "barAdd": {
      const d = DISH_BY_ID[p.dishId];
      if (!d || !d.alcohol || !d.available) return { ok: false, problem: "unavailable", dishId: p.dishId };
      return { ok: true, next: { ...s, bar: [...s.bar, { key: p.key ?? newKey(), dishId: d.id, who: p.who ?? null }] }, label: `Added ${d.name} to the bar tally` };
    }
    case "barWho":
      return { ok: true, next: { ...s, bar: s.bar.map((b) => (b.key === p.key ? { ...b, who: p.who ?? null } : b)) }, label: null };
    case "barRemove":
      if (!s.bar.some((b) => b.key === p.key)) return { ok: false, problem: "conflict" };
      return { ok: true, next: { ...s, bar: s.bar.filter((b) => b.key !== p.key) }, label: "Removed a drink" };
    case "shortlist": {
      const on = Boolean(p.on);
      const has = s.shortlist.includes(p.dishId);
      if (on === has) return { ok: true, next: s, label: null };
      const name = DISH_BY_ID[p.dishId]?.name;
      return { ok: true, next: { ...s, shortlist: on ? [...s.shortlist, p.dishId] : s.shortlist.filter((x) => x !== p.dishId) }, label: on ? `Saved ${name}` : `Unsaved ${name}` };
    }
    case "react": {
      const r: Reaction = { session: s.session, participant: p.participant ?? "me", dishId: p.dishId, round: s.deckRound, value: p.value, at: p.at ?? now() };
      const shortlist = r.value === "like" && !s.shortlist.includes(r.dishId) ? [...s.shortlist, r.dishId] : s.shortlist;
      return { ok: true, next: { ...s, reactions: [...s.reactions, r], shortlist }, label: r.value === "like" ? "Liked" : "Passed" };
    }
    case "undoReaction": {
      const last = s.reactions.filter((r) => r.round === s.deckRound).at(-1);
      if (!last) return { ok: false, problem: "missing" };
      const before = s.reactions.filter((r) => r !== last);
      const stillLiked = before.some((r) => r.dishId === last.dishId && r.value === "like");
      const shortlist = last.value === "like" && !stillLiked ? s.shortlist.filter((x) => x !== last.dishId) : s.shortlist;
      return { ok: true, next: { ...s, reactions: before, shortlist }, label: null };
    }
    case "deck":
      return { ok: true, next: { ...s, deckRound: s.deckRound + 1 }, label: null };
    case "party":
      return { ok: true, next: { ...s, party: p.party as Party }, label: null };
    case "names":
      return { ok: true, next: { ...s, names: p.names as string[] }, label: null };
    case "question": {
      const text = String(p.text ?? "").trim().slice(0, 160);
      if (!text || s.questions.some((x) => x.text === text)) return { ok: true, next: s, label: null };
      return { ok: true, next: { ...s, questions: [...s.questions, { id: String(p.qid), text }].slice(-10) }, label: null };
    }
    case "questionDone":
      return { ok: true, next: { ...s, questions: s.questions.filter((x) => x.id !== p.qid) }, label: null };
    case "review":
      return { ok: true, next: { ...s, review: [...new Set([...s.review, ...(p.items as string[])])] }, label: null };
    case "clearReview":
      return { ok: true, next: { ...s, review: [] }, label: null };
    case "clearOrder":
      return { ok: true, next: { ...s, lines: [], bar: [], rounds: [], placed: {} }, label: "Cleared the order" };
    case "decline":
      return s.declined.includes(p.kind) ? { ok: true, next: s, label: null } : { ok: true, next: { ...s, declined: [...s.declined, p.kind] }, label: null };
    case "continue":
      return { ok: true, next: { ...s }, label: null };
    case "reset":
      // Every per-meal field goes: dishes, rounds, who's eating, notes, limits, the proposal, ordered marks.
      return { ok: true, next: { ...fresh(s.table, s.rev, p.session as string) }, label: "Started a new table" };
    case "proposal":
      return same(s.proposal, p.proposal) ? { ok: true, next: s, label: null } : { ok: true, next: { ...s, proposal: (p.proposal as Proposal | null) ?? null }, label: null };
    case "placed": {
      const placed = { ...s.placed };
      // Plates the request itself just added are new for the server, never "already ordered".
      const freshPlates = new Map<string, number>();
      for (const a of s.rounds.find((r) => r.id === p.except)?.adds ?? []) {
        const k = `${a.dishId}|${a.prep ?? ""}|${a.note ?? ""}`;
        freshPlates.set(k, (freshPlates.get(k) ?? 0) + a.qty);
      }
      for (const l of s.lines) {
        const c = COURSE_OF[DISH_BY_ID[l.dishId]?.course ?? ""];
        if (p.course !== "all" && c !== p.course) continue;
        const k = `${l.dishId}|${l.prep ?? ""}|${l.note ?? ""}`;
        const skip = Math.min(l.qty, freshPlates.get(k) ?? 0);
        freshPlates.set(k, (freshPlates.get(k) ?? 0) - skip);
        const earlier = l.qty - skip;
        if (earlier > (placed[lineId(l)] ?? 0)) placed[lineId(l)] = earlier;
      }
      return same(placed, s.placed) ? { ok: true, next: s, label: null } : { ok: true, next: { ...s, placed }, label: null };
    }
    case "undo":
      return { ok: true, next: revert(s, p.before as TableState, p.after as TableState), label: null };
  }
}

/**
 * Adds several lines as one step with one undo, or nothing at all if any line fails. `id` is the action id:
 * the same confirmed action twice (a double tap, a retry, a second tab) goes in once. With an id it is also
 * recorded as a round. `meal` is the meal the proposal was made for: an earlier meal's proposal is never saved.
 */
export function addLines(
  adds: AddRequest[],
  opts: { id?: string; title?: string; course?: string; held?: readonly string[]; meal?: string; round?: boolean } = {},
): OpResult {
  const round = opts.id && opts.round !== false ? opts.id : null;
  const r = run(opFor("add", { adds, round, title: opts.title, course: opts.course, held: opts.held ?? [] }, { id: opts.id, meal: opts.meal }), true);
  // A replayed round id reports as a duplicate, as before.
  if (r.ok && r.duplicate) return { ok: false, problem: "duplicate" };
  return r;
}

/** Plus on a row: one more plate of this dish. A drink with alcohol goes to the bar tally instead. */
export function addDish(dishId: string, qty = 1, who: string | null = null, prep: Prep | null = null): boolean {
  return addOne(dishId, qty, who, prep).ok;
}
/** Same as addDish, with the reason when it didn't go in (a table rule, sold out). Each tap is its own action. */
export function addOne(dishId: string, qty = 1, who: string | null = null, prep: Prep | null = null, opts: { id?: string; meal?: string } = {}): OpResult {
  const d = DISH_BY_ID[dishId];
  if (d?.alcohol) return d.available ? addBar(dishId, who) : { ok: false, problem: "unavailable", dishId };
  return run(opFor("add", { adds: [{ dishId, qty, who, prep }], round: null }, opts), true);
}

/** A stepper tap: one more or one fewer on the latest order, so a tap in one tab never undoes another tab's change. */
export function stepLine(key: string, by: number, opts: { id?: string; meal?: string } = {}): OpResult {
  const line = state.lines.find((l) => l.key === key);
  return run(opFor("step", { key, ident: line ? lineId(line) : null, by }, opts), true);
}

/** An absolute count, checked against the line as this tab last showed it. */
export function setLineQty(key: string, qty: number, opts: { id?: string; meal?: string; ver?: number } = {}): OpResult {
  const seen = opts.ver ?? state.lines.find((l) => l.key === key)?.ver ?? null;
  return run(opFor("setQty", { key, qty, ver: seen }, opts), true);
}

export function setLineWho(key: string, who: string | null) {
  return run(opFor("who", { key, who }), false);
}

/** Settles a line that needs the diner: a changed price, a sold-out dish, an older Jain request. */
export function fixLine(key: string, action: "reprice" | "remove" | "jain-all" | "regular-all"): OpResult {
  return run(opFor("fixLine", { key, action }), true);
}

/**
 * Adds a reviewed round in one step. The same round can't be added twice, and earlier rounds stay.
 * Returns false when it was already added.
 */
export function addRound(id: string, title: string, course: string, adds: { dishId: string; qty: number; who?: string | null; prep?: Prep | null }[]): boolean {
  // Plans may name a dish that has since gone off the menu or a drink with alcohol: leave those out, keep the rest.
  const clean = adds.filter((a) => checkAdd({ ...a, qty: a.qty }, [], state.party).ok);
  return addLines(clean, { id, title, course }).ok;
}

export const roundAdded = (id: string) => state.rounds.some((r) => r.id === id);
export const getRound = (id: string, s: TableState = state) => s.rounds.find((r) => r.id === id) ?? null;
export const roundTotal = (r: { adds: RoundAdd[] }) => r.adds.reduce((t, a) => t + priceOf(a) * a.qty, 0);
export const roundPlates = (r: { adds: RoundAdd[] }) => r.adds.reduce((t, a) => t + a.qty, 0);

export type RoundProblem = AddProblem | "missing" | "unchanged" | "empty";

/**
 * Replaces one saved round with its corrected plates, in one step with one undo. Every plate is checked again
 * against today's menu first; if any fails, the order stays exactly as it was. Other rounds and lines are untouched.
 */
export function replaceRound(id: string, adds: AddRequest[], opts: { held?: readonly string[]; actionId?: string } = {}): OpResult {
  return run(opFor("replaceRound", { round: id, adds, held: opts.held ?? [] }, { id: opts.actionId }), true);
}

/** Takes one round out of the order, leaving every other round and line as it is. */
export function removeRound(id: string): boolean {
  return run(opFor("removeRound", { round: id }), true).ok;
}

/** Undo for one round: an updated round goes back to how it was saved before; a new round comes out. */
export function undoRound(id: string): "reverted" | "removed" | null {
  const round = getRound(id, current());
  if (!round) return null;
  const had = Boolean(round.prev);
  return run(opFor("undoRound", { round: id }), true).ok ? (had ? "reverted" : "removed") : null;
}

// ---------- bar ----------

/** A drink with alcohol goes only to the drinkers-only tally, one line per glass or bottle. */
export function addBar(dishId: string, who: string | null = null): OpResult {
  return run(opFor("barAdd", { dishId, who, key: newKey() }), true);
}
export function assignBar(key: string, who: string | null) {
  run(opFor("barWho", { key, who }), false);
}
export function removeBar(key: string) {
  run(opFor("barRemove", { key }), true);
}

// ---------- shortlist and swipes ----------

export function toggleShortlist(dishId: string) {
  run(opFor("shortlist", { dishId, on: !state.shortlist.includes(dishId) }), true);
}

/** A swipe. Right shortlists, left passes for this round only. Never touches the order. No network. */
export function react(dishId: string, value: "like" | "pass", participant = "me") {
  run(opFor("react", { dishId, value, participant, at: Date.now() }), true);
}

/** Undo the last swipe: the same card comes back and a like leaves the shortlist again. */
export function undoReaction(): Reaction | null {
  const s = current();
  const last = s.reactions.filter((r) => r.round === s.deckRound).at(-1) ?? null;
  if (!last) return null;
  return run(opFor("undoReaction", {}), false).ok ? last : null;
}

/** Passes only last for one deck round. */
export function nextDeckRound() {
  run(opFor("deck", {}), false);
}

export function roundReactions(s: TableState = state) {
  return s.reactions.filter((r) => r.round === s.deckRound && r.session === s.session);
}

// ---------- questions for the server ----------

/** Keeps a question for the server (water, an allergy check). It shows on the server view, never on the bill. */
export function askServer(text: string): OpResult {
  return run(opFor("question", { text, qid: rid(6) }), false);
}
export function dropQuestion(qid: string): OpResult {
  return run(opFor("questionDone", { qid }), false);
}

// ---------- party and names ----------

export function setParty(party: Party) {
  return run(opFor("party", { party }), false);
}
export function setNames(names: string[]) {
  run(opFor("names", { names: [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20) }), false);
}
export function addName(name: string) {
  const n = name.trim();
  if (!n) return;
  const cap = n[0].toUpperCase() + n.slice(1);
  if (!state.names.some((x) => x.toLowerCase() === cap.toLowerCase())) setNames([...state.names, cap]);
}
export function clearReview() {
  run(opFor("clearReview", {}), false);
}

export function clearOrder() {
  run(opFor("clearOrder", {}), true);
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
  run(opFor("decline", { kind }), false);
}
/** "Same meal": the table is still here, so the old session carries on from now. */
export function continueTable() {
  run(opFor("continue", {}), false);
}

/**
 * For the next group at this table: a new meal id, and everything saved for the old meal goes. Another tab
 * still showing the old meal can't save into the new one. "Our usual" stays, and Undo brings the old meal
 * back only while nobody has started on the new one.
 */
export function startNewTable(): OpResult {
  const s = current();
  return run({ id: newActionId(), meal: s.session, kind: "reset", p: { from: s.session, session: rid() } }, true);
}

// ---------- the proposal ----------

/** Keeps the one editable proposal for this meal, or clears it. Not an order change, so there is nothing to undo. */
export function setProposal(p: Omit<Proposal, "meal"> | null, meal?: string) {
  const s = current();
  if (meal && meal !== s.session) return false;
  return run(opFor("proposal", { proposal: p ? { ...p, meal: s.session } : null }, { meal: s.session }), false).ok;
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
  return run(opFor("placed", { course, except: exceptRound ?? null }), false);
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

/**
 * What a draft line needs from the diner before it goes to the server, if anything. Worked out against
 * today's menu each time: a price that moved since the plate was added, a dish that sold out, or a Jain
 * request from an earlier version that couldn't be moved to a listed Jain dish on its own.
 */
export type LineCheck =
  | { kind: "price"; was: number; now: number }
  | { kind: "soldout" }
  | { kind: "jain-split"; jainId: string }
  | { kind: "jain-unlisted" };
export function lineCheck(l: DraftLine, s: TableState = state): LineCheck | null {
  const d = DISH_BY_ID[l.dishId];
  if (!d) return null;
  const placedQty = Math.min(l.qty, s.placed[lineId(l)] ?? 0);
  if (placedQty >= l.qty) return null; // already ordered: history keeps its own price and name
  if (l.prep === "jain" && !jainOk(d)) {
    const jv = jainVersion(d);
    return jv ? { kind: "jain-split", jainId: jv.id } : { kind: "jain-unlisted" };
  }
  if (!d.available) return { kind: "soldout" };
  if (typeof l.price === "number" && l.price !== d.price) return { kind: "price", was: l.price, now: d.price };
  return null;
}

// ---------- totals ----------

export function foodTotal(s: TableState = state) {
  return s.lines.reduce((t, l) => t + priceOf(l) * l.qty, 0);
}
export function barTotal(s: TableState = state) {
  return s.bar.reduce((t, b) => t + (DISH_BY_ID[b.dishId]?.price ?? 0), 0);
}
export const plateCount = (s: TableState = state) => s.lines.reduce((t, l) => t + l.qty, 0) + s.bar.length;

// ---------- our usual ----------

export interface Usual { lines: { dishId: string; qty: number; prep?: Prep | null }[]; at: number }

/** Saves the food only. Drinks with alcohol are never saved into a usual. */
export function saveUsual(): number {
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
    migrateLegacyStorage();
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
  // An older usual may hold a Jain request as a preparation: it comes back as the listed Jain dish where there is one.
  const lines = usual.lines
    .map((l) => {
      const d = DISH_BY_ID[l.dishId];
      if (l.prep === "jain") {
        const jv = d ? jainVersion(d) : null;
        return jv ? { dishId: jv.id, qty: l.qty, prep: null } : null;
      }
      return l;
    })
    .filter((l): l is { dishId: string; qty: number; prep: Prep | null } => Boolean(l && DISH_BY_ID[l.dishId].available));
  const added = addRound(`usual-${usual.at}-${state.session}`, "our usual", "usual", lines);
  if (review.length) run(opFor("review", { items: review }), false);
  return { added, review };
}

/** Test hook: start from a clean table with no storage. */
export function __resetTable() {
  state = fresh();
  history.length = 0;
  unacked = [];
  hydrated = false;
  temporary = false;
  failWrites = 0;
  race = null;
}
/** Test hook: read the saved table as if this tab had just loaded (a second tab, or a reload). */
export function __hydrateForTest(table: string = RESTAURANT.defaultTable) {
  hydrated = false;
  unacked = [];
  hydrateTable(table);
}
/** Test hook: this tab missed every notification and still shows what it last read. */
export function __pretendAsleep(): TableState {
  return state;
}
