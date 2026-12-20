// The V4 meal store: localStorage, the same patterns as src/lib/table.ts. Every change is one op through
// reduce against the latest saved meal; a tab whose write another tab replaced re-applies its own ops on top;
// a browser that refuses storage keeps the meal in this tab only. Other tabs hear about a write on the
// "tablesay" BroadcastChannel and through the storage event.
import { useRef, useSyncExternalStore } from "react";
import { RESTAURANT } from "../../data/theme";
import { reduce } from "./reduce";
import type { Meal, Op, OpBody, OpResult } from "./types";

export const MENU_VERSION = "2026-12-19";
export const REGISTRY_VERSION = "tablesay@1";

const visitKey = (table: string) => `${RESTAURANT.storagePrefix}:visit:${table}`;
export const mealKey = (mealId: string) => `${RESTAURANT.storagePrefix}:meal:${mealId}`;

const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
/** A fresh op id: one per deliberate action. A retry of the same action reuses it. */
export const newOpId = () => `op_${uuid()}`;

/** An empty meal for a table, with one root audience: everyone at the table. */
export function freshMeal(table: string = RESTAURANT.defaultTable, mealId: string = `meal_${uuid()}`): Meal {
  return {
    v: 3, mealId, table, rev: 0, stamp: "", menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en",
    party: { total: null, source: { kind: "host" } },
    audiences: [{ id: "aud_table", count: null, relation: { kind: "root" }, rules: [], source: { kind: "host" } }],
    constraints: [], tasks: [], lines: [], rounds: [], turns: [], holds: [], declined: [], ops: {}, undo: [],
  };
}

let state: Meal = freshMeal("server", "meal_server");
const SERVER_MEAL = state;
let hydrated = false;
let temporary = false;
let unacked: Op[] = [];
let failWrites = 0;
const subs = new Set<() => void>();
let channel: BroadcastChannel | null = null;

const notify = () => subs.forEach((f) => f());

/** Test hook: the next `n` saves fail as if storage were full. */
export function __failMealWrites(n: number) {
  failWrites = n;
}
/** Test hook: forget this tab's meal and listeners, as after a reload. Storage is left as it is. */
export function __resetMealStore() {
  state = SERVER_MEAL;
  hydrated = false;
  temporary = false;
  unacked = [];
  failWrites = 0;
  channel?.close();
  channel = null;
}

function readMeal(mealId: string): Meal | null {
  try {
    const raw = localStorage.getItem(mealKey(mealId));
    if (!raw) return null;
    const m = JSON.parse(raw) as Meal;
    return m && m.v === 3 && m.mealId === mealId && Array.isArray(m.lines) ? m : null;
  } catch {
    return null; // a broken save starts a fresh meal; the old key is left alone
  }
}

/** Saves a meal. False when the browser refused it: the change then didn't happen. */
function write(m: Meal): boolean {
  if (temporary || typeof window === "undefined") return true;
  try {
    if (failWrites > 0) {
      failWrites--;
      throw new Error("QuotaExceededError");
    }
    localStorage.setItem(mealKey(m.mealId), JSON.stringify(m));
    localStorage.setItem(visitKey(m.table), m.mealId);
    channel?.postMessage({ mealId: m.mealId, rev: m.rev });
    return true;
  } catch {
    return false;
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

/** The latest saved meal, with any of this tab's ops that another tab's write left out applied again. */
function current(): Meal {
  if (!hydrated || temporary || typeof window === "undefined") return state;
  const saved = readMeal(state.mealId);
  if (saved && saved.stamp !== state.stamp) state = saved;
  if (unacked.length) {
    let m = state;
    const keep: Op[] = [];
    for (const op of unacked) {
      if (m.ops[op.opId]) continue; // saved already
      const r = reduce(m, op);
      if (!r.ok) continue; // no longer fits: the latest meal wins, nothing is forced
      m = r.next;
      keep.push(op);
    }
    unacked = keep;
    if (m !== state && write(m)) state = m;
  }
  return state;
}

const sync = () => {
  const before = state;
  current();
  if (state !== before) notify();
};

/** Reads this table's meal once, on the client. Later changes from other tabs arrive by event. */
export function hydrateMeal(table: string = RESTAURANT.defaultTable): Meal {
  if (hydrated || typeof window === "undefined") return state;
  hydrated = true;
  temporary = !storageWorks();
  if (temporary) {
    state = freshMeal(table);
    notify();
    return state;
  }
  let id: string | null = null;
  try {
    id = localStorage.getItem(visitKey(table));
  } catch {
    id = null;
  }
  state = (id && readMeal(id)) || freshMeal(table);
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(RESTAURANT.storagePrefix);
    (channel as unknown as { unref?: () => void }).unref?.();
    channel.onmessage = (e: MessageEvent<{ mealId?: string }>) => e.data?.mealId === state.mealId && sync();
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("storage", (e) => e.key === mealKey(state.mealId) && sync());
    window.addEventListener("focus", sync);
  }
  notify();
  return state;
}

/**
 * Commits one op against the latest meal. This is the store's only write; phase 3's dispatcher is its only
 * caller. A replay of an op id returns the stored result; a failed write leaves the meal as it was.
 */
export function commit(op: Op): OpResult {
  const m = current();
  const r = reduce(m, op);
  if (!r.ok) return { ok: false, problem: r.problem, detail: r.detail };
  if (r.duplicate) return { ok: true, label: r.label };
  if (!write(r.next)) return { ok: false, problem: "storage" };
  state = r.next;
  if (!temporary && typeof window !== "undefined") unacked = [...unacked, op].slice(-50);
  notify();
  return { ok: true, label: r.label };
}

/** Builds an op for the meal this tab shows, against its current revision. */
export function opFor<B extends OpBody>(body: B, o: { opId?: string; expectedVer?: number; at?: number } = {}): Op {
  return { ...body, opId: o.opId ?? newOpId(), mealId: state.mealId, baseRev: state.rev, ...(o.expectedVer !== undefined ? { expectedVer: o.expectedVer } : {}), ...(o.at !== undefined ? { at: o.at } : {}) } as Op;
}

/** Starts a new meal at this table. The old meal stays saved as it was; nothing is deleted in place. */
export function startNewMeal(): Meal {
  const next = freshMeal(state.table);
  if (!write(next)) return state;
  state = next;
  unacked = [];
  notify();
  return state;
}

/** Puts a whole meal in place, for the one-time v2 import. Refused when this table already has a meal with ops. */
export function adoptMeal(m: Meal): boolean {
  const cur = current();
  if (cur.mealId === m.mealId) return false;
  if (Object.keys(cur.ops).length) return false;
  if (!write(m)) return false;
  state = m;
  notify();
  return true;
}

export const getMeal = () => state;
export const isMealTemporary = () => temporary;
export const refreshMeal = () => {
  sync();
  return state;
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const subscribeMeal = subscribe;

/** A selection from the meal that re-renders only when the selection changes. */
export function useMeal<T>(select: (m: Meal) => T, equal: (a: T, b: T) => boolean = Object.is): T {
  const cache = useRef<{ meal: Meal; value: T } | null>(null);
  const read = (m: Meal) => {
    const c = cache.current;
    if (c && c.meal === m) return c.value;
    const value = select(m);
    if (c && equal(c.value, value)) {
      cache.current = { meal: m, value: c.value };
      return c.value;
    }
    cache.current = { meal: m, value };
    return value;
  };
  return useSyncExternalStore(subscribe, () => read(state), () => read(SERVER_MEAL));
}
