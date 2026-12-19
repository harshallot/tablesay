// A dish someone tapped that the table's own rule doesn't allow ("both Jain" and Garlic Naan). Every add path
// reports it the same way; one sheet offers dishes that fit, Skip, or correcting who the rule covers.
import { useSyncExternalStore } from "react";

export interface Hold { dishId: string; qty: number; rule: "jain" | "veg" }
let current: Hold | null = null;
const subs = new Set<() => void>();
export function openHold(h: Hold) {
  current = h;
  subs.forEach((f) => f());
}
export function closeHold() {
  current = null;
  subs.forEach((f) => f());
}
export function useHold() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => current, () => null);
}
