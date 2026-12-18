// Final engineering pass (A–G). Every scenario runs the production code paths: the typed reader, the diet
// check, the shared store and its undo. Fixtures stay in this file; nothing here is imported by the app.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { EMPTY_PARTY, parseNote, summary } from "../src/lib/party";
import {
  asksForItems, correctItems, itemsTotal, placedClaim, readDiet, readOrderItems, settledItems, skipItem, unsettled, useAlternative, useFitting,
  type ItemMatch,
} from "../src/lib/orderText";
import {
  __hydrateForTest, __resetTable, addLines, foodTotal, getTable, lineRequest, markPlaced, prepNote, replaceRound, setParty,
  setProposal, splitPlaced, startNewTable, stepLine, undo, undoRound,
} from "../src/lib/table";
import { pieceLine } from "../src/lib/shareCopy";

beforeEach(() => {
  __resetTable();
  localStorage.clear();
  __hydrateForTest();
});

/** The same store module loaded a second time: a second browser tab sharing this tab's storage. */
const secondTab = (q: string) => import(`../src/lib/table.ts?tab=${q}`) as Promise<typeof import("../src/lib/table")>;
const read = (t: string, base = EMPTY_PARTY) => readDiet(readOrderItems(t), t, parseNote(t, base));
const save = (items: ItemMatch[], id: string) =>
  addLines(settledItems(items).map((i) => ({ dishId: i.dishId!, qty: i.qty, who: i.person, price: DISH_BY_ID[i.dishId!].price, prep: i.prep ?? null, note: i.note ?? null })), { id, meal: getTable().session });
const sum = (lines: { dishId: string; qty: number }[]) => lines.reduce((t, l) => t + DISH_BY_ID[l.dishId].price * l.qty, 0);
const staffText = (l: { dishId: string; prep?: "jain" | "vegan" | null; note?: string | null }) => {
  const k = prepNote(l.dishId, l.prep);
  return `${lineRequest(l)}.${k && l.prep ? ` ${k}.` : ""}`;
};

// ---------- A. Jain and preparation requests ----------

test("A: '1 Paneer Butter Masala, Jain' saves a Jain plate, labelled as pending, through reload and the server view", () => {
  const items = read("1 Paneer Butter Masala, Jain");
  assert.equal(items[0].prep, "jain");
  assert.equal(itemsTotal(items), 395);
  assert.ok(save(items, "a1").ok);
  __hydrateForTest();
  const [line] = getTable().lines;
  assert.equal(line.prep, "jain");
  assert.match(lineRequest(line)!, /Jain preparation requested.*pending staff confirmation/);
  assert.equal(splitPlaced(getTable()).fresh[0].prep, "jain");
  assert.doesNotMatch(staffText(line), /\.\./);
});

test("A: an explicit exclusion stays on the line: 'no onion or garlic'", () => {
  const items = read("One Paneer Butter Masala, Jain preparation please, no onion or garlic.");
  assert.equal(items[0].prep, "jain");
  assert.equal(items[0].note, "No onion or garlic");
  assert.ok(save(items, "a2").ok);
  assert.match(lineRequest(getTable().lines[0])!, /No onion or garlic/);
  assert.doesNotMatch(staffText(getTable().lines[0]), /\.\./);
});

test("A: a typed Jain plate and one from the dish page are the same line; a regular plate stays separate", () => {
  assert.ok(save(read("1 Paneer Butter Masala, Jain"), "typed").ok);
  assert.ok(addLines([{ dishId: "paneer-butter-masala", qty: 1, prep: "jain", price: 395 }], { id: "manual" }).ok); // the dish page path
  assert.ok(addLines([{ dishId: "paneer-butter-masala", qty: 1, price: 395 }]).ok);
  const lines = getTable().lines;
  assert.equal(lines.length, 2);
  assert.equal(lines.find((l) => l.prep === "jain")!.qty, 2);
  assert.equal(lines.find((l) => !l.prep)!.qty, 1);
  assert.equal(foodTotal(), 1185);
});

test("A conflict 1: both Jain, no onion or garlic: Jain curry kept, garlic naan held with a verified alternative", () => {
  const items = read("Two of us, both Jain. No onion or garlic. One Paneer Butter Masala and two Garlic Naan please.");
  const pbm = items.find((i) => i.dishId === "paneer-butter-masala")!;
  const naan = items.find((i) => i.dishId === "garlic-naan")!;
  assert.equal(pbm.prep, "jain");
  assert.ok(naan.conflict, "garlic naan is held");
  assert.equal(DISH_BY_ID[naan.conflict!.alt!].jain, "yes");
  assert.ok(unsettled(items), "nothing partial can be saved while the naan is held");
  assert.equal(itemsTotal(items), 395);
  const swapped = useFitting(items, items.indexOf(naan));
  assert.ok(!unsettled(swapped));
  assert.equal(swapped.find((i) => i.dishId === naan.conflict!.alt)!.qty, 2);
});

test("A conflict 2: two vegetarians and a Chicken Tikka: the chicken is asked about, both naans stay", () => {
  const items = read("We are 2 vegetarians. One Chicken Tikka and 2 garlic naan please.");
  const chicken = items.find((i) => i.dishId === "chicken-tikka")!;
  assert.equal(chicken.conflict?.kind, "veg");
  assert.equal(items.find((i) => i.dishId === "garlic-naan")!.qty, 2);
  assert.equal(itemsTotal(items), 210);
  assert.ok(unsettled(items));
  assert.equal(itemsTotal(skipItem(items, items.indexOf(chicken))), 210);
});

// ---------- B. Change only the requested dish ----------

const B = "One Paneer Butter Masala, two Garlic Naan and one Jeera Rice.";

test("B: 'change only the paneer' keeps the sides and asks which paneer", () => {
  const base = read(B);
  assert.equal(itemsTotal(base), 825);
  const next = correctItems(base, "Keep the naans and rice, change only the paneer.");
  assert.equal(next.find((i) => i.dishId === "garlic-naan")!.qty, 2);
  assert.equal(next.find((i) => i.dishId === "jeera-rice")!.qty, 1);
  const open = next.find((i) => !i.dishId)!;
  assert.ok(open.options.length > 1 && open.options.every((id) => /paneer/.test(id)));
  assert.equal(itemsTotal(next), 430);
});

test("B: 'Replace Paneer Butter Masala with Kadai Paneer' gives ₹840 with both naans and the rice", () => {
  const next = correctItems(read(B), "Replace Paneer Butter Masala with Kadai Paneer. Keep the two garlic naans and the jeera rice.");
  assert.deepEqual(next.map((i) => [i.dishId, i.qty]).sort(), [["garlic-naan", 2], ["jeera-rice", 1], ["kadai-paneer", 1]]);
  assert.equal(itemsTotal(next), 840);
});

test("B: Paneer Tikka Masala offers Paneer Butter Masala (₹825) or Skip (₹430), never dry Paneer Tikka", () => {
  const s = read("One Paneer Tikka Masala, two Garlic Naan and one Jeera Rice.");
  const n = s.findIndex((i) => !i.dishId || i.conflict || i.options.length);
  assert.ok(n >= 0);
  assert.notEqual(s[n].dishId, "paneer-tikka");
  assert.equal(itemsTotal(useAlternative(s, n)), 825);
  assert.equal(useAlternative(s, n)[n].dishId, "paneer-butter-masala");
  assert.equal(itemsTotal(skipItem(s, n)), 430);
});

test("B: an ambiguous change keeps the proposal; the draft is untouched until Add, then saved once", () => {
  const base = read(B);
  setProposal({ id: "p1", from: B, items: base, placedCourse: null } as never, getTable().session);
  const after = correctItems(base, "hmm, something nicer");
  assert.equal(itemsTotal(after), 825);
  assert.equal(foodTotal(), 0);
  assert.ok(save(after, "p1").ok);
  assert.equal(save(after, "p1").ok, false, "a second tap or a retry is ignored");
  __hydrateForTest();
  assert.equal(foodTotal(), 825);
  assert.equal(getTable().proposal, null);
});

// ---------- C. Two tabs and a new table ----------

test("C: two tabs: kebab from tab B survives tab A's Paneer Tikka (₹1,560); undo keeps the kebab (₹1,140)", async () => {
  const tabB = await secondTab("b");
  assert.ok(save(read(B), "start").ok);
  tabB.__resetTable();
  tabB.__hydrateForTest();
  assert.equal(tabB.foodTotal(tabB.getTable()), 825);
  assert.ok(tabB.addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }]).ok);
  assert.equal(tabB.foodTotal(tabB.getTable()), 1140);
  // Tab A has not heard the storage event yet; its save must still include the kebab.
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "pt" }).ok);
  assert.equal(foodTotal(), 1560);
  assert.equal(undoRound("pt"), "removed");
  assert.equal(foodTotal(), 1140);
  tabB.__hydrateForTest();
  assert.equal(tabB.foodTotal(tabB.getTable()), 1140);
  assert.ok(tabB.getTable().lines.some((l: { dishId: string }) => l.dishId === "hara-bhara-kabab"));
});

test("C: two edits to the same line from two tabs both count; removal in one tab is seen by the other", async () => {
  const tabB = await secondTab("c");
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1 }]).ok);
  tabB.__resetTable();
  tabB.__hydrateForTest();
  const key = tabB.getTable().lines[0].key;
  tabB.stepLine(key, 1);
  stepLine(key, 1);
  assert.equal(getTable().lines[0].qty, 3);
  stepLine(key, -3);
  tabB.__hydrateForTest();
  assert.equal(tabB.getTable().lines.length, 0);
});

test("C: Start a new table clears everything at once; an old tab's late save can't bring the old meal back", async () => {
  const tabB = await secondTab("d");
  setParty({ ...parseNote("5 people, 2 veg", EMPTY_PARTY) });
  assert.ok(save(read(B), "old").ok);
  setProposal({ id: "p2", from: "x", items: read("1 dal tadka"), placedCourse: null } as never, getTable().session);
  tabB.__resetTable();
  tabB.__hydrateForTest();
  const oldMeal = tabB.getTable().session;
  startNewTable();
  const t = getTable();
  assert.equal(t.lines.length, 0);
  assert.equal(t.party.total, null);
  assert.equal(summary(t.party), "");
  assert.equal(t.proposal, null);
  assert.equal(t.rounds.length, 0);
  // The old tab still shows the old meal and taps Add on its old proposal.
  const late = tabB.addLines([{ dishId: "dal-tadka", qty: 1 }], { id: "p2", meal: oldMeal });
  assert.equal(late.ok, false);
  __hydrateForTest();
  assert.equal(foodTotal(), 0);
});

// ---------- D. Next round ----------

test("D: 'already ordered the starters … add two garlic naans' is a priced request and the server view splits it", () => {
  setParty(parseNote("Six of us", EMPTY_PARTY));
  assert.ok(addLines([{ dishId: "corn-cheese-balls", qty: 2 }, { dishId: "chicken-lollipop", qty: 2 }], { id: "starters", course: "starters" }).ok);
  assert.equal(foodTotal(), 1430);
  const said = "We already ordered the starters with our server. Just add two garlic naans for the next round.";
  assert.ok(asksForItems(said), "goes to the list, not a dish page");
  assert.deepEqual(placedClaim(said), { claimed: true, course: "starters" });
  const items = read(said);
  assert.deepEqual(settledItems(items).map((i) => [i.dishId, i.qty]), [["garlic-naan", 2]]);
  assert.equal(itemsTotal(items), 210);
  assert.ok(save(items, "naan").ok);
  markPlaced("starters", "naan");
  const split = splitPlaced(getTable());
  assert.equal(sum(split.fresh), 210);
  assert.equal(sum(split.earlier), 1430);
  assert.equal(foodTotal(), 1640);
  // Undo the naans and reload: the starters and their status survive.
  undoRound("naan");
  __hydrateForTest();
  assert.equal(foodTotal(), 1430);
  assert.equal(sum(splitPlaced(getTable()).earlier), 1430);
  // A manual fix of one line doesn't make every line look new.
  const cc = getTable().lines.find((l) => l.dishId === "corn-cheese-balls")!;
  stepLine(cc.key, 1);
  const after = splitPlaced(getTable());
  assert.equal(sum(after.fresh), 325);
  assert.equal(sum(after.earlier), 1430);
});

test("D: nothing is marked ordered without their words", () => {
  assert.equal(placedClaim("Add two garlic naans for the next round").claimed, false);
  assert.equal(placedClaim("Show my server").claimed, false);
});

// ---------- G. Regression list from the brief ----------

test("G direct menu: ₹420 + ₹315 = ₹735; Undo and re-add", () => {
  addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }]);
  addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }]);
  assert.equal(foodTotal(), 735);
  undo();
  assert.equal(foodTotal(), 420);
  addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }]);
  assert.equal(foodTotal(), 735);
});

test("G AI cards: Paneer Butter Masala + Paneer Tikka = ₹815", () => {
  assert.ok(addLines([{ dishId: "paneer-butter-masala", qty: 1 }, { dishId: "paneer-tikka", qty: 1 }], { id: "cards" }).ok);
  assert.equal(foodTotal(), 815);
});

test("G six diners: 2 Cheese Corn Balls + 1 Jain Sev Puri + 1 Chicken Tikka = ₹1,190; edit, cancel, update, undo", () => {
  const said = "2 Cheese Corn Balls, 1 Jain Sev Puri and 1 Chicken Tikka";
  const items = read(said, parseNote("6 people, 3 veg, 1 Jain", EMPTY_PARTY));
  assert.ok(!unsettled(items));
  assert.equal(items.find((i) => i.dishId === "sev-puri")!.prep, "jain");
  assert.equal(itemsTotal(items), 1190);
  assert.ok(save(items, "r1").ok);
  assert.match(lineRequest(getTable().lines.find((l) => l.dishId === "sev-puri")!)!, /Jain/);
  // Edit: one more corn plate shows +₹325. Cancel changes nothing.
  const adds = getTable().rounds[0].adds.map((a) => ({ ...a }));
  const edited = adds.map((a) => (a.dishId === "corn-cheese-balls" ? { ...a, qty: 3 } : a));
  assert.equal(sum(edited) - sum(adds), 325);
  assert.equal(foodTotal(), 1190);
  assert.ok(replaceRound("r1", edited).ok);
  assert.equal(foodTotal(), 1515);
  assert.equal(getTable().rounds[0].adds.reduce((t, a) => t + a.qty, 0), 5);
  assert.equal(undoRound("r1"), "reverted");
  assert.equal(foodTotal(), 1190);
});

test("G next course: Jain PBM + Jain Veg Biryani + Chicken Sukka = ₹1,190 mains, ₹2,380 overall; undo mains + reload", () => {
  addLines([{ dishId: "corn-cheese-balls", qty: 2 }, { dishId: "sev-puri", qty: 1, prep: "jain" }, { dishId: "chicken-tikka", qty: 1 }], { id: "st" });
  assert.ok(addLines([{ dishId: "paneer-butter-masala", qty: 1, prep: "jain" }, { dishId: "veg-biryani", qty: 1, prep: "jain" }, { dishId: "chicken-sukka", qty: 1 }], { id: "mains", course: "mains" }).ok);
  assert.equal(sum(getTable().rounds[1].adds), 1190);
  assert.equal(foodTotal(), 2380);
  undoRound("mains");
  __hydrateForTest();
  assert.equal(foodTotal(), 1190);
});

test("G planner note on the ₹735 draft: accept Paneer Butter Masala → ₹840 added, ₹1,575", () => {
  addLines([{ dishId: "paneer-tikka", qty: 1 }, { dishId: "hara-bhara-kabab", qty: 1 }]);
  const said = "We are 2 vegetarians. We want 1 paneer tikka masala, 2 butter naan and 1 dal tadka";
  const items = read(said);
  const n = items.findIndex((i) => !i.dishId || i.options.length > 0 || i.conflict);
  assert.ok(n >= 0, "paneer tikka masala isn't on the menu, so it is asked about");
  const ok = useAlternative(items, n);
  assert.equal(ok[n].dishId, "paneer-butter-masala");
  assert.equal(itemsTotal(ok), 840);
  assert.ok(save(ok, "note").ok);
  assert.equal(foodTotal(), 1575);
});

test("G planner summary and allocation copy", () => {
  const p = { ...parseNote("6 people, 3 veg, the other 3 eat chicken only", EMPTY_PARTY), jain: 3 };
  assert.match(summary(p), /6 people · 3 veg \(3 Jain included\) · 3 chicken only/);
  assert.equal(pieceLine(24, 3, 6), "24 pieces · 18 to share (3 each) · 6 extra.");
  assert.equal(pieceLine(18, 3, 6), "18 pieces · 18 to share (3 each).");
});

test("G recovery: a changed price or an unavailable dish saves nothing; a retry after failure adds once", () => {
  assert.deepEqual(addLines([{ dishId: "paneer-tikka", qty: 1, price: 999 }], { id: "x" }), { ok: false, problem: "price", dishId: "paneer-tikka" });
  assert.equal(addLines([{ dishId: "not-a-dish", qty: 1 }], { id: "x" }).ok, false);
  assert.equal(foodTotal(), 0);
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "x" }).ok);
  assert.equal(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "x" }).ok, false);
  assert.equal(foodTotal(), 420);
});
