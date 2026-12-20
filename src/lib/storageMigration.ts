// One-time move of saved tables and "our usual" from the app's old storage prefix to "tablesay".
// This is the only module that may name the old prefix. It copies, never deletes: the old keys stay
// in place so Preview 2 (and a rollback) still read them. A marker makes it run once per browser, so
// a later load never brings an old draft back after the new one has been cleared.
import { RESTAURANT } from "../data/theme";

export const LEGACY_PREFIX = "menu-sagar"; // the previous app's prefix
const OLD = LEGACY_PREFIX;
const MARKER = `${RESTAURANT.storagePrefix}:migrated-v1`;

/** Copies `<old>:table:<t>` and `<old>:usual` to the new prefix. Safe to call on every load. */
export function migrateLegacyStorage(): void {
  if (typeof window === "undefined") return;
  try {
    if (localStorage.getItem(MARKER) === "1") return;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`${OLD}:table:`) || k === `${OLD}:usual`)) keys.push(k);
    }
    for (const k of keys) {
      const next = `${RESTAURANT.storagePrefix}${k.slice(OLD.length)}`;
      const value = localStorage.getItem(k);
      if (value !== null && localStorage.getItem(next) === null) localStorage.setItem(next, value);
    }
    localStorage.setItem(MARKER, "1");
  } catch {
    /* storage refused: try again on the next load */
  }
}
