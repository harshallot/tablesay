// The meal store: localStorage v3, reloads, cross-tab replay, failed writes, the channel ping and useMeal.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { reduce } from "../src/lib/meal/reduce";
import {
  __failMealWrites, __resetMealStore, adoptMeal, commit, freshMeal, getMeal, hydrateMeal, isMealTemporary, mealKey, newOpId, opFor, refreshMeal, startNewMeal, subscribeMeal, useMeal,
} from "../src/lib/meal/store";
import type { Meal } from "../src/lib/meal/types";
import { guest, stage } from "./meal/helpers";

beforeEach(() => {
  localStorage.clear();
  __resetMealStore();
});

const stored = (m: Meal) => JSON.parse(localStorage.getItem(mealKey(m.mealId))!) as Meal;

test("freshMeal, newOpId and mealKey: an empty v3 meal with one root audience; op ids never repeat", () => {
  const m = freshMeal("7", "meal_x");
  assert.deepEqual([m.v, m.mealId, m.table, m.locale, m.audiences.map((a) => a.relation.kind)], [3, "meal_x", "7", "en", ["root"]]);
  assert.notEqual(newOpId(), newOpId());
  assert.equal(mealKey("meal_x"), "tablesay:meal:meal_x");
});

test("hydrateMeal and commit: a change is saved under the visit and meal keys and survives a reload", () => {
  const m = hydrateMeal("7");
  assert.equal(isMealTemporary(), false);
  assert.equal(commit(opFor(stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 2 }]))).ok, true);
  assert.equal(localStorage.getItem("tablesay:visit:7"), m.mealId);
  assert.equal(stored(m).lines[0].qty, 2);
  __resetMealStore();
  const again = hydrateMeal("7");
  assert.equal(again.mealId, m.mealId);
  assert.deepEqual(getMeal().lines.map((l) => l.lineId), ["A"]);
});

test("loading an older v3 meal defaults pending questions to an empty list", () => {
  const m = hydrateMeal("7");
  assert.ok(commit(opFor(stage("r1", [{ lineId: "A", dishId: "chaas", qty: 2 }]))).ok);
  const { pending, ...legacy } = stored(m);
  assert.deepEqual(pending, []);
  localStorage.setItem(mealKey(m.mealId), JSON.stringify(legacy));
  __resetMealStore();
  assert.deepEqual(hydrateMeal("7"), { ...legacy, pending: [] });
});

test("undo works after a reload, scoped to its round", () => {
  hydrateMeal("7");
  commit(opFor(stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }])));
  commit(opFor(stage("r2", [{ lineId: "B", dishId: "paneer-tikka", qty: 1 }])));
  __resetMealStore();
  hydrateMeal("7");
  assert.equal(commit(opFor({ kind: "undo", roundId: "r1" })).ok, true);
  assert.deepEqual(getMeal().lines.map((l) => l.lineId), ["B"]);
});

test("a failed write keeps the previous meal, in memory and in storage, and says so", () => {
  const m = hydrateMeal("7");
  commit(opFor(stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }])));
  const before = localStorage.getItem(mealKey(m.mealId));
  const mem = getMeal();
  __failMealWrites(1);
  assert.deepEqual(commit(opFor({ kind: "step", lineId: "A", delta: 1 })), { ok: false, problem: "storage" });
  assert.equal(getMeal(), mem);
  assert.equal(localStorage.getItem(mealKey(m.mealId)), before);
});

test("cross-tab: a write from another tab is adopted, and this tab's op that it left out is applied again", () => {
  const m = hydrateMeal("7");
  commit(opFor(stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }])));
  const base = stored(m);
  // This tab steps A; another tab, still on `base`, adds a dish and overwrites storage without our step.
  commit(opFor({ kind: "step", lineId: "A", delta: 1 }));
  const other = reduce(base, { ...stage("r1", [{ lineId: "B", dishId: "paneer-tikka", qty: 1 }]), opId: "other-tab", mealId: base.mealId, baseRev: base.rev } as never);
  assert.ok(other.ok);
  localStorage.setItem(mealKey(m.mealId), JSON.stringify(other.next));
  const now = refreshMeal();
  assert.deepEqual(now.lines.map((l) => [l.lineId, l.qty]), [["A", 2], ["B", 1]], "both tabs' changes are kept");
  assert.deepEqual(stored(m).lines.map((l) => [l.lineId, l.qty]), [["A", 2], ["B", 1]]);
});

test("a write pings other tabs on the tablesay channel; subscribers hear about it", async () => {
  const m = hydrateMeal("7");
  const heard: unknown[] = [];
  const ch = new BroadcastChannel("tablesay");
  ch.onmessage = (e) => heard.push(e.data);
  let calls = 0;
  const off = subscribeMeal(() => calls++);
  commit(opFor(stage("r1", [{ dishId: "chicken-lollipop", qty: 1 }])));
  await new Promise((r) => setTimeout(r, 50));
  ch.close();
  off();
  assert.deepEqual(heard, [{ mealId: m.mealId, rev: 1 }]);
  assert.equal(calls, 1);
});

test("temporary mode: a browser that refuses storage keeps the meal in this tab only", () => {
  const real = globalThis.localStorage;
  (globalThis as unknown as { localStorage: Storage }).localStorage = { ...real, setItem: () => { throw new Error("denied"); }, getItem: () => null, removeItem: () => {} } as unknown as Storage;
  try {
    hydrateMeal("7");
    assert.equal(isMealTemporary(), true);
    assert.equal(commit(opFor(stage("r1", [{ dishId: "chicken-lollipop", qty: 1 }]))).ok, true);
    assert.equal(getMeal().lines.length, 1);
  } finally {
    (globalThis as unknown as { localStorage: Storage }).localStorage = real;
  }
});

test("startNewMeal rotates the meal and leaves the old one saved; adoptMeal only takes an untouched table", () => {
  const m = hydrateMeal("7");
  commit(opFor(stage("r1", [{ dishId: "chicken-lollipop", qty: 1 }])));
  const next = startNewMeal();
  assert.notEqual(next.mealId, m.mealId);
  assert.ok(localStorage.getItem(mealKey(m.mealId)), "never deleted in place");
  assert.equal(localStorage.getItem("tablesay:visit:7"), next.mealId);
  const imported = { ...freshMeal("7", "meal_imported"), lines: [] };
  assert.equal(adoptMeal(imported), true);
  assert.equal(getMeal().mealId, "meal_imported");
  commit(opFor({ kind: "party", total: 4, source: guest }));
  assert.equal(adoptMeal({ ...freshMeal("7", "meal_other") }), false, "a meal with changes is never replaced");
});

test("useMeal renders a selection of the meal", () => {
  const C = () => createElement("span", null, useMeal((m) => m.lines.length));
  assert.equal(renderToStaticMarkup(createElement(C)), "<span>0</span>");
});
