import { createContext, useContext, useSyncExternalStore } from "react";
import { DISH_BY_ID } from "../data/menu";
import type { Party } from "./party";

/** A tiny external store, so generated components can share totals without React prop drilling. */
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

export type Picks = Record<string, { dishId: string; qty: number }>;
export const planStore = createStore<Picks>({});

export function setPick(key: string, dishId: string, qty: number) {
  planStore.set({ ...planStore.get(), [key]: { dishId, qty } });
}
export function dropPick(key: string) {
  const next = { ...planStore.get() };
  delete next[key];
  planStore.set(next);
}
export function usePicks(): Picks {
  return useSyncExternalStore(planStore.subscribe, planStore.get, planStore.get);
}
export function planTotal(picks: Picks): number {
  return Object.values(picks).reduce((s, p) => s + (DISH_BY_ID[p.dishId]?.price ?? 0) * p.qty, 0);
}

export const PartyContext = createContext<Party | null>(null);
export const useParty = () => useContext(PartyContext);

export interface TrayApi {
  add: (items: { dishId: string; qty: number }[], from?: string) => void;
}
export const TrayContext = createContext<TrayApi>({ add: () => {} });
export const useTray = () => useContext(TrayContext);
