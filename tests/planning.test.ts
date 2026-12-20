import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { allocate, computeQuantities, eachLabel, splitPaise } from "../src/lib/allocate";
import { chooseDishes, eligible, modelCandidates } from "../src/lib/candidates";
import { localPlan } from "../src/lib/localPlanner";
import { countProblems, kinds, othersOpen, parseNote, planKinds, readyToPlan, type Party } from "../src/lib/party";

const six = (others: Party["others"]) => ({ ...parseNote("Six of us, two veg. Starters first."), others });
const PAIR = ["paneer-tikka", "chicken-lollipop"];
const total = (lines: { dishId: string; qty: number }[]) => lines.reduce((s, l) => s + DISH_BY_ID[l.dishId].price * l.qty, 0);

test("the note: six of us, two veg, starters first", () => {
  const p = parseNote("Six of us, two veg. Starters first.");
  assert.equal(p.total, 6);
  assert.equal(p.veg, 2);
  assert.equal(p.course, "starters");
  // The 19 Dec decision: shared choices come first; what the other four eat is an optional refinement.
  assert.deepEqual(readyToPlan(p), { ok: true, ask: null });
  assert.ok(othersOpen(p));
});

test("six people, chicken & veg: 2 Paneer Tikka + 1 Chicken Lollipop, ₹1,230, ₹205 each, 18 pieces", () => {
  const p = six("both");
  const lines = computeQuantities(PAIR, p);
  assert.deepEqual(lines, [{ dishId: "paneer-tikka", qty: 2 }, { dishId: "chicken-lollipop", qty: 1 }]);
  const a = allocate(lines, p);
  assert.equal(a.subtotal, 1230);
  assert.equal(eachLabel(a.subtotal, 6), "₹205");
  assert.equal(a.totalPieces, 18);
  assert.equal(a.uncovered.length, 0);
});

test("six people, chicken only: 1 Paneer Tikka + 2 Chicken Lollipop, ₹1,200, ₹200 each, 18 pieces", () => {
  const p = six("chicken");
  const lines = computeQuantities(PAIR, p);
  assert.deepEqual(lines, [{ dishId: "paneer-tikka", qty: 1 }, { dishId: "chicken-lollipop", qty: 2 }]);
  const a = allocate(lines, p);
  assert.equal(a.subtotal, 1200);
  assert.equal(eachLabel(a.subtotal, 6), "₹200");
  assert.equal(a.totalPieces, 18);
});

test("pieces a head is editable", () => {
  const lines = computeQuantities(PAIR, { ...six("both"), piecesEach: 4 });
  assert.ok(total(lines) > 1230);
});

test("the built-in planner picks Paneer Tikka and Chicken Lollipop for the six, starters only", () => {
  const prog = localPlan(six("both"));
  assert.match(prog, /DishPick\("paneer-tikka"/);
  assert.match(prog, /DishPick\("chicken-lollipop"/);
  for (const id of prog.matchAll(/DishPick\("([^"]+)"/g)) assert.ok(["starter", "snack"].includes(DISH_BY_ID[id[1]].course), id[1]);
  assert.doesNotMatch(prog, /₹|\d{3,}/); // no prices or totals from the planner
});

test("Jain: two Jain, four veg in total means four people, two of them Jain", () => {
  const p = parseNote("Two Jain, four veg in total");
  assert.equal(p.veg, 4);
  assert.equal(p.jain, 2);
  assert.equal(p.overlapAsk, false);
  const ks = kinds(p);
  assert.deepEqual(ks.map((k) => [k.key, k.count]), [["jain", 2], ["veg", 2]]);
  // Jain diners are planned from the Jain menu: no "made on request" note, no preparation to confirm.
  assert.doesNotMatch(localPlan({ ...p, total: 4 }), /on request/);
});

test("overlapping counts are asked about, never guessed", () => {
  assert.equal(parseNote("two Jain, four veg").overlapAsk, true);
  assert.ok(countProblems({ ...parseNote("four veg"), jain: 3, vegan: 2 }).length > 0);
  const kid = parseNote("Five of us with one kid");
  assert.equal(kid.total, 5); // a kid isn't an extra diner
});

test("allergy with no verified option: the guest is left unplanned and the kitchen must confirm", () => {
  const p: Party = { ...six("both"), allergies: [{ allergen: "milk", count: 1 }] };
  assert.equal(planKinds(p).reduce((s, k) => s + k.count, 0), 5);
  for (const d of eligible(p, "starters")) assert.ok(!d.allergens.includes("milk"), d.id);
  assert.doesNotMatch(localPlan(p), /paneer-tikka/);
  assert.match(localPlan(p), /Note\("allergy", "[^"]*kitchen must confirm/);
});

test("an unavailable dish is never planned or offered", () => {
  const d = DISH_BY_ID["chicken-lollipop"];
  d.available = false;
  try {
    assert.ok(!eligible(six("both"), "starters").some((x) => x.id === d.id));
    assert.doesNotMatch(localPlan(six("both")), /chicken-lollipop/);
  } finally {
    d.available = true;
  }
});

test("no alcohol is ever a candidate, in any course", () => {
  for (const c of ["starters", "mains", "breads", "desserts", "drinks"] as const) assert.ok(!eligible(six("both"), c).some((d) => d.alcohol));
});

test("a tiny budget still covers every group and says it runs over", () => {
  const p = { ...six("both"), budget: 300, budgetScope: "round" as const };
  const { ids, overBudget } = chooseDishes(p, "starters");
  assert.ok(overBudget);
  for (const k of planKinds(p)) assert.ok(ids.some((id) => k.ok(DISH_BY_ID[id])), k.key);
  assert.match(localPlan(p), /Note\("budget"/);
});

test("a budget picks cheaper dishes when it can", () => {
  const free = chooseDishes(six("both"), "starters").ids;
  const tight = chooseDishes({ ...six("both"), budget: 1000, budgetScope: "round" }, "starters").ids;
  assert.ok(total(computeQuantities(tight, six("both"))) <= total(computeQuantities(free, six("both"))));
});

test("model candidates are varied and limited", () => {
  const c = modelCandidates(six("both"), "starters");
  assert.ok(c.length <= 30 && c.length >= 6);
  const first6 = c.slice(0, 6).map((d) => d.ingredient);
  assert.ok(new Set(first6).size >= 4, first6.join(","));
});

test("split in whole paise", () => {
  const s = splitPaise(1000, 3);
  assert.equal(s.each * 3 + s.extra, 100000);
  assert.equal(eachLabel(1000, 3), "₹333.33–₹333.34");
});

test("mains: hunger and breads", () => {
  const p = { ...six("both"), course: "mains" as const, hunger: "hungry" as const };
  const prog = localPlan(p, [], { course: "mains" });
  assert.match(prog, /Course\("Breads"/);
  assert.match(prog, /DishPick\("butter-roti", 18/); // three each when hungry
  for (const id of prog.matchAll(/DishPick\("([^"]+)"/g)) assert.ok(["main", "bread"].includes(DISH_BY_ID[id[1]].course), id[1]);
});

test("English note: we are six, two veg, ₹2000 for the whole meal", () => {
  const p = parseNote("We are six, two veg. Budget 2000 for the whole meal");
  assert.equal(p.total, 6);
  assert.equal(p.veg, 2);
  assert.equal(p.budget, 2000);
  assert.equal(p.budgetScope, "meal");
  assert.equal(parseNote("Anything works, you choose").surprise, true);
});
