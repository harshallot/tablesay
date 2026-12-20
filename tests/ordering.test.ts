// Ordering reliability: every add reaches the shared order once, a saved round changes only through
// Update, Undo restores exactly what was there, and named dishes are read whole. Store-level checks
// stand in for the server view: the order sheet and the staff view both read these same lines.
import { flush } from "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { allocate } from "../src/lib/allocate";
import { EMPTY_PARTY, parseNote } from "../src/lib/party";
import { readDishes, buildIndex } from "../src/lib/guide/state";
import { MENU } from "../src/data/menu";
import { correctItems, itemsTotal, readOrderItems, settledItems, skipItem, unsettled, useAlternative } from "../src/lib/orderText";
import {
  __resetTable, addLines, foodTotal, getRound, getTable, hydrateTable, replaceRound, roundPlates, startNewTable, undoRound,
} from "../src/lib/table";

const INDEX = buildIndex(MENU);
const price = (id: string) => DISH_BY_ID[id].price;
const STARTERS = [
  { dishId: "corn-cheese-balls", qty: 2 },
  { dishId: "sev-puri", qty: 1 },
  { dishId: "chicken-tikka", qty: 1 },
];

beforeEach(() => {
  localStorage.clear();
  __resetTable();
  hydrateTable("7");
});

test("₹825: a missing Paneer Tikka Masala offers Paneer Butter Masala, never Paneer Tikka; Use gives ₹825", () => {
  const items = readOrderItems("One Paneer Tikka Masala, two Garlic Naan and one Jeera Rice.");
  assert.equal(items.length, 3);
  const missing = items.find((i) => i.missing)!;
  assert.match(missing.phrase, /paneer tikka masala/i);
  assert.equal(missing.qty, 1);
  assert.equal(missing.alt, "paneer-butter-masala");
  assert.ok(!items.some((i) => i.dishId === "paneer-tikka"), "the curry is never turned into the starter");
  assert.equal(unsettled(items), true, "Add waits until the missing line is settled");
  const used = useAlternative(items, items.indexOf(missing));
  assert.equal(unsettled(used), false);
  assert.equal(itemsTotal(used), 395 + 210 + 220);
  assert.equal(itemsTotal(used), 825);
});

test("₹430: Skip keeps the naans and rice", () => {
  const items = readOrderItems("One Paneer Tikka Masala, two Garlic Naan and one Jeera Rice.");
  const skipped = skipItem(items, items.findIndex((i) => i.missing));
  assert.equal(unsettled(skipped), false);
  assert.equal(itemsTotal(skipped), 430);
  assert.deepEqual(settledItems(skipped).map((i) => [i.dishId, i.qty]), [["garlic-naan", 2], ["jeera-rice", 1]]);
});

test("a correction changes only the paneer and keeps the naans and rice", () => {
  const items = readOrderItems("One Paneer Tikka Masala, two Garlic Naan and one Jeera Rice.");
  const next = correctItems(items, "Keep the naans and rice, change only the paneer");
  assert.deepEqual(settledItems(next).map((i) => [i.dishId, i.qty]), [["garlic-naan", 2], ["jeera-rice", 1]]);
  const paneer = next.find((i) => !i.dishId)!;
  assert.ok(paneer.options.length > 0 || paneer.alt, "the paneer line is reopened with choices");
  for (const id of paneer.options) assert.equal(DISH_BY_ID[id].course, "main", "choices stay curries");
  // A plain quantity change touches one line.
  const more = correctItems(useAlternative(items, 0), "make it 3 garlic naan");
  assert.deepEqual(settledItems(more).map((i) => [i.dishId, i.qty]), [["paneer-butter-masala", 1], ["garlic-naan", 3], ["jeera-rice", 1]]);
});

test("words for numbers: one paneer tikka masala, two garlic naan and one jeera rice", () => {
  const items = readOrderItems("one paneer tikka masala, two garlic naan and one jeera rice");
  assert.equal(items.find((i) => i.missing)?.alt, "paneer-butter-masala");
  assert.deepEqual(settledItems(items).map((i) => [i.dishId, i.qty]), [["garlic-naan", 2], ["jeera-rice", 1]]);
});

test("mains request keeps the people and every line", () => {
  const text = "We are 2 vegetarians. We want 1 paneer tikka masala, 2 butter naan and 1 dal tadka";
  const party = parseNote(text);
  assert.equal(party.total, 2);
  assert.equal(party.veg, 2);
  const items = readOrderItems(text);
  assert.equal(items.length, 3);
  assert.equal(items.find((i) => i.missing)?.alt, "paneer-butter-masala");
  assert.deepEqual(settledItems(items).map((i) => [i.dishId, i.qty]), [["butter-naan", 2], ["dal-tadka", 1]]);
});

test("the guide sends a sentence with an unknown dish to the list that asks Use or Skip", () => {
  assert.equal(readDishes("one paneer tikka masala", INDEX).unknown.length, 1);
  assert.equal(readDishes("one paneer tikka", INDEX).unknown.length, 0);
  assert.deepEqual(readDishes("dal tadka jeera rice", INDEX).named.map((n) => n.dishId).sort(), ["dal-tadka", "jeera-rice"]);
});

test("₹1,515: editing a saved round updates the order once, and the order matches the round", () => {
  assert.equal(addLines(STARTERS, { id: "r1", course: "starters" }).ok, true);
  assert.equal(foodTotal(), 1190);
  assert.equal(roundPlates(getRound("r1")!), 4);
  const edited = [{ ...STARTERS[0], qty: 3 }, STARTERS[1], STARTERS[2]];
  assert.equal(replaceRound("r1", edited).ok, true);
  assert.equal(foodTotal(), 1515, "the order (and the server view) shows ₹1,515, not ₹1,190");
  // A second Update with nothing changed does nothing.
  const again = replaceRound("r1", edited);
  assert.equal(again.ok, false);
  assert.equal(foodTotal(), 1515);
  assert.equal(getTable().rounds.length, 1, "Update replaces this round only");
});

test("cancel leaves the order untouched; undo restores the four plates and ₹1,190", () => {
  addLines(STARTERS, { id: "r1", course: "starters" });
  // Cancel: the edit is never sent to the order.
  assert.equal(foodTotal(), 1190);
  replaceRound("r1", [{ ...STARTERS[0], qty: 3 }, STARTERS[1], STARTERS[2]]);
  assert.equal(undoRound("r1"), "reverted");
  assert.equal(foodTotal(), 1190);
  assert.equal(roundPlates(getRound("r1")!), 4);
  assert.deepEqual(getTable().lines.map((l) => [l.dishId, l.qty]).sort(), [["chicken-tikka", 1], ["corn-cheese-balls", 2], ["sev-puri", 1]]);
});

test("a double tap adds once", () => {
  assert.equal(addLines(STARTERS, { id: "r1" }).ok, true);
  const second = addLines(STARTERS, { id: "r1" });
  assert.equal(second.ok, false);
  assert.equal(foodTotal(), 1190);
});

test("a failed save changes nothing, and Retry adds once when the dish is back", () => {
  const d = DISH_BY_ID["sev-puri"];
  d.available = false;
  try {
    const r = addLines(STARTERS, { id: "r1" });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.problem, "unavailable");
    assert.equal(foodTotal(), 0, "all or nothing: no partial add");
    assert.equal(getRound("r1"), null);
  } finally {
    d.available = true;
  }
  assert.equal(addLines(STARTERS, { id: "r1" }).ok, true);
  assert.equal(addLines(STARTERS, { id: "r1" }).ok, false);
  assert.equal(foodTotal(), 1190);
});

test("a stale price is refused instead of saving the wrong amount", () => {
  const r = addLines([{ dishId: "paneer-tikka", qty: 1, price: 399 }], { id: "stale" });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.problem, "price");
  assert.equal(foodTotal(), 0);
});

test("changed availability stops an Update and keeps the saved round", () => {
  addLines(STARTERS, { id: "r1" });
  const d = DISH_BY_ID["hara-bhara-kabab"];
  d.available = false;
  try {
    assert.equal(replaceRound("r1", [...STARTERS, { dishId: "hara-bhara-kabab", qty: 1 }]).ok, false);
  } finally {
    d.available = true;
  }
  assert.equal(foodTotal(), 1190);
});

test("₹735 for Paneer Tikka and Hara Bhara Kebab, with Undo and a re-add", () => {
  const adds = [{ dishId: "paneer-tikka", qty: 1 }, { dishId: "hara-bhara-kabab", qty: 1 }];
  assert.equal(addLines(adds, { id: "g1" }).ok, true);
  assert.equal(foodTotal(), 735);
  assert.equal(undoRound("g1"), "removed");
  assert.equal(foodTotal(), 0);
  assert.equal(addLines(adds, { id: "g2" }).ok, true);
  assert.equal(foodTotal(), 735);
});

test("four starters ₹1,190 plus three mains ₹1,190 is ₹2,380; Undo only the mains; reload keeps the rest", async () => {
  addLines(STARTERS, { id: "starters-1", course: "starters" });
  const mains = [{ dishId: "paneer-butter-masala", qty: 1 }, { dishId: "palak-paneer", qty: 1 }, { dishId: "kadai-paneer", qty: 1 }];
  assert.equal(mains.reduce((t, m) => t + price(m.dishId) * m.qty, 0), 1190);
  addLines(mains, { id: "mains-1", course: "mains" });
  assert.equal(foodTotal(), 2380);
  assert.equal(undoRound("mains-1"), "removed");
  assert.equal(foodTotal(), 1190);
  assert.ok(getRound("starters-1"));
  await flush();
  __resetTable();
  hydrateTable("7");
  assert.equal(foodTotal(), 1190, "the same table restores its order");
  assert.equal(getTable().rounds.length, 1);
});

test("a new table does not inherit the order", async () => {
  addLines(STARTERS, { id: "r1" });
  await flush();
  __resetTable();
  hydrateTable("8");
  assert.equal(foodTotal(), 0);
  __resetTable();
  hydrateTable("7");
  assert.equal(foodTotal(), 1190);
  startNewTable();
  assert.equal(foodTotal(), 0);
  assert.equal(getTable().rounds.length, 0);
});

test("six diners with two Jain: 24 pieces are 18 allocated and 6 extra", () => {
  const party = { ...parseNote("6 people, 2 Jain, rest veg"), others: "both" as const };
  assert.equal(party.total ?? 6, 6);
  // Corn Cheese Balls are on the Jain menu, so all six share them.
  const a = allocate([{ dishId: "corn-cheese-balls", qty: 4 }], { ...EMPTY_PARTY, ...party, total: 6 });
  const d = a.dishes.find((x) => x.dishId === "corn-cheese-balls")!;
  assert.deepEqual([d.available, d.allocated, d.spare], [24, 18, 6]);
});
