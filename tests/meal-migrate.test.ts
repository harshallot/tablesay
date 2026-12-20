// The v2 → v3 import: read-only, idempotent, and never a guessed audience.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { importV2, importedMealId, migrateV2 } from "../src/lib/meal/migrate";
import { mealKey } from "../src/lib/meal/store";
import { EMPTY_PARTY } from "../src/lib/party";
import type { TableState } from "../src/lib/table";

const v2 = (over: Partial<TableState> = {}): TableState => ({
  v: 2, rev: 3, stamp: "s", table: "7", session: "abc", lines: [], bar: [], shortlist: [], reactions: [], deckRound: 1, rounds: [], names: [],
  party: EMPTY_PARTY, review: [], lastActionAt: null, declined: [], placed: {}, proposal: null, ops: [], questions: [], ...over,
});

beforeEach(() => localStorage.clear());

test("a v2 draft keeps its lines and prices; a table with no diet groups puts shared lines with the table", () => {
  const t = v2({ lines: [
    { key: "k1", dishId: "chicken-lollipop", qty: 2, who: null, round: "r-starters", price: 380, ver: 1 },
    { key: "k2", dishId: "paneer-tikka", qty: 1, who: null, round: "r-starters", ver: 1 },
  ], rounds: [{ id: "r-starters", title: "Starters", course: "starters", at: 0, adds: [] }], placed: { "chicken-lollipop|||": 1 } });
  const m = migrateV2(t);
  assert.deepEqual(m.lines.map((l) => [l.dishId, l.qty, l.pricePaise, l.status, l.audienceIds]), [
    ["chicken-lollipop", 2, 38000, "saved", ["aud_table"]],
    ["paneer-tikka", 1, 42000, "saved", ["aud_table"]],
  ]);
  assert.deepEqual(m.rounds.map((r) => r.title), ["Starters"]);
  assert.deepEqual(m.pending, []);
  assert.deepEqual(m.placedCounts, { "l_v2_k1": 1 });
});

test("a line whose audience is unclear is held for review, never given to a guessed audience", () => {
  const party = { ...EMPTY_PARTY, total: 6, veg: 2, jain: 2, rest: 4 };
  const m = migrateV2(v2({ party, lines: [
    { key: "k1", dishId: "garlic-naan", qty: 1, who: "Harshal", round: null, ver: 1 },
    { key: "k2", dishId: "jain-paneer-tikka", qty: 1, who: null, round: null, ver: 1 },
  ] }));
  assert.deepEqual(m.lines.map((l) => [l.status, l.heldReason, l.audienceIds]), [["held", "review", []], ["held", "review", []]]);
  assert.equal(m.lines[0].note, "For Harshal");
  assert.deepEqual(m.audiences.map((a) => [a.id, a.count, a.rules]), [["aud_table", 6, []], ["aud_veg", 2, ["veg"]], ["aud_jain", 2, ["jain"]], ["aud_rest", 4, ["nonveg_ok"]]]);
});

test("allergies become restrictions with a table hold; importing reads the v2 table and never changes it", () => {
  const t = v2({ party: { ...EMPTY_PARTY, allergies: [{ allergen: "peanut", count: 1 }] } });
  const frozen = JSON.stringify(t);
  const m = migrateV2(t);
  assert.deepEqual(m.holds.map((h) => [h.scope, h.reason]), [["table", "allergy"]]);
  assert.equal(JSON.stringify(t), frozen);
  assert.equal(importedMealId(t), "meal_v2_7_abc");
});

test("importing twice changes nothing", () => {
  const t = v2({ lines: [{ key: "k1", dishId: "chicken-lollipop", qty: 2, who: null, round: null, ver: 1 }] });
  assert.deepEqual(migrateV2(t), migrateV2(t));
  const id = importV2(t)!;
  const first = localStorage.getItem(mealKey(id));
  assert.equal(importV2({ ...t, lines: [] }), id);
  assert.equal(localStorage.getItem(mealKey(id)), first);
});
