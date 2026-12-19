"use client";
// Shared state for one rendered plan. The model only chooses dishes and words; plate counts, shares
// and totals are worked out here from the menu data, on every change.
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { DISH_BY_ID } from "../data/menu";
import { allocate, computeQuantities, type Allocation, type PlateLine } from "./allocate";
import type { Party } from "./party";
import { startNewTable } from "./table";

export type { Picks };
export interface PlanPick { dishId: string; hint: number; override: number | null; each: boolean }
type Picks = Record<string, PlanPick>;

function createStore<T>(initial: T) {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set: (next: T) => {
      state = next;
      subs.forEach((f) => f());
    },
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}

export const planStore = createStore<Picks>({});
const EMPTY: Picks = {};

export function setPick(key: string, pick: Omit<PlanPick, "override"> & { override?: number | null }) {
  const cur = planStore.get()[key];
  // A swap to another dish starts that line fresh; otherwise a hand-set count stays.
  const override = pick.override !== undefined ? pick.override : cur && cur.dishId === pick.dishId ? cur.override : null;
  if (cur && cur.dishId !== pick.dishId && cur.override !== null) {
    clearOverrides(); // a swap changes the mix, so the table is counted again from scratch
  }
  const nextPick: PlanPick = { dishId: pick.dishId, hint: pick.hint, each: pick.each, override: cur && cur.dishId !== pick.dishId ? null : override };
  const now = planStore.get()[key];
  if (now && now.dishId === nextPick.dishId && now.hint === nextPick.hint && now.override === nextPick.override && now.each === nextPick.each) return;
  planStore.set({ ...planStore.get(), [key]: nextPick });
}
export function dropPick(key: string) {
  if (!planStore.get()[key]) return;
  const next = { ...planStore.get() };
  delete next[key];
  planStore.set(next);
}
/**
 * A hand edit changes only the line that was edited: every other pick keeps the count it shows right now,
 * instead of being recomputed around the edit. Rebalance (clearOverrides) is the separate way back to auto.
 */
export function freezePicks(picks: Picks, qty: Record<string, number>, key: string, n: number): Picks {
  const out: Picks = {};
  for (const [k, p] of Object.entries(picks)) out[k] = { ...p, override: k === key ? n : p.override ?? qty[k] ?? 0 };
  return out;
}
export function setOverride(key: string, n: number, qty: Record<string, number>) {
  planStore.set(freezePicks(planStore.get(), qty, key, Math.max(0, Math.min(40, n))));
}
export function clearOverrides() {
  const next: Picks = {};
  for (const [k, p] of Object.entries(planStore.get())) next[k] = { ...p, override: null };
  planStore.set(next);
}
/** A new group sits down: the saved table and any plan on screen both start empty. */
export function startFresh(): boolean {
  const r = startNewTable();
  if (r.ok) planStore.set({});
  return r.ok;
}
/** What the plan shows right now, so an edit can be cancelled back to it. */
export const snapshotPicks = () => planStore.get();
export const restorePicks = (picks: Picks) => planStore.set(picks);
/** Sets every pick to the count a saved round holds, so an edit starts from what was saved, not from the plan. */
export function matchPicks(adds: { dishId: string; qty: number }[]) {
  const byDish = new Map<string, number>();
  for (const a of adds) byDish.set(a.dishId, (byDish.get(a.dishId) ?? 0) + a.qty);
  const seen = new Set<string>();
  const out: Picks = {};
  for (const [k, p] of Object.entries(planStore.get())) {
    out[k] = { ...p, override: seen.has(p.dishId) ? 0 : byDish.get(p.dishId) ?? 0 };
    seen.add(p.dishId);
  }
  planStore.set(out);
}
export const hasOverrides = (picks: Picks) => Object.values(picks).some((p) => p.override !== null);

export function usePicks(): Picks {
  return useSyncExternalStore(planStore.subscribe, planStore.get, () => EMPTY);
}

export interface PlanContextValue {
  party: Party;
  allowed: Set<string>; // dish ids the server offered for this round; anything else is ignored
  roundId: string;
  course: "starters" | "mains";
  scale: number; // how hungry: light, regular or hungry
  checking: boolean; // a budgeted plan is still being checked
  /** Opens the order review (the draft a server reads). */
  onReviewOrder?: () => void;
  /** Starts the next course in one tap, keeping the party, notes, budget and earlier rounds. */
  onNextCourse?: (next: "mains" | "desserts") => void;
  /** Back to the menu with the order kept. */
  onLater?: () => void;
}
export const PlanContext = createContext<PlanContextValue | null>(null);
export const usePlanContext = () => useContext(PlanContext);

/** Plates per pick: shared dishes are counted for the table, per-person items keep their count. */
export function resolveLines(picks: Picks, party: Party, scale = 1): Record<string, number> {
  const entries = Object.entries(picks);
  const sharedIds = [...new Set(entries.filter(([, p]) => !p.each && p.override === null).map(([, p]) => p.dishId))];
  const auto = new Map(computeQuantities(sharedIds, party, scale).map((l) => [l.dishId, l.qty]));
  const seen = new Set<string>();
  const out: Record<string, number> = {};
  for (const [key, p] of entries) {
    if (p.override !== null) out[key] = p.override;
    else if (p.each) out[key] = Math.max(1, Math.round(p.hint));
    else if (seen.has(p.dishId)) out[key] = 0; // a dish named twice is counted once
    else out[key] = Math.max(1, auto.get(p.dishId) ?? 1);
    seen.add(p.dishId);
  }
  return out;
}

export function usePlanLines(): { qty: Record<string, number>; lines: PlateLine[]; shared: Allocation | null; total: number } {
  const picks = usePicks();
  const ctx = usePlanContext();
  return useMemo(() => {
    const party = ctx?.party;
    if (!party) return { qty: {}, lines: [], shared: null, total: 0 };
    const qty = resolveLines(picks, party, ctx.scale);
    const merged = new Map<string, number>();
    for (const [key, p] of Object.entries(picks)) merged.set(p.dishId, (merged.get(p.dishId) ?? 0) + (qty[key] ?? 0));
    const lines = [...merged].filter(([, n]) => n > 0).map(([dishId, n]) => ({ dishId, qty: n }));
    const sharedLines = lines.filter((l) => !Object.values(picks).find((p) => p.dishId === l.dishId)?.each);
    const total = lines.reduce((s, l) => s + (DISH_BY_ID[l.dishId]?.price ?? 0) * l.qty, 0);
    return { qty, lines, shared: allocate(sharedLines, party), total };
  }, [picks, ctx]);
}
