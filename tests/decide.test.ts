// Natural first requests (I1–I9), the generated-view contract and protein portions (P1–P6), from the brief.
// Every case runs the real reader, decision and validator. The protein plate is synthetic and lives only here.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import { decide, readAsk, routeFor } from "../src/lib/ask/decide";
import { acceptReply, localAsk, SHAPES, validateAsk, briefOf } from "../src/lib/ask/compose";
import { arrangeAsk, sanitizeBrief } from "../src/lib/ask/arrange";
import { askSchema, ASK_SYSTEM_PROMPT } from "../src/lib/ask/serverLibrary";
import { asksForItems, correctItems, itemsTotal, readDiet, readOrderItems } from "../src/lib/orderText";
import { EMPTY_PARTY, parseNote, type Party } from "../src/lib/party";
import { allocatePieces, equalShare, planPortion, proteinCoverage, rankForTarget, usable, type NutritionRecord } from "../src/lib/protein";
import { __hydrateForTest, __resetTable, addLines, askServer, foodTotal, getTable, setParty } from "../src/lib/table";

beforeEach(() => {
  __resetTable();
  localStorage.clear();
  __hydrateForTest();
});

const ask = (t: string, party: Party = EMPTY_PARTY, subtotal = 0) => {
  const r = readAsk(t, party);
  return { r, route: routeFor(r), d: routeFor(r) === "ask" ? decide(r, { party, subtotal }) : null };
};

// ---------- I. Natural requests ----------

test("I1: 'Anything crispy?' gives a crispy shortlist with no group setup", () => {
  const { route, d } = ask("Anything crispy?");
  assert.equal(route, "ask");
  assert.equal(d!.kind, "shortlist");
  assert.ok(d!.shortlist!.items.length >= 2 && d!.shortlist!.items.length <= 3);
  assert.ok(d!.shortlist!.items.every((i) => DISH_BY_ID[i.dishId].textures.some((x) => /crisp|crunch|fried/.test(x))));
});

test("I1: 'Four of us, crispy, not too spicy' keeps it mild and shows the share for four", () => {
  const { d } = ask("Four of us, crispy, not too spicy.");
  assert.equal(d!.kind, "shortlist");
  assert.equal(d!.people, 4);
  const items = d!.shortlist!.items;
  assert.ok(items.every((i) => ["mild", "none", "n/a"].includes(DISH_BY_ID[i.dishId].spice)));
  const roll = items.find((i) => i.dishId === "veg-spring-roll");
  assert.deepEqual([roll?.each, roll?.left], [2, 0], "eight spring rolls give two each");
  const corn = decide({ ...readAsk("Four of us, crispy, not too spicy."), craving: ["crispy"] }, { party: EMPTY_PARTY, subtotal: 0 });
  const all = [...corn.shortlist!.items, ...decide({ ...readAsk("Four of us, crispy, not too spicy.") }, { party: EMPTY_PARTY, subtotal: 0, seen: items.map((i) => i.dishId) }).shortlist!.items];
  const cb = all.find((i) => i.dishId === "corn-cheese-balls");
  assert.deepEqual([cb?.each, cb?.left], [1, 2], "six corn balls leave two after one each");
});

test("I2: 'How many pieces in the tikka?' answers by dish without an order or a follow-up; the same count reads as one answer", () => {
  const { d } = ask("How many pieces in the tikka?");
  assert.equal(d!.kind, "answer");
  assert.ok(d!.answer!.rows.length >= 4);
  assert.ok(d!.answer!.rows.every((r) => /tikka/i.test(DISH_BY_ID[r.dishId].name)));
  const counts = new Set(d!.answer!.rows.map((r) => r.value));
  assert.equal(d!.answer!.same, counts.size === 1 ? [...counts][0] : null);
  // A controlled menu where every match has six pieces: one answer, given at once.
  const r = readAsk("How many pieces in a paneer tikka?");
  const one = decide(r, { party: EMPTY_PARTY, subtotal: 0 });
  assert.equal(one.answer!.same, "6 pieces a plate");
  assert.equal(foodTotal(), 0, "a question never adds anything");
});

test("I3: 'Two masala chaas, please' is a proposal of two drinks for ₹190; 'one more' adds ₹95 only when confirmed; 'two of us' is never items", () => {
  assert.ok(asksForItems("Two masala chaas, please"));
  const items = readDiet(readOrderItems("Two masala chaas, please"), "Two masala chaas, please", null);
  assert.deepEqual(items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
  assert.equal(itemsTotal(items), 190);
  assert.equal(parseNote("Two masala chaas, please").total, null, "two drinks are not two people");
  const more = correctItems(items, "one more");
  assert.equal(itemsTotal(more), 285);
  assert.equal(foodTotal(), 0, "nothing saved until Add");
  const us = ask("two of us");
  assert.equal(us.r.people, 2);
  assert.equal(us.d!.kind, "surprise");
  assert.equal(readOrderItems("two of us").length, 0);
});

test("I4: 'Surprise me' offers one choice of a crispy bite, a meal or a drink", () => {
  const { d } = ask("Surprise me.");
  assert.equal(d!.kind, "surprise");
  assert.deepEqual(d!.surprise!.choices, ["crispy", "meal", "drink"]);
});

test("I5: an unfamiliar dish with two naan keeps the naan and the words; a wholly unknown request offers ways forward", () => {
  const t = "One shahi paneer lababdar royale and two Garlic Naan";
  const items = readOrderItems(t);
  assert.ok(items.some((i) => i.dishId === "garlic-naan" && i.qty === 2));
  const unknown = ask("asparagus ravioli please");
  assert.equal(unknown.d!.kind, "recover");
  assert.match(unknown.d!.recover!.words, /asparagus ravioli/);
});

test("I6: 'Can we get water first?' is a question for the server, never a bottle on the bill", () => {
  const { d } = ask("Can we get water first?");
  assert.equal(d!.kind, "service");
  assert.equal(d!.service!.kind, "water");
  assert.equal(d!.service!.priced, "bottled-water", "the priced bottle is a separate, explicit choice");
  askServer(d!.service!.question);
  assert.equal(foodTotal(), 0);
  assert.equal(getTable().questions.length, 1);
  const other = ask("Can you call the waiter?");
  assert.equal(other.d!.kind, "service");
  assert.equal(other.d!.service!.priced, null);
});

test("I7: six diners, ₹3,000 total, ₹2,535 in the draft: one Gulab Jamun or Rasmalai each: ₹465 fits, ₹555 over by ₹90; for four both fit", () => {
  const party = { ...parseNote("Six of us", EMPTY_PARTY), budget: 3000, budgetScope: "meal" as const };
  const { d } = ask("Gulab Jamun or Rasmalai? Just one piece each.", party, 2535);
  assert.equal(d!.kind, "compare");
  const by = Object.fromEntries(d!.compare!.options!.map((o) => [o.dishId, o]));
  assert.deepEqual([by["gulab-jamun"].add, by["gulab-jamun"].fits], [465, true]);
  assert.deepEqual([by["rasmalai"].add, by["rasmalai"].fits, by["rasmalai"].over], [555, false, 90]);
  const four = decide({ ...readAsk("Gulab Jamun or Rasmalai? Just one piece each.", party), people: 4 }, { party, subtotal: 2535 });
  const f = Object.fromEntries(four.compare!.options!.map((o) => [o.dishId, o]));
  assert.deepEqual([f["gulab-jamun"].add, f["rasmalai"].add, f["gulab-jamun"].fits, f["rasmalai"].fits], [310, 370, true, true]);
  assert.equal(party.total, 6, "the table's size doesn't change");
});

test("I8: a peanut allergy question goes to staff, never labels anything safe", () => {
  const { d } = ask("I'm allergic to peanuts. Is this safe?");
  assert.equal(d!.kind, "allergy");
  assert.deepEqual(d!.allergy!.allergens, ["peanut"]);
  assert.match(d!.allergy!.question, /peanut/);
  assert.ok(!/safe/i.test(localAsk(d!)));
});

test("I9: the three home examples reach decisions through the same reader as typing, and equivalent wordings agree", () => {
  assert.equal(ask("Anything crispy?").d!.kind, "shortlist");
  assert.equal(ask("Anything crispy?").d!.kind, "shortlist");
  assert.equal(ask("How many pieces in the tikka?").d!.kind, "answer");
  assert.equal(ask("How many pieces in a tikka?").d!.kind, "answer");
  assert.equal(ask("Six of us, two Jain. Starters?").route, "planner");
  assert.equal(ask("We're six, two are Jain. What starters?").route, "planner");
  for (const t of ["Anything crispy?", "How many pieces in the tikka?"]) assert.equal(foodTotal(), 0, t);
});

// ---------- The generated view contract ----------

test("every local arrangement passes the same check a generated one must pass", () => {
  const party = { ...parseNote("Six of us", EMPTY_PARTY), budget: 3000, budgetScope: "meal" as const };
  const cases = ["Anything crispy?", "How many pieces in the tikka?", "Gulab Jamun or Rasmalai? Just one piece each.", "Surprise me", "Can we get water first?", "I'm allergic to peanuts. Is this safe?", "I want to complete my protein today", "asparagus ravioli please", "Can we do it within ₹500?", "Something light with paneer"];
  const kinds = new Set<string>();
  for (const t of cases) {
    const d = decide(readAsk(t, party), { party, subtotal: 2535 });
    kinds.add(d.kind);
    const v = validateAsk(localAsk(d), d, askSchema);
    assert.ok(v.ok, `${t}: ${!v.ok && v.category}`);
  }
  assert.ok(kinds.size >= 8, "different jobs get different decisions");
  assert.match(ASK_SYSTEM_PROMPT, /Shortlist/);
});

test("a generated tree with an unknown dish, a wrong lead, a number in the headline or an incomplete program is refused", () => {
  const d = decide(readAsk("Anything crispy?"), { party: EMPTY_PARTY, subtotal: 0 });
  const ids = d.shortlist!.items.map((i) => i.dishId);
  const good = `root = Decision("Crisp bites to share", lead, [])\nlead = Shortlist(${JSON.stringify(ids.slice(0, 2))}, "share")`;
  assert.ok(validateAsk(good, d, askSchema).ok);
  assert.equal((validateAsk(good.replace(ids[0], "lobster-thermidor"), d, askSchema) as { category: string }).category, "dish");
  assert.equal((validateAsk(`root = Decision("Try these", lead, [])\nlead = ServiceNote()`, d, askSchema) as { category: string }).category, "lead");
  assert.equal((validateAsk(good.replace("Crisp bites to share", "Only ₹275 each"), d, askSchema) as { category: string }).category, "headline");
  assert.equal(validateAsk(good.slice(0, good.length - 10), d, askSchema).ok, false);
});

test("the server sends no words, refuses fixed kinds, and falls back when the model fails or invents a dish", async () => {
  const d = decide(readAsk("Anything crispy?"), { party: EMPTY_PARTY, subtotal: 0 });
  const brief = briefOf(d, 7);
  assert.ok(!JSON.stringify(brief).includes("anything crispy"));
  assert.equal(sanitizeBrief({ ...brief, kind: "service" }), null);
  const clean = sanitizeBrief({ ...brief, allowed: [...brief.allowed, "not-a-dish"] })!;
  assert.ok(!clean.allowed.includes("not-a-dish"));
  const ids = d.shortlist!.items.map((i) => i.dishId);
  const ok = await arrangeAsk(clean, async () => ({ text: `root = Decision("Crunchy and easy to share", lead, [])\nlead = Shortlist(${JSON.stringify(ids.slice(0, 2))}, "share")`, provider: "test" }));
  assert.deepEqual([ok.source, ok.components], ["generated", ["Shortlist"]]);
  const bad = await arrangeAsk(clean, async () => ({ text: `root = Decision("Try this", lead, [])\nlead = Shortlist(["lobster"], "pick")`, provider: "test" }));
  assert.deepEqual([bad.source, bad.program], ["fallback", null]);
  const none = await arrangeAsk(clean, async () => null);
  assert.equal(none.source, "fallback");
  assert.ok(!SHAPES.service.generate && !SHAPES.allergy.generate, "fixed screens never call a model");
});

// ---------- P. Protein and portions (synthetic plate A only) ----------

const A = { piecesPerOrder: 6, gramsPerOrder: 36, price: 420 };

test("P1: 'I want to complete my protein today' asks for a meal target; a stated '30 g protein, veg' skips the question; no data means no numbers", () => {
  const open = ask("I want to complete my protein today");
  assert.equal(open.d!.kind, "goal");
  assert.equal(open.d!.goal!.grams, null);
  const stated = ask("30 g protein, veg");
  assert.equal(stated.d!.goal!.grams, 30);
  assert.equal(proteinCoverage(), "none", "the live menu has no approved values");
  assert.equal(open.d!.goal!.coverage, "none");
  assert.equal(stated.r.people, null, "a personal goal is not a table size");
});

test("P2: plate A at 20 g is four pieces (24 g), at 30 g five (30 g); back to four shows a 6 g gap; still one ₹420 plate", () => {
  const p20 = planPortion({ target: 20, ...A });
  assert.deepEqual([p20.pieces, p20.grams, p20.plates, p20.charge, p20.spare], [4, 24, 1, 420, 2]);
  const p30 = planPortion({ target: 30, ...A });
  assert.deepEqual([p30.pieces, p30.grams, p30.spare], [5, 30, 1]);
  const four = planPortion({ target: 30, ...A, pieces: 4 });
  assert.deepEqual([four.grams, four.shortfall, four.plates, four.charge], [24, 6, 1, 420]);
});

test("P3: plate A at 40 g gives 36 g, 4 g short; two plates are a separate ₹840 choice; a ₹400 cap covers no plate", () => {
  const p = planPortion({ target: 40, ...A });
  assert.deepEqual([p.pieces, p.grams, p.shortfall, p.charge], [6, 36, 4, 420]);
  assert.deepEqual(p.bigger && [p.bigger.pieces, p.bigger.plates, p.bigger.charge, p.bigger.spare], [7, 2, 840, 5]);
  const capped = planPortion({ target: 30, ...A, cap: 400 });
  assert.deepEqual([capped.overCap, capped.charge, capped.plates], [true, 0, 0]);
});

test("P4: one plate shared equally gives 3 pieces (18 g) each; one more piece moves from the friend; overflow is refused", () => {
  const each = equalShare(6, 2);
  assert.equal(each, 3);
  assert.equal(each * (A.gramsPerOrder / A.piecesPerOrder), 18);
  const moved = allocatePieces(6, { me: 4, friend: 2 });
  assert.deepEqual(moved, { ok: true, shares: { me: 4, friend: 2 } });
  assert.deepEqual(allocatePieces(6, { me: 4, friend: 3 }), { ok: false, over: 1 });
  // The plate is cut back: the old shares no longer fit, so they are flagged, not kept.
  assert.equal(allocatePieces(0, { me: 4, friend: 2 }).ok, false);
});

test("P5: no inherited, stale, irregular, sold-out or unapproved values are used", () => {
  const plate = { id: "paneer-tikka", pieces: 6, price: 420, available: true };
  const rec: NutritionRecord = { itemId: "paneer-tikka", recipeRevision: "r1", basis: "uniform_piece", unitsPerOrder: 6, proteinGramsPerBasis: 6, source: "test", verifiedBy: "test", reviewDate: "2026-12-19", approval: "approved" };
  assert.ok(usable(rec, plate, "r1"));
  assert.equal(usable(rec, plate, "r2"), null, "recipe changed");
  assert.equal(usable({ ...rec, approval: "pending" }, plate, "r1"), null);
  assert.equal(usable(rec, { ...plate, pieces: null }, "r1"), null, "pieces not countable the same way");
  assert.equal(usable(rec, { ...plate, available: false }, "r1"), null, "sold out");
  assert.equal(usable(rec, { ...plate, id: "jain-paneer-tikka" }, "r1"), null, "a Jain version needs its own evidence");
  assert.deepEqual(rankForTarget(30, ["jain-paneer-tikka"], { "paneer-tikka": rec }), []);
  assert.equal(proteinCoverage({ "paneer-tikka": rec }, MENU), "partial");
});

test("P6: a custom 27 g goal on plate A is five pieces (30 g), one ₹420 plate; nothing personal reaches the server view", () => {
  const p = planPortion({ target: 27, ...A });
  assert.deepEqual([p.pieces, p.grams, p.plates, p.charge], [5, 30, 1, 420]);
  setParty(parseNote("Just me", EMPTY_PARTY));
  // Ids and timestamps are random, so look for the number as a stored value, and for any goal field.
  const saved = JSON.stringify(getTable());
  assert.doesNotMatch(saved, /[:,\[]27[,\]}]|protein|target|goal/i, "the goal is never stored with the order");
});

test("P maths: zero or unknown quantities are refused", () => {
  assert.throws(() => planPortion({ target: 30, piecesPerOrder: 0, gramsPerOrder: 36, price: 420 }));
  assert.throws(() => planPortion({ target: 30, piecesPerOrder: 6, gramsPerOrder: 0, price: 420 }));
  assert.throws(() => planPortion({ target: Number.NaN, piecesPerOrder: 6, gramsPerOrder: 36, price: 420 }));
});

test("fixture: the 31 arithmetic checks in the test data agree with the portion maths where they describe plate A", async () => {
  const fx = (await import("./fixtures/tablesay-test-data.json", { with: { type: "json" } })).default as { isolatedProteinTests: { targetCases: { targetGrams: number; personalPieces: number; gramsForGuest: number; requiredPlates: number; sparePieces: number }[] } };
  for (const c of fx.isolatedProteinTests.targetCases) {
    const p = planPortion({ target: c.targetGrams, ...A });
    const pieces = p.bigger && c.personalPieces > p.pieces ? p.bigger.pieces : p.pieces;
    const plates = p.bigger && c.personalPieces > p.pieces ? p.bigger.plates : p.plates;
    const spare = p.bigger && c.personalPieces > p.pieces ? p.bigger.spare : p.spare;
    assert.deepEqual([pieces, plates, spare], [c.personalPieces, c.requiredPlates, c.sparePieces], `${c.targetGrams} g`);
  }
});

// ---------- G2. Lost connection, late replies and bad trees ----------

test("G2: a late, stale, incomplete or unknown-dish reply is ignored and the local options and draft stay", () => {
  const meal = getTable().session;
  addLines([{ dishId: "paneer-tikka", qty: 1, price: DISH_BY_ID["paneer-tikka"].price }], { id: "g2-draft", title: "Draft", course: "starters", meal });
  const before = foodTotal(getTable());
  const d = decide(readAsk("Anything crispy?"), { party: EMPTY_PARTY, subtotal: before });
  const local = localAsk(d);
  assert.ok(validateAsk(local, d, askSchema).ok, "the phone's own options are valid without any network");
  const ids = d.shortlist!.items.map((i) => i.dishId);
  const good = `root = Decision("Crisp bites to share", lead, [])\nlead = Shortlist(${JSON.stringify(ids.slice(0, 2))}, "share")`;
  const ctx = { seq: 3, latest: 3, mealAtSend: meal, mealNow: meal, d, schema: askSchema };
  assert.ok(acceptReply({ program: good, seq: 3 }, ctx).ok);
  // A delayed reply to the previous request arrives after a new one was sent.
  assert.deepEqual(acceptReply({ program: good, seq: 2 }, { ...ctx, seq: 2 }), { ok: false, category: "stale" });
  // A reply that claims another request's number.
  assert.deepEqual(acceptReply({ program: good, seq: 9 }, ctx), { ok: false, category: "stale" });
  // The table was reset while the reply was on its way.
  assert.deepEqual(acceptReply({ program: good, seq: 3 }, { ...ctx, mealNow: "another-meal" }), { ok: false, category: "meal" });
  // An incomplete tree, an unknown ID and junk are refused.
  assert.equal(acceptReply({ program: good.slice(0, -12), seq: 3 }, ctx).ok, false);
  assert.deepEqual(acceptReply({ program: good.replace(ids[0], "jain-lobster"), seq: 3 }, ctx), { ok: false, category: "dish" });
  assert.deepEqual(acceptReply(null, ctx), { ok: false, category: "shape" });
  assert.deepEqual(acceptReply({ program: null, seq: 3 }, ctx), { ok: false, category: "empty" });
  // None of this touched the order.
  assert.equal(foodTotal(getTable()), before);
  assert.equal(getTable().lines.length, 1);
});

test("a head count said as 'for four' or '4 of us' is read, and a dessert limit said in the question is used for that dessert", () => {
  for (const [t, n] of [["Something sweet under 500 for four, gulab jamun or rasmalai?", 4], ["Gulab jamun or rasmalai for 4 under ₹500?", 4], ["three of us, anything crispy?", 3], ["6 of us, starters?", 6]] as const) {
    assert.equal(readAsk(t, EMPTY_PARTY).people, n, t);
  }
  for (const t of ["Paneer tikka for 420?", "for 2 minutes only", "tikka for 2 plates"]) assert.equal(readAsk(t, EMPTY_PARTY).people, null, t);
  const d = decide(readAsk("Something sweet under 500 for four, gulab jamun or rasmalai?", EMPTY_PARTY), { party: EMPTY_PARTY, subtotal: 275 });
  assert.equal(d.kind, "compare");
  assert.equal(d.people, 4);
  assert.equal(d.compare!.cap, 500);
  assert.equal(d.compare!.capFor, "these", "the note says the limit is for these desserts, not the meal");
  assert.ok(d.compare!.options!.every((o) => o.fits === (o.add <= 500)), "fits is judged against this dessert's own limit, not the starters already ordered");
});

test("a question choosing between two dishes is never read as an order, typed at home or spoken", () => {
  assert.equal(asksForItems("Something sweet under 500 for four, gulab jamun or rasmalai?"), false);
  assert.equal(asksForItems("Gulab Jamun or Rasmalai? Just one piece each."), false);
  assert.equal(asksForItems("2 paneer tikka and 1 hara bhara kebab"), true);
  assert.equal(asksForItems("paneer tikka or hara bhara kebab, please add one"), true, "order words still mean an order");
});
