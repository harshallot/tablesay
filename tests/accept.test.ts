// Acceptance cases from the 19 December brief, by id. Each runs the real application code: the typed reader,
// the table rules, the one store reducer, migration and undo. Quoted amounts use the controlled test menu.
// Fixture data stays in tests/fixtures and this file; nothing here is imported by the app.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, JAIN_MENU, jainVersion } from "../src/data/menu";
import { EMPTY_PARTY, parseNote, tableRules } from "../src/lib/party";
import { itemsTotal, readDiet, readOrderItems, settledItems, unsettled, useFitting, eligibleSwaps, type ItemMatch } from "../src/lib/orderText";
import {
  __failWrites, __hydrateForTest, __raceBeforeWrite, __resetTable, addLines, addOne, foodTotal, getTable, lineCheck, lineRequest,
  markPlaced, refreshTable, setLineQty, setParty, setProposal, splitPlaced, startNewTable, stepLine, undo, undoRound,
} from "../src/lib/table";
import fixture from "./fixtures/menu-sagar-test-data.json" with { type: "json" };

beforeEach(() => {
  __resetTable();
  localStorage.clear();
  __hydrateForTest();
});

const tab = (q: string) => import(`../src/lib/table.ts?accept=${q}`) as Promise<typeof import("../src/lib/table")>;
async function twoTabs(q: string) {
  const b = await tab(q);
  b.__resetTable();
  b.__hydrateForTest();
  return b;
}
const read = (t: string, base = EMPTY_PARTY) => readDiet(readOrderItems(t), t, parseNote(t, base));
const save = (items: ItemMatch[], id: string) =>
  addLines(settledItems(items).map((i) => ({ dishId: i.dishId!, qty: i.qty, who: i.person, price: DISH_BY_ID[i.dishId!].price, note: i.note ?? null })), { id, meal: getTable().session });
const lineOf = (id: string, t = getTable()) => t.lines.find((l) => l.dishId === id);

// ---------- Fixture sanity: the app's catalogue matches the test data ----------

test("fixture: the 33 Jain-menu ids and their prices match the app's catalogue", () => {
  assert.deepEqual(JAIN_MENU.map((d) => d.id).sort(), [...fixture.jainMenu.testSectionIds].sort());
  for (const i of fixture.itemsForTests) {
    const d = DISH_BY_ID[i.id];
    assert.ok(d, i.id);
    assert.equal(d.price, i.priceInr, i.id);
  }
});

test("fixture: every food check's subtotal adds up with the app's prices", () => {
  for (const c of fixture.foodChecks as unknown as { description: string; linesByItemId: Record<string, number>; expectedFoodSubtotalInr: number }[]) {
    const sum = Object.entries(c.linesByItemId).reduce((t, [id, n]) => t + DISH_BY_ID[id].price * n, 0);
    assert.equal(sum, c.expectedFoodSubtotalInr, c.description);
  }
});

// ---------- A. Diet and menu identity ----------

test("A1: one regular and one Jain Paneer Butter Masala are two lines, ₹790, no headcount; survives Add, Review, server and reload", () => {
  const t = "One regular Paneer Butter Masala and one Jain Paneer Butter Masala, please.";
  const items = read(t);
  assert.deepEqual(items.map((i) => [i.dishId, i.qty]), [["paneer-butter-masala", 1], ["jain-paneer-butter-masala", 1]]);
  assert.equal(itemsTotal(items), 790);
  assert.equal(parseNote(t).total, null, "two dishes say nothing about how many people");
  assert.ok(save(items, "a1").ok);
  __hydrateForTest();
  assert.equal(foodTotal(), 790);
  assert.deepEqual(splitPlaced(getTable()).fresh.map((l) => DISH_BY_ID[l.dishId].name).sort(), ["Jain Paneer Butter Masala", "Paneer Butter Masala"]);
});

test("A2: 'two PBM, one regular and one Jain, no onion or garlic in the Jain one': two ids, ₹790, the note only on Jain; step and undo keep both", () => {
  const items = read("Two Paneer Butter Masala, one regular and one Jain, no onion or garlic in the Jain one.");
  assert.deepEqual(items.map((i) => [i.dishId, i.qty, i.note ?? null]), [["paneer-butter-masala", 1, null], ["jain-paneer-butter-masala", 1, "No onion or garlic"]]);
  assert.equal(itemsTotal(items), 790);
  assert.ok(save(items, "a2").ok);
  const regular = lineOf("paneer-butter-masala")!;
  assert.ok(stepLine(regular.key, 1).ok);
  assert.equal(foodTotal(), 1185);
  assert.ok(undo());
  assert.equal(foodTotal(), 790);
  __hydrateForTest();
  assert.equal(lineOf("paneer-butter-masala")!.qty, 1);
  assert.equal(lineOf("jain-paneer-butter-masala")!.note, "No onion or garlic");
  assert.equal(lineRequest(lineOf("paneer-butter-masala")!), null);
});

test("A3: an all-Jain table: Garlic Naan is held on the menu +, the dish sheet and generated cards; two Lachha Paratha instead make ₹585", () => {
  setParty(parseNote("Two of us, both Jain."));
  assert.ok(tableRules(getTable().party).jain);
  assert.ok(addLines([{ dishId: "jain-paneer-butter-masala", qty: 1, price: 395 }], { id: "curry" }).ok);
  const menuTap = addOne("garlic-naan");
  assert.deepEqual([menuTap.ok, !menuTap.ok && menuTap.problem, !menuTap.ok && menuTap.rule], [false, "diet", "jain"]);
  const sheet = addLines([{ dishId: "garlic-naan", qty: 2, price: 105 }], { id: "dish-garlic" });
  assert.equal(!sheet.ok && sheet.problem, "diet");
  const card = addLines([{ dishId: "garlic-naan", qty: 2 }], { id: "guide-card", course: "guide" });
  assert.equal(!card.ok && card.problem, "diet");
  assert.equal(foodTotal(), 395, "the accepted curry stays");
  assert.ok(eligibleSwaps("garlic-naan", "jain").every((id) => DISH_BY_ID[id].jain === "yes"));
  assert.ok(addLines([{ dishId: "laccha-paratha", qty: 2, price: DISH_BY_ID["laccha-paratha"].price }], { id: "bread" }).ok);
  assert.equal(foodTotal(), 585);
});

test("A4: two vegetarians: Paneer Tikka in place of Chicken Tikka with two naan stays ₹630; chicken is blocked on every path", () => {
  const items = read("We are 2 vegetarians. One Chicken Tikka and 2 garlic naan please.");
  setParty(parseNote("We are 2 vegetarians."));
  const n = items.findIndex((i) => i.dishId === "chicken-tikka");
  assert.equal(items[n].conflict?.kind, "veg");
  const swapped = items.map((x, k) => (k === n ? { ...x, dishId: "paneer-tikka", conflict: null } : x));
  assert.ok(save(swapped, "a4").ok);
  assert.equal(foodTotal(), 630);
  for (const r of [addOne("chicken-tikka"), addLines([{ dishId: "chicken-tikka", qty: 1, price: 415 }], { id: "again" }), addLines([{ dishId: "chicken-tikka", qty: 1 }], { id: "a4" })]) {
    assert.equal(r.ok, false);
  }
  assert.equal(foodTotal(), 630);
});

test("A5: six including two Jain: no rule for the other four, Jain options stay, chicken for the others is fine", () => {
  const p = parseNote("We're six and two are Jain.");
  assert.equal(p.total, 6);
  assert.equal(p.jain, 2);
  setParty(p);
  assert.deepEqual(tableRules(p), { jain: false, veg: false });
  assert.ok(addOne("jain-paneer-tikka").ok);
  assert.ok(addOne("chicken-tikka").ok, "chicken for the others isn't blocked");
  assert.equal(foodTotal(), 835);
});

test("A6: regular + Jain Pav Bhaji is ₹465; with the Jain one sold out it is held, never replaced by the ₹220 regular one", () => {
  const t = "One Jain Pav Bhaji and one Pav Bhaji";
  const items = read(t);
  assert.deepEqual(items.map((i) => i.dishId), ["jain-pav-bhaji", "pav-bhaji"]);
  assert.equal(itemsTotal(items), 465);
  const jpb = DISH_BY_ID["jain-pav-bhaji"];
  jpb.available = false;
  try {
    const again = read(t);
    assert.ok(unsettled(again), "the Jain line needs a choice");
    assert.ok(!again.some((i) => i.dishId === "pav-bhaji" && i.qty === 2), "never two regular plates");
    assert.equal(again.filter((i) => i.dishId === "pav-bhaji" && !i.missing && !i.conflict).length, 1, "the regular one stays selectable");
    assert.equal(itemsTotal(again), 220);
    assert.equal(addOne("jain-pav-bhaji").ok, false);
    assert.equal(jainVersion(DISH_BY_ID["pav-bhaji"])!.id, "jain-pav-bhaji", "no new Jain version is invented");
  } finally {
    jpb.available = true;
  }
});

test("A7: restoring older drafts moves only the unambiguous Jain line, keeps doubt and history, and a second read adds nothing", () => {
  const key = `menu-sagar:table:${getTable().table}`;
  const old = {
    v: 1, rev: 4, table: getTable().table, session: "oldmeal",
    lines: [
      { key: "a", dishId: "paneer-butter-masala", qty: 1, who: null, round: null, prep: "jain" },
      { key: "b", dishId: "kadai-paneer", qty: 2, who: null, round: null, prep: "jain" },
      { key: "c", dishId: "kothimbir-vadi", qty: 1, who: null, round: null, prep: "jain" },
      { key: "d", dishId: "sev-puri", qty: 1, who: null, round: null, prep: "jain" },
    ],
    placed: { "sev-puri||jain|": 1 },
    rounds: [], bar: [], shortlist: [], reactions: [], deckRound: 1, names: [], review: [], declined: [], proposal: null,
  };
  localStorage.setItem(key, JSON.stringify(old));
  __resetTable();
  __hydrateForTest();
  const t = getTable();
  assert.equal(t.v, 2);
  assert.equal(lineOf("jain-paneer-butter-masala")!.qty, 1, "one plate under one request maps to the listed Jain dish");
  assert.equal(lineOf("kadai-paneer")!.prep, "jain", "two plates under one request stay as they were");
  assert.equal(lineCheck(lineOf("kadai-paneer")!)?.kind, "jain-split");
  assert.equal(lineCheck(lineOf("kothimbir-vadi")!)?.kind, "jain-unlisted");
  assert.equal(lineOf("sev-puri")!.prep, "jain", "an already-ordered line is history");
  assert.equal(lineCheck(lineOf("sev-puri")!), null);
  const once = JSON.stringify(getTable().lines);
  __resetTable();
  __hydrateForTest();
  assert.equal(JSON.stringify(getTable().lines), once, "reading it again changes nothing");
  assert.equal(getTable().lines.length, 4);
});

// ---------- C. Persistence and simultaneous changes ----------

const B825 = [{ dishId: "paneer-butter-masala", qty: 1 }, { dishId: "garlic-naan", qty: 2 }, { dishId: "jeera-rice", qty: 1 }];

test("C1: tab B saves a kebab (₹1,140) while A holds a tikka proposal; A adds it (₹1,560 in both after reload); undo in A gives ₹1,140 in both", async () => {
  assert.ok(addLines(B825, { id: "start" }).ok);
  const b = await twoTabs("c1");
  setProposal({ id: "pending", from: "typed", items: read("one paneer tikka") });
  assert.ok(b.addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }], { id: "kebab" }).ok);
  assert.equal(b.foodTotal(b.getTable()), 1140);
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "pending" }).ok);
  __hydrateForTest();
  b.__hydrateForTest();
  assert.equal(foodTotal(), 1560);
  assert.equal(b.foodTotal(b.getTable()), 1560);
  assert.equal(undoRound("pending"), "removed");
  b.refreshTable();
  assert.equal(foodTotal(), 1140);
  assert.equal(b.foodTotal(b.getTable()), 1140);
});

test("C2: rice − in A and naan + in B at the same moment: ₹1,580 becomes ₹1,465 in both, two rice and three naan", async () => {
  assert.ok(addLines([...B825.slice(0, 2), { dishId: "jeera-rice", qty: 3 }, { dishId: "hara-bhara-kabab", qty: 1 }], { id: "start" }).ok);
  assert.equal(foodTotal(), 1580);
  const b = await twoTabs("c2");
  const rice = lineOf("jeera-rice")!.key;
  const naan = lineOf("garlic-naan")!.key;
  // B has read the table; A's change lands before B writes. B's write replaces A's in storage.
  b.__raceBeforeWrite(() => assert.ok(stepLine(rice, -1).ok));
  assert.ok(b.stepLine(naan, 1).ok);
  const stored = () => JSON.parse(localStorage.getItem(`menu-sagar:table:${getTable().table}`)!);
  assert.equal(stored().lines.find((l: { dishId: string }) => l.dishId === "jeera-rice").qty, 3, "the race happened: A's change was overwritten");
  refreshTable(); // A hears B's write, sees its own change missing, and applies it again on top
  b.refreshTable();
  for (const t of [getTable(), b.getTable()]) {
    assert.equal(lineOf("jeera-rice", t)!.qty, 2);
    assert.equal(lineOf("garlic-naan", t)!.qty, 3);
    assert.equal(foodTotal(t), 1465);
  }
  __hydrateForTest();
  assert.equal(foodTotal(), 1465);
});

test("C3: rice + from both tabs at once makes three rice (₹1,265); replaying an action adds nothing; a later deliberate tap adds one", async () => {
  assert.ok(addLines(B825, { id: "start" }).ok);
  const b = await twoTabs("c3");
  const rice = lineOf("jeera-rice")!.key;
  b.__raceBeforeWrite(() => assert.ok(stepLine(rice, 1, { id: "a-plus" }).ok));
  assert.ok(b.stepLine(rice, 1, { id: "b-plus" }).ok);
  assert.equal(JSON.parse(localStorage.getItem(`menu-sagar:table:${getTable().table}`)!).lines.find((l: { dishId: string }) => l.dishId === "jeera-rice").qty, 2, "the race happened");
  refreshTable();
  b.refreshTable();
  assert.equal(lineOf("jeera-rice")!.qty, 3);
  assert.equal(foodTotal(), 1265);
  assert.equal(b.foodTotal(b.getTable()), 1265);
  const replay = stepLine(rice, 1, { id: "a-plus" });
  assert.ok(replay.ok && replay.duplicate);
  assert.equal(foodTotal(), 1265);
  assert.ok(stepLine(rice, 1).ok);
  assert.equal(lineOf("jeera-rice")!.qty, 4);
});

test("C4: tab B starts a new table and saves a kebab; tab A's old Add and old step are refused; only ₹315 remains (and the other way round)", async () => {
  for (const [first, second] of [["A", "B"], ["B", "A"]] as const) {
    __resetTable();
    localStorage.clear();
    __hydrateForTest();
    const other = await twoTabs(`c4-${first}`);
    const tabs = { A: { addLines, stepLine, startNewTable, getTable, foodTotal, setParty }, B: other };
    const old = tabs[first];
    const fresh_ = tabs[second];
    old.setParty({ ...parseNote("5 people, 2 Jain", EMPTY_PARTY), budget: 1500 });
    assert.ok(old.addLines([{ dishId: "jeera-rice", qty: 1 }], { id: `rice-${first}` }).ok);
    if (second === "A") __hydrateForTest();
    else other.__hydrateForTest();
    const oldMeal = old.getTable().session;
    const riceKey = old.getTable().lines[0].key;
    assert.ok(fresh_.startNewTable().ok);
    assert.ok(fresh_.addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }], { id: `kebab-${second}` }).ok);
    // The old tab still shows the old meal: a pending proposal, a late model reply and a stepper tap all go nowhere.
    assert.equal(old.addLines([{ dishId: "jeera-rice", qty: 1 }], { id: `late-${first}`, meal: oldMeal }).ok, false);
    const step = old.stepLine(riceKey, 1);
    assert.equal(step.ok, false);
    for (const t of [old.getTable(), fresh_.getTable()]) {
      assert.deepEqual(t.lines.map((l) => l.dishId), ["hara-bhara-kabab"]);
      assert.equal(t.party.total, null);
      assert.equal(t.party.budget, null);
      assert.equal(t.proposal, null);
    }
  }
});

test("C5: a removal in A and a stale absolute count in B: the latest order stays, B is told, nothing is recreated", async () => {
  assert.ok(addLines(B825, { id: "start" }).ok);
  const b = await twoTabs("c5");
  const rice = lineOf("jeera-rice")!;
  // B saw rice at version 1 and sets an absolute 3 after A removed it.
  assert.ok(stepLine(rice.key, -1).ok);
  const r = b.setLineQty(rice.key, 3, { ver: rice.ver });
  assert.deepEqual([r.ok, !r.ok && r.problem], [false, "conflict"]);
  b.refreshTable();
  assert.equal(lineOf("jeera-rice", b.getTable()), undefined);
  assert.equal(foodTotal(), 605);
  // A stale absolute count on a line that changed since is refused the same way.
  const naan = lineOf("garlic-naan")!;
  assert.ok(stepLine(naan.key, 1).ok);
  const stale = b.setLineQty(naan.key, 1, { ver: naan.ver });
  assert.equal(!stale.ok && stale.problem, "conflict");
  assert.equal(lineOf("garlic-naan")!.qty, 3);
});

test("C6: a new meal after a five-person table keeps no diners, dishes, undo, proposal or ordered marks, even in a tab that missed the news", async () => {
  setParty(parseNote("Five of us, two veg"));
  assert.ok(addLines(B825, { id: "start" }).ok);
  markPlaced("all");
  setProposal({ id: "p", from: "typed", items: read("one dal tadka") });
  const b = await twoTabs("c6");
  assert.ok(startNewTable().ok);
  const t = getTable();
  assert.deepEqual([t.lines.length, t.rounds.length, Object.keys(t.placed).length, t.party.total, t.proposal, t.names.length], [0, 0, 0, null, null, 0]);
  // Undo can only bring the old meal back while nobody has started on the new one; then nothing old is undone.
  assert.ok(addLines([{ dishId: "chaas", qty: 1 }], { id: "new" }).ok);
  undo(); // takes the chaas out
  assert.equal(undo(), "Started a new table");
  // Tab B missed every notification. Its next read shows the current meal, not the old one.
  b.refreshTable();
  assert.equal(b.getTable().session, getTable().session);
});

// ---------- D. Order rounds ----------

test("D2: starters marked ordered, two new naan: new ₹210, earlier ₹1,430, meal ₹1,640; undo keeps the ordered round; a ₹325 top-up gives ₹1,755", () => {
  assert.ok(addLines([{ dishId: "corn-cheese-balls", qty: 2 }, { dishId: "chicken-lollipop", qty: 2 }], { id: "starters", course: "starters" }).ok);
  assert.equal(foodTotal(), 1430);
  assert.ok(addLines([{ dishId: "garlic-naan", qty: 2 }], { id: "naan" }).ok);
  markPlaced("starters", "naan");
  const split = splitPlaced(getTable());
  const sum = (ls: { dishId: string; qty: number; price?: number }[]) => ls.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0);
  assert.deepEqual([sum(split.fresh), sum(split.earlier), foodTotal()], [210, 1430, 1640]);
  assert.equal(undoRound("naan"), "removed");
  const after = splitPlaced(getTable());
  assert.deepEqual([after.fresh.length, sum(after.earlier)], [0, 1430]);
  assert.ok(addLines([{ dishId: "corn-cheese-balls", qty: 1 }], { id: "topup" }).ok);
  assert.equal(foodTotal(), 1755);
  assert.equal(sum(splitPlaced(getTable()).fresh), 325);
});

test("D3: opening the server view or time passing never marks a round ordered", () => {
  assert.ok(addLines([{ dishId: "corn-cheese-balls", qty: 2 }], { id: "s" }).ok);
  splitPlaced(getTable()); // what the server view reads
  __hydrateForTest();
  assert.deepEqual(getTable().placed, {});
});

// ---------- G. Resilience ----------

test("G1: a failed save shows no success and keeps the total; two retries with the same action id make one change", () => {
  __failWrites(1);
  const first = addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "g1" });
  assert.deepEqual([first.ok, !first.ok && first.problem], [false, "storage"]);
  assert.equal(foodTotal(), 0);
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "g1" }).ok);
  assert.equal(addLines([{ dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "g1" }).ok, false);
  __hydrateForTest();
  assert.equal(foodTotal(), 420);
  // A failed new table keeps the old meal.
  const meal = getTable().session;
  __failWrites(1);
  assert.equal(startNewTable().ok, false);
  assert.equal(getTable().session, meal);
  assert.equal(foodTotal(), 420);
});

test("G3: a price change before Add stops that add; a saved draft line asks; an ordered line keeps its price", () => {
  assert.ok(addLines([{ dishId: "paneer-tikka", qty: 1 }, { dishId: "hara-bhara-kabab", qty: 1 }], { id: "g3" }).ok);
  markPlaced("starters");
  assert.ok(addLines([{ dishId: "jeera-rice", qty: 1 }], { id: "rice" }).ok);
  const d = DISH_BY_ID["jeera-rice"];
  const was = d.price;
  d.price = was + 20;
  const pt = DISH_BY_ID["paneer-tikka"];
  const ptWas = pt.price;
  pt.price = ptWas + 30;
  try {
    const r = addLines([{ dishId: "jeera-rice", qty: 1, price: was }], { id: "late" });
    assert.equal(!r.ok && r.problem, "price");
    assert.deepEqual(lineCheck(lineOf("jeera-rice")!), { kind: "price", was, now: was + 20 });
    assert.equal(lineCheck(lineOf("paneer-tikka")!), null, "already ordered: history keeps its price");
    assert.equal(foodTotal(), 420 + 315 + was, "totals use the price each plate was added at");
  } finally {
    d.price = was;
    pt.price = ptWas;
  }
});

test("G4: menu Paneer Tikka + Hara Bhara Kebab = ₹735, undo and re-add; a fresh meal through generated cards: PBM + Paneer Tikka = ₹815", () => {
  assert.ok(addOne("paneer-tikka").ok);
  assert.ok(addOne("hara-bhara-kabab").ok);
  assert.equal(foodTotal(), 735);
  undo();
  assert.equal(foodTotal(), 420);
  assert.ok(addOne("hara-bhara-kabab").ok);
  assert.equal(foodTotal(), 735);
  startNewTable();
  assert.ok(addLines([{ dishId: "paneer-butter-masala", qty: 1, price: 395 }, { dishId: "paneer-tikka", qty: 1, price: 420 }], { id: "cards", course: "guide" }).ok);
  assert.equal(foodTotal(), 815);
});

test("A3 path: the planner holds a non-Jain bread for an all-Jain table, and its swap is on the Jain menu", () => {
  const items = read("Two of us, both Jain. One Paneer Butter Masala and two Garlic Naan.");
  const n = items.findIndex((i) => i.dishId === "garlic-naan");
  assert.ok(items[n].conflict);
  const swapped = useFitting(items, n);
  assert.ok(DISH_BY_ID[swapped[n].dishId!].jain === "yes");
});
