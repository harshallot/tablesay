// The meal record's versions and an empty meal. No React and no storage, so the server can import it too.
import { RESTAURANT } from "../../data/theme";
import type { Meal } from "./types";

export const MENU_VERSION = "2026-12-19";
export const REGISTRY_VERSION = "tablesay@3";

export const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
/** A fresh op id: one per deliberate action. A retry of the same action reuses it. */
export const newOpId = () => `op_${uuid()}`;

/** An empty meal for a table, with one root audience: everyone at the table. */
export function freshMeal(table: string = RESTAURANT.defaultTable, mealId: string = `meal_${uuid()}`): Meal {
  return {
    v: 3, mealId, table, rev: 0, stamp: "", menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en",
    party: { total: null, source: { kind: "host" } },
    audiences: [{ id: "aud_table", count: null, relation: { kind: "root" }, rules: [], source: { kind: "host" } }],
    constraints: [], tasks: [], pending: [], lines: [], rounds: [], turns: [], holds: [], declined: [], ops: {}, undo: [],
  };
}

