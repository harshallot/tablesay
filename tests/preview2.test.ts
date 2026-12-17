// Preview 2 regressions and typed fixtures, seeded with menu ids so model variation can't hide a failure.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { EMPTY_PARTY, parseBreads, parseNote, readyToPlan, suitsLabel, summary } from "../src/lib/party";
import { allocate, computeQuantities, eachLabel, withPrep } from "../src/lib/allocate";
import { freezePicks, resolveLines, type PlanPick } from "../src/lib/stores";
import { eligible, isRice } from "../src/lib/candidates";
import { __resetTable, addDish, addRound, foodTotal, getTable, prepNote, readUsual, restoreUsual, saveUsual } from "../src/lib/table";

beforeEach(() => {
  __resetTable();
  localStorage.clear();
});

const price = (qty: Record<string, number>, picks: Record<string, PlanPick>) =>
  Object.entries(qty).reduce((s, [k, n]) => s + DISH_BY_ID[picks[k].dishId].price * n, 0);
const auto = (dishId: string): PlanPick => ({ dishId, hint: 1, override: null, each: false });

test("minus one corn plate changes only that line: ₹1,485 to ₹1,160, chicken stays at one", () => {
  const picks = { a: auto("paneer-tikka"), b: auto("corn-cheese-balls"), c: auto("chicken-tikka") };
  const shown = { a: 1, b: 2, c: 1 };
  assert.equal(price(shown, picks), 1485);
  const after = freezePicks(picks, shown, "b", 1);
  const qty = resolveLines(after, { ...EMPTY_PARTY, total: 6, veg: 2, others: "both" });
  assert.deepEqual(qty, { a: 1, b: 1, c: 1 });
  assert.equal(price(qty, after), 1160);
});

test("minus paneer alone leaves corn and chicken where they were", () => {
  const picks = { a: auto("paneer-tikka"), b: auto("corn-cheese-balls"), c: auto("chicken-tikka") };
  const after = freezePicks(picks, { a: 1, b: 2, c: 1 }, "a", 0);
  assert.deepEqual(resolveLines(after, { ...EMPTY_PARTY, total: 6, veg: 2, others: "both" }), { a: 0, b: 2, c: 1 });
});

test("four six-piece plates for six at three each: 18 allocated, 6 spare", () => {
  const a = allocate([{ dishId: "paneer-tikka", qty: 4 }], { ...EMPTY_PARTY, total: 6, others: "both" });
  const d = a.dishes.find((x) => x.dishId === "paneer-tikka")!;
  assert.deepEqual([d.available, d.allocated, d.spare], [24, 18, 6]);
  assert.equal(d.allocated + d.spare, d.available);
});

test("sharing: 2 veg + 4 who share gives ₹1,230 (₹205 each); 4 chicken-only gives ₹1,200 (₹200 each)", () => {
  const ids = ["paneer-tikka", "chicken-lollipop"];
  const sum = (ls: { dishId: string; qty: number }[]) => ls.reduce((s, l) => s + DISH_BY_ID[l.dishId].price * l.qty, 0);
  const share = computeQuantities(ids, { ...EMPTY_PARTY, total: 6, veg: 2, others: "both" });
  assert.deepEqual(share, [{ dishId: "paneer-tikka", qty: 2 }, { dishId: "chicken-lollipop", qty: 1 }]);
  assert.equal(sum(share), 1230);
  assert.equal(eachLabel(1230, 6), "₹205");
  const only = computeQuantities(ids, { ...EMPTY_PARTY, total: 6, veg: 2, others: "chicken" });
  assert.deepEqual(only, [{ dishId: "paneer-tikka", qty: 1 }, { dishId: "chicken-lollipop", qty: 2 }]);
  assert.equal(sum(only), 1200);
  assert.equal(eachLabel(1200, 6), "₹200");
});

test("french fries are never 'Everyone' at a mixed Jain table", () => {
  const p = { ...EMPTY_PARTY, total: 4, veg: 2, jain: 1, others: "both" as const };
  assert.notEqual(suitsLabel(DISH_BY_ID["french-fries"], p), "Everyone");
  assert.equal(suitsLabel(DISH_BY_ID["chicken-lollipop"], p), "The chicken eaters");
});

test("Jain kothimbir vadi keeps its preparation through draft, usual and reorder, apart from a regular plate", () => {
  const note = "Jain: Use a separate ginger- and garlic-free batter and Jain chutney.";
  assert.equal(prepNote("kothimbir-vadi", "jain"), note);
  addDish("kothimbir-vadi", 1, null, "jain");
  addDish("kothimbir-vadi");
  addDish("kothimbir-vadi", 1, null, "jain");
  const lines = getTable().lines;
  assert.equal(lines.length, 2);
  assert.equal(lines.find((l) => l.prep === "jain")!.qty, 2);
  saveUsual();
  const usual = readUsual().usual!;
  assert.deepEqual(usual.lines.map((l) => [l.dishId, l.qty, l.prep ?? null]).sort(), [["kothimbir-vadi", 1, null], ["kothimbir-vadi", 2, "jain"]]);
  __resetTable();
  restoreUsual();
  assert.equal(getTable().lines.find((l) => l.prep === "jain")!.qty, 2);
});

test("a planned Jain round adds the on-request plate as a Jain line", () => {
  const p = { ...EMPTY_PARTY, total: 4, veg: 2, jain: 1, others: "both" as const };
  const lines = computeQuantities(["kothimbir-vadi", "chicken-lollipop"], p);
  const adds = withPrep(lines, allocate(lines, p));
  assert.ok(adds.some((a) => a.dishId === "kothimbir-vadi" && a.prep === "jain"));
  assert.equal(addRound("r1", "Starters", "starters", adds), true);
  assert.equal(addRound("r1", "Starters", "starters", adds), false); // double tap adds once
  assert.ok(getTable().lines.some((l) => l.prep === "jain"));
});

test("breads by name: ₹215, then 'ek garlic naan aur' makes ₹320", () => {
  for (const a of parseBreads("Harshal ko ek garlic naan, Rahul ko do butter roti")) addDish(a.dishId, a.qty, a.who);
  assert.equal(foodTotal(), 215);
  for (const a of parseBreads("Ek garlic naan aur", ["garlic-naan"])) addDish(a.dishId, a.qty, a.who);
  assert.equal(foodTotal(), 320);
});

test("all-veg tables see no chicken; rice later holds rice back", () => {
  const veg = parseNote("Chicken nahi, sab veg hain. Kuch crispy?", EMPTY_PARTY);
  assert.ok(eligible(veg, "starters").every((d) => d.veg === "yes"));
  const mains = parseNote("Mains light rakhna. Rice baad mein.", { ...EMPTY_PARTY, total: 4, others: "both" });
  assert.ok(!eligible(mains, "mains").some(isRice));
});

// The typed fixtures from the brief. Audio is not tested here; the same facts reach the planner by voice.
test("fixture 1: six of us, two veg asks about the other four", () => {
  assert.deepEqual(readyToPlan(parseNote("Six of us, two veg. Starters first.")), { ok: false, ask: "others" });
});
test("fixture 2: 'baaki chaar sirf chicken' means no shared paneer", () => {
  const p = parseNote("Hum chhe hain, do veg, baaki chaar sirf chicken.");
  assert.deepEqual([p.total, p.rest, p.others, readyToPlan(p).ok], [6, 4, "chicken", true]);
});
test("fixture 3: 'chaar chicken khaate hain, paneer bhi chalega' shares both and invents no total", () => {
  const p = parseNote("Chaar chicken khaate hain, paneer bhi chalega.");
  assert.deepEqual([p.total, p.rest, p.others], [null, 4, "both"]);
  const q = parseNote("Chaar chicken khaate hain, paneer bhi chalega.", parseNote("Six of us, two veg."));
  assert.deepEqual([q.total, q.others, readyToPlan(q).ok], [6, "both", true]);
});
test("fixture 4: seven, two veg with one Jain among them, chicken eaters, mild, ₹1,500", () => {
  const p = parseNote("Hum saat hain, do veg, un dono mein se ek Jain. Baaki chicken khaate hain. Starters pehle. Zyada spicy nahi. Pandrah sau tak.");
  assert.deepEqual([p.total, p.veg, p.jain, p.eatsChicken, p.course, p.spice, p.budget], [7, 2, 1, true, "starters", "mild", 1500]);
  assert.equal(readyToPlan(p).ask, "sharing");
});
test("fixture 5: a new table of eight drops the old chicken choice, asks about overlap, keeps kuch bhi", () => {
  const p = parseNote("Hum 8 log hain, 3 veg, ek Jain, starters mein kuch bhi. Budget ₹2,000.", parseNote("Hum chhe hain, do veg, baaki chaar sirf chicken."));
  assert.deepEqual([p.total, p.others, p.overlapAsk, p.kuchBhi, p.budget], [8, null, true, true, 2000]);
});
test("fixture 6: ₹1,200 for starters only", () => {
  const p = parseNote("Starters ke liye baarah sau. Pura dinner nahi.");
  assert.deepEqual([p.budget, p.budgetScope, p.course], [1200, "round", "starters"]);
});
test("fixture 7: 'six, sorry, seven' is seven, vegan inside the two veg", () => {
  const p = parseNote("Six, sorry, seven people. Two veg, one of them vegan.");
  assert.deepEqual([p.total, p.veg, p.vegan], [7, 2, 1]);
  assert.match(summary(p), /1 vegan included/);
});
test("fixture 8: all veg and kuch crispy", () => {
  const p = parseNote("Chicken nahi, sab veg hain. Kuch crispy?");
  assert.deepEqual([p.allVeg, p.craving, p.kuchBhi], [true, "crispy", true]);
});
test("fixture 9: light mains, rice later", () => {
  const p = parseNote("Mains light rakhna. Rice baad mein.");
  assert.deepEqual([p.course, p.hunger, p.riceLater], ["mains", "light", true]);
});
