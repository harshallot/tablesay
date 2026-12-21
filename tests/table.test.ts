import { flush } from "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { parseBreads } from "../src/lib/party";
import {
  __resetTable, addBar, addDish, addRound, assignBar, barTotal, foodTotal, getTable, hydrateTable, react, restoreUsual,
  readUsual, saveUsual, setParty, startNewTable, tableInUse, undo, undoReaction,
} from "../src/lib/table";

beforeEach(() => {
  localStorage.clear();
  __resetTable();
  hydrateTable("7");
});

test("plus adds a plate; undo takes it back", () => {
  addDish("paneer-tikka");
  addDish("paneer-tikka");
  assert.equal(getTable().lines[0].qty, 2);
  undo();
  assert.equal(getTable().lines[0].qty, 1);
});

test("a right swipe shortlists but never adds to the order; undo restores the same card", () => {
  react("chicken-lollipop", "like");
  assert.deepEqual(getTable().shortlist, ["chicken-lollipop"]);
  assert.equal(getTable().lines.length, 0);
  const r = undoReaction();
  assert.equal(r?.dishId, "chicken-lollipop");
  assert.deepEqual(getTable().shortlist, []);
  assert.equal(getTable().reactions.length, 0);
});

test("a reviewed round adds once, however many taps, and keeps earlier rounds", () => {
  addDish("masala-papad");
  assert.equal(addRound("starters-1", "Starters for six", "starters", [{ dishId: "paneer-tikka", qty: 2 }, { dishId: "chicken-lollipop", qty: 1 }]), true);
  assert.equal(addRound("starters-1", "Starters for six", "starters", [{ dishId: "paneer-tikka", qty: 2 }, { dishId: "chicken-lollipop", qty: 1 }]), false);
  assert.equal(foodTotal(), 1230 + DISH_BY_ID["masala-papad"].price);
  assert.equal(getTable().rounds.length, 1);
});

test("breads by name: 2 Butter Roti + 1 extra Garlic Naan = ₹215", () => {
  const asks = parseBreads("One garlic naan for Harshal, two butter roti for Rahul");
  assert.deepEqual(asks, [{ who: "Harshal", dishId: "garlic-naan", qty: 1 }, { who: "Rahul", dishId: "butter-roti", qty: 2 }]);
  for (const a of asks) addDish(a.dishId, a.qty, a.who);
  assert.equal(foodTotal(), 105 + 110);
  const more = parseBreads("One more naan", ["garlic-naan", "butter-roti"]);
  assert.deepEqual(more, [{ who: null, dishId: "garlic-naan", qty: 1 }]);
  addDish(more[0].dishId, more[0].qty, more[0].who);
  assert.equal(foodTotal(), 215 + 105);
});

test("bar tally: one ₹285 lager, assigned to one person only, never in food or the usual", () => {
  addDish("paneer-tikka");
  assert.equal(addDish("lager"), true); // routed to the bar tally
  assert.equal(getTable().lines.length, 1);
  assert.equal(barTotal(), 285);
  const key = getTable().bar[0].key;
  assignBar(key, "Rahul");
  assert.equal(getTable().bar.filter((b) => b.who === "Rahul").length, 1);
  assert.equal(foodTotal(), 420);
  assert.equal(addRound("r", "x", "starters", [{ dishId: "lager", qty: 1 }]), false); // a plan can't add alcohol
  saveUsual();
  const saved = JSON.parse(localStorage.getItem("tablesay:usual")!);
  assert.deepEqual(saved.lines, [{ dishId: "paneer-tikka", qty: 1 }]);
});

test("our usual restores once, and old Kesar Lantern saves migrate", () => {
  localStorage.setItem("kesar-lantern-usual", JSON.stringify([{ dishId: "b3", qty: 2 }, { dishId: "x2", qty: 1 }]));
  const r = restoreUsual();
  assert.equal(r.added, true);
  assert.deepEqual(r.review, ["Kesar Phirni"]);
  assert.equal(getTable().lines[0].dishId, "garlic-naan");
  assert.equal(restoreUsual().added, false);
  addBar("whisky");
  assert.ok(!getTable().lines.some((l) => l.dishId === "whisky"));
});

test("the draft and shortlist survive a reload", async () => {
  addDish("vada-pav");
  react("dahi-puri", "like");
  await flush();
  __resetTable();
  hydrateTable("7");
  assert.equal(getTable().lines[0]?.dishId, "vada-pav");
  assert.deepEqual(getTable().shortlist, ["dahi-puri"]);
});

test("Start a new table empties the saved table, keeps our usual, and undo brings it back", async () => {
  addDish("vada-pav");
  react("dahi-puri", "like");
  setParty({ ...getTable().party, total: 6, veg: 2 });
  saveUsual();
  assert.equal(tableInUse(), true);
  const before = getTable().session;
  startNewTable();
  assert.equal(tableInUse(), false);
  assert.notEqual(getTable().session, before);
  await flush();
  __resetTable();
  hydrateTable("7");
  assert.equal(tableInUse(), false);
  assert.ok(readUsual().usual);
  startNewTable();
  addDish("vada-pav");
  startNewTable();
  assert.equal(undo(), "Started a new table");
  assert.equal(getTable().lines[0]?.dishId, "vada-pav");
});
