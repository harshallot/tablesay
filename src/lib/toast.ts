// One short message at a time, with an optional undo. No dependencies.
import { useSyncExternalStore } from "react";

export interface Toast { id: number; text: string; undo?: () => void }
let current: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let id = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function showToast(text: string, undo?: () => void, ms = 4000) {
  current = { id: ++id, text, undo };
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    current = null;
    emit();
  }, ms);
  emit();
}
export function hideToast() {
  current = null;
  if (timer) clearTimeout(timer);
  emit();
}
export function useToast() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => null,
  );
}
