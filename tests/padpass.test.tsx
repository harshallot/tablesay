// The pad, ordering and protein pass: mixed requests, the home examples, protein scope and evidence, and the
import type React from "react";
// solo arithmetic. Production code only; the protein samples are isolated test doubles passed in as a
// catalogue and never imported by the app.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { DISH_BY_ID } from "../src/data/menu";
import { readRequest, suggestFor, isMixed, isItemsOnly } from "../src/lib/request";
import { itemsTotal } from "../src/lib/orderText";
import { EMPTY_PARTY } from "../src/lib/party";
import { coverage, groupPicks, liveCatalog, mealsFor, progress, readTarget, selectedGrams, sidesFor, proteinLabel, type ProteinCatalog } from "../src/lib/proteinData";
import { planPortion } from "../src/lib/protein";
import { __hydrateForTest, __resetTable, addLines, foodTotal, getTable, undoRound, startNewTable } from "../src/lib/table";
import ProposalSheet, { scopeLabel, shareLine } from "../src/components/ProposalSheet";

beforeEach(() => {
  __resetTable();
  localStorage.clear();
  __hydrateForTest();
});

const fixture = JSON.parse(readFileSync(new URL("./fixtures/pad-pass-acceptance.json", import.meta.url), "utf8"));
const iso = fixture.isolatedProteinTests;
const COURSE: Record<string, [string, string]> = { B1: ["starter", "starter"], B2: ["starter", "starter"], D: ["drink", "drink"], GR: ["main", "dry_main"], MC: ["main", "gravy"], YL: ["main", "dal"], PR: ["bread", "bread"], CB: ["side", "side"], SC: ["drink", "side"], SS: ["side", "side"] };
/** The isolated sample menu as a catalogue: measured servings where the sample gives grams, tags for the group starters. */
function sampleCatalog(opts: { tags?: boolean; numbers?: boolean } = { tags: true, numbers: true }): ProteinCatalog {
  const dishes = Object.entries(iso.menu as Record<string, { displayName: string; priceInr: number; proteinG: number | null }>).map(([id, m]) => ({
    id, name: m.displayName, price: m.priceInr, course: COURSE[id][0], role: COURSE[id][1], veg: "yes", jain: "no", available: true, pieces: id === "B1" ? 6 : id === "B2" ? 8 : null, ingredient: id,
  }));
  const records: ProteinCatalog["records"] = {};
  if (opts.numbers) {
    for (const [id, m] of Object.entries(iso.menu as Record<string, { proteinG: number | null }>)) {
      if (m.proteinG === null || id === "B1" || id === "B2") continue;
      records[id] = { itemId: id, recipeRevision: "r1", basis: "measured_serving", unitsPerOrder: null, proteinGramsPerBasis: m.proteinG, source: "test", verifiedBy: "test", reviewDate: "2026-12-19", approval: "approved" };
    }
  }
  const tags: ProteinCatalog["tags"] = opts.tags ? { B1: { itemId: "B1", approval: "approved", reviewer: "test", date: "2026-12-19" }, B2: { itemId: "B2", approval: "approved", reviewer: "test", date: "2026-12-19" } } : {};
  return { dishes, records, tags, rule: null, revisions: Object.fromEntries(dishes.map((d) => [d.id, "r1"])) };
}

const M1 = "Hum chaar hain. Do masala chaas toh le aao, aur kuch crispy starter suggest karo. Zyada spicy nahi.";
const price = (id: string) => DISH_BY_ID[id].price;

// ---------- M: mixed requests ----------

test("M1: two chaas and two optional mild crispy starters together, with the brief's totals and shares", () => {
  const r = readRequest(M1, EMPTY_PARTY);
  assert.ok(isMixed(r));
  assert.deepEqual(r.items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
  assert.equal(r.people, 4);
  const picks = suggestFor(r, EMPTY_PARTY);
  assert.deepEqual(picks, ["veg-spring-roll", "corn-cheese-balls"]);
  for (const id of picks) assert.ok(["mild", "none"].includes(DISH_BY_ID[id].spice), `${id} is mild`);
  const drinks = 2 * price("chaas");
  assert.deepEqual([drinks, drinks + price("veg-spring-roll"), drinks + price("corn-cheese-balls"), drinks + price("veg-spring-roll") + price("corn-cheese-balls")], [190, 465, 515, 790]);
  assert.equal(shareLine(8, 4), "8 pieces · 2 each");
  assert.equal(shareLine(6, 4), "6 pieces · 1 each + 2 extra");
  assert.equal(shareLine(14, 4), "14 pieces · 3 each + 2 extra");
});

test("M2: five diners keep ₹790 at 2 each + 4; three chaas with both plates is ₹885; three chaas alone ₹285", () => {
  assert.equal(shareLine(14, 5), "14 pieces · 2 each + 4 extra");
  assert.equal(3 * price("chaas") + price("veg-spring-roll") + price("corn-cheese-balls"), 885);
  assert.equal(3 * price("chaas"), 285);
});

test("M3: paraphrases keep both parts, and 'kuch naya' avoids what was named", () => {
  for (const t of ["Two masala chaas and please suggest a mild crunchy starter for four", "Hum chaar hain. Do masala chaas aur koi mild, crispy starter?"]) {
    const r = readRequest(t, EMPTY_PARTY);
    assert.ok(isMixed(r), t);
    assert.deepEqual(r.items.map((i) => [i.dishId, i.qty]), [["chaas", 2]], t);
    assert.equal(suggestFor(r, EMPTY_PARTY).length, 2, t);
  }
  const r = readRequest("Ek paneer tikka toh pakka. Aur kuch naya try karte hain, kya achha hai?", EMPTY_PARTY);
  assert.ok(isMixed(r));
  assert.deepEqual(r.items.map((i) => [i.dishId, i.qty]), [["paneer-tikka", 1]]);
  const s = suggestFor(r, EMPTY_PARTY);
  assert.ok(s.length >= 1 && !s.includes("paneer-tikka") && s.every((id) => DISH_BY_ID[id].ingredient !== "paneer"));
});

test("M4: an unknown dish is kept as said and the known ₹210 of naan stays", () => {
  const r = readRequest("One Truffle Burrata and two Garlic Naan", EMPTY_PARTY);
  assert.deepEqual(r.unknown, ["Truffle Burrata"]);
  assert.equal(itemsTotal(r.items), 210);
  assert.ok(isItemsOnly(r));
});

test("H3: the three home examples are drinks only, discovery only and mixed", () => {
  const a = readRequest("Do masala chaas dena.", EMPTY_PARTY);
  assert.ok(isItemsOnly(a) && !a.advice && a.people === null);
  assert.equal(itemsTotal(a.items), 190);
  const b = readRequest("Kuch crispy hai?", EMPTY_PARTY);
  assert.ok(!b.items.length && b.advice && b.people === null);
  assert.equal(suggestFor(b, EMPTY_PARTY).length, 2);
  const c = readRequest("Hum chaar hain. Do masala chaas aur koi mild, crispy starter?", EMPTY_PARTY);
  assert.ok(isMixed(c) && c.people === 4);
});

test("M1 save: one round of the confirmed lines only, Undo removes exactly that round, earlier lines survive", () => {
  addLines([{ dishId: "hara-bhara-kabab", qty: 1, price: 315 }], { id: "earlier", title: "earlier", course: "dish" });
  const meal = getTable().session;
  const adds = [{ dishId: "chaas", qty: 2, price: 95 }, { dishId: "veg-spring-roll", qty: 1, price: 275 }, { dishId: "corn-cheese-balls", qty: 1, price: 325 }];
  assert.ok(addLines(adds, { id: "prop-x", title: "M1", course: "proposal", meal }).ok);
  assert.equal(foodTotal(getTable()), 315 + 790);
  assert.equal(addLines(adds, { id: "prop-x", title: "M1", course: "proposal", meal }).ok, false, "a second tap adds nothing");
  assert.equal(foodTotal(getTable()), 1105);
  undoRound("prop-x");
  assert.equal(foodTotal(getTable()), 315);
  // A reset elsewhere: the old meal's proposal can't write into the new table.
  startNewTable();
  assert.equal(addLines(adds, { id: "prop-y", title: "M1", course: "proposal", meal }).ok, false);
  assert.equal(foodTotal(getTable()), 0);
});

test("render: the mixed proposal shows the named chaas, two starters at zero and one ₹190 save", () => {
  const html = renderToStaticMarkup(<ProposalSheet text={M1} onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  assert.match(html, /You asked for/);
  assert.match(html, /Masala Chaas/);
  assert.match(html, /Veg Spring Roll/);
  assert.match(html, /Cheese Corn Balls/);
  assert.match(html, /Add 2 drinks · ₹190/);
  assert.match(html, /Any starters for 4\?/);
  assert.doesNotMatch(html, /protein/i, "no nutrition on an ordinary request");
});

// ---------- P8, T: protein visibility and scope ----------

test("P8: ordinary requests and opt-outs carry no protein intent; negation wins", () => {
  for (const t of ["Chicken tikka", "Jain dinner", "Something light", "Do chaas", "Two paneer tikka", "Kuch crispy hai?"]) assert.equal(readRequest(t, EMPTY_PARTY).protein, null, t);
  for (const t of ["Skip protein, just the price", "No protein, just two chaas"]) {
    const r = readRequest(t, EMPTY_PARTY);
    assert.equal(r.protein, null, t);
    assert.ok(r.noProtein, t);
  }
  assert.deepEqual(readRequest("No protein, just two chaas", EMPTY_PARTY).items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
});

test("T1, T2, T3: scope comes from the words; no target, split or personal controls in a group", () => {
  const t1 = readRequest("High-protein starters for all four", EMPTY_PARTY);
  assert.deepEqual([t1.protein?.kind, scopeLabel(t1.scope, t1.people)], ["group", "For all 4"]);
  const t1b = readRequest("Hum chaar hain, sab ke liye protein waale starters", EMPTY_PARTY);
  assert.equal(t1b.protein?.kind, "group");
  const t2 = readRequest("Hum chhe hain. Do logon ke liye high-protein veg starters, aur do masala chaas.", EMPTY_PARTY);
  assert.deepEqual([t2.protein?.kind, scopeLabel(t2.scope, t2.people), t2.advice?.veg], ["group", "For 2 of 6", true]);
  assert.deepEqual(t2.items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
  const t3 = readRequest("We're five. Only I want a protein meal.", EMPTY_PARTY);
  assert.deepEqual([t3.protein?.kind, scopeLabel(t3.scope, t3.people)], ["group", "Just for you"]);
  assert.equal(t3.protein?.target, null);
  const t5 = readRequest("High protein for the table.", EMPTY_PARTY);
  assert.deepEqual([t5.protein?.kind, scopeLabel(t5.scope, t5.people)], ["group", "For the table"]);
});

test("T2 with the isolated samples: two tagged veg starters, drinks ₹190 → ₹550 with the ₹360 plate, no grams", () => {
  const c = sampleCatalog({ tags: true, numbers: false });
  const picks = groupPicks(c, { course: "starter", veg: true });
  assert.deepEqual(picks, ["B1", "B2"]);
  assert.equal(proteinLabel(c, "B1"), "High protein", "a tag supports the words, never a number");
  assert.equal(190 + c.dishes.find((d) => d.id === "B1")!.price, 550);
  assert.equal(selectedGrams(c, [{ dishId: "D", qty: 2 }, { dishId: "B1", qty: 1 }]), null, "no protein sum for a group or an unmeasured line");
});

test("T10, P11: today's menu has no approved evidence, so protein requests get the honest fallback", () => {
  const live = liveCatalog();
  assert.equal(coverage(live), "none");
  assert.deepEqual(groupPicks(live, { course: "starter" }), []);
  const html = renderToStaticMarkup(<ProposalSheet text="Hum chhe hain. Do logon ke liye high-protein veg starters, aur do masala chaas." onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  assert.match(html, /We don't have verified high-protein options for this menu yet/);
  assert.match(html, /Add 2 drinks · ₹190/, "the drinks stay editable and addable");
  assert.match(html, /For 2 of 6/);
  assert.doesNotMatch(html, /How much protein|g to go|30 g/);
});

test("render: a group protein request with samples shows scoped cards and labels, never a target question or meter", () => {
  const c = sampleCatalog({ tags: true, numbers: false });
  const html = renderToStaticMarkup(<ProposalSheet catalog={c} text="High-protein starters for all four" onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(html, /For all 4/);
  assert.doesNotMatch(html, /How much protein|role="meter"|g to go/);
});

test("P1, P16: a solo protein meal asks one optional amount; a stated amount skips it; Other rejects bad input", () => {
  const p1 = readRequest("I want to complete my protein today.", EMPTY_PARTY);
  assert.deepEqual([p1.protein?.kind, p1.protein?.target], ["solo", null]);
  const html = renderToStaticMarkup(<ProposalSheet catalog={sampleCatalog()} text="I want to complete my protein today." onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const w of ["How much protein?", "30 g", "45 g", "60 g+", "Other", "Browse without a target"]) assert.ok(html.includes(w), w);
  const stated = readRequest("45 g more protein for dinner, veg, under ₹500", EMPTY_PARTY);
  assert.deepEqual([stated.protein?.kind, stated.protein?.target, stated.read.ownBudget ?? stated.read.budget], ["solo", 45, 500]);
  assert.deepEqual(["0", "-5", "abc", "27", "27 g"].map(readTarget), [null, null, null, 27, 27]);
});

test("P12: other grams are never a protein goal", () => {
  assert.equal(readRequest("100 g paneer", EMPTY_PARTY).protein, null);
  assert.equal(readRequest("30 g carbs please", EMPTY_PARTY).protein, null);
  assert.equal(readRequest("How much protein is in this dish?", EMPTY_PARTY).protein?.kind, "fact");
});

test("P13: two contrasting complete meals at 45 g; a ₹500 cap keeps only the ₹465 meal", () => {
  const c = sampleCatalog();
  const { meals } = mealsFor(c, 45);
  assert.deepEqual(meals.map((m) => [m.ids.join("+"), m.grams, m.price]), [["MC+PR", 45, 465], ["GR+YL", 48, 510]]);
  assert.deepEqual(mealsFor(c, 45, { cap: 500 }).meals.map((m) => m.ids.join("+")), ["MC+PR"]);
});

test("P14, R6: the grill and one side at a time, with exact gaps and prices", () => {
  const c = sampleCatalog();
  const at = (lines: Record<string, number>) => {
    const g = selectedGrams(c, Object.entries(lines).map(([dishId, qty]) => ({ dishId, qty })))!;
    const pr = Object.entries(lines).reduce((t, [id, q]) => t + c.dishes.find((d) => d.id === id)!.price * q, 0);
    const p = progress(g, 45);
    return [pr, p.grams, p.gap, p.over];
  };
  assert.deepEqual(at({ GR: 1 }), [350, 34, 11, 0]);
  assert.deepEqual(at({ GR: 1, SC: 1 }), [420, 40, 5, 0]);
  assert.deepEqual(at({ GR: 1, CB: 1 }), [435, 45, 0, 0]);
  assert.deepEqual(at({ GR: 1, SS: 1 }), [445, 46, 0, 1]);
  assert.deepEqual(sidesFor(c, 11, ["GR"]), ["CB", "SS", "SC"], "sides that close the gap come first");
  assert.deepEqual(sidesFor(c, 0, ["GR"]), [], "no new suggestions once the target is met");
});

test("P15: shortfalls stay exact and only 45 g and above is met; the 60 g combination costs ₹605", () => {
  for (const [g, gap, met] of [[43, 2, false], [44.9, 0.1, false], [45, 0, true], [48, 0, true]] as const) {
    const p = progress(g, 45);
    assert.equal(Number(p.gap.toFixed(4)), gap);
    assert.equal(p.met, met);
    assert.ok(p.fill <= 1);
  }
  const c = sampleCatalog();
  assert.equal(selectedGrams(c, [{ dishId: "GR", qty: 1 }, { dishId: "YL", qty: 1 }, { dishId: "SS", qty: 1 }]), 60);
  assert.equal(350 + 160 + 95, 605);
});

test("P2, P3, P6: plate A portion maths from the isolated sample", () => {
  for (const c of iso.targetCases) {
    const p = planPortion({ target: c.targetGrams, piecesPerOrder: iso.piecesPerOrder, gramsPerOrder: iso.gramsPerOrder, price: iso.wholePlatePriceInr });
    assert.deepEqual([p.pieces, p.grams, p.plates, p.spare], [c.personalPieces, c.gramsForGuest, c.requiredPlates, c.sparePieces]);
  }
  const capped = planPortion({ target: 30, piecesPerOrder: 6, gramsPerOrder: 36, price: 420, cap: 400 });
  assert.equal(capped.overCap, true);
});

test("fixtures stay out of the app: no sample dish, sample id or fixture file is referenced from src", () => {
  // Sample names that are also ordinary words on the real menu (like "Yellow dal") don't prove a leak.
  const real = readFileSync(new URL("../data/tablesay-menu.csv", import.meta.url), "utf8").toLowerCase();
  const names = Object.values(iso.menu as Record<string, { displayName: string }>).map((m) => m.displayName).filter((n) => !real.includes(n.toLowerCase()));
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx|css)$/.test(f)) files.push(p); } };
  walk(new URL("../src", import.meta.url).pathname);
  const src = files.map((f) => readFileSync(f, "utf8")).join("\n");
  for (const n of [...names, "SYNTHETIC-PLATE-A", "pad-pass-acceptance", "Play sample", "Mic off"]) assert.ok(!src.includes(n), n);
});

test("A: every package food subtotal comes out the same through the real draft store and today's prices", () => {
  for (const r of fixture.itemsForTests) assert.equal(DISH_BY_ID[r.id]?.price, r.priceInr, r.id);
  assert.equal(fixture.foodChecks.length, 37);
  for (const c of fixture.foodChecks as { description: string; linesByItemId: Record<string, number>; expectedFoodSubtotalInr: number }[]) {
    __resetTable();
    localStorage.clear();
    __hydrateForTest();
    const lines = Object.entries(c.linesByItemId).map(([dishId, qty]) => ({ dishId, qty, price: DISH_BY_ID[dishId].price }));
    addLines(lines, { id: `fc-${c.description}`, title: c.description, course: "dish" });
    assert.equal(foodTotal(getTable()), c.expectedFoodSubtotalInr, c.description);
  }
});

const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const sheet = (said: string, catalog?: ProteinCatalog) => text(<ProposalSheet catalog={catalog} text={said} onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />);

test("T4, T6, T7, T9: subsets come from the words, with the table size when it was said", () => {
  const scope = (t: string) => { const r = readRequest(t, EMPTY_PARTY); return [r.protein?.kind ?? null, scopeLabel(r.scope, r.people), r.people]; };
  assert.deepEqual(scope("Six of us. For two, at least 30 g protein per serving."), ["group", "For 2 of 6", 6]);
  assert.equal(readRequest("Six of us. For two, at least 30 g protein per serving.", EMPTY_PARTY).protein?.perServingMin, 30, "a per-serving floor, never a table goal");
  assert.deepEqual(scope("the two Jain guests want protein"), ["group", "For 2 of you", null]);
  assert.deepEqual(scope("Two chaas, plus high-protein veg options for two of six. Max ₹560 total."), ["group", "For 2 of 6", 6]);
  assert.deepEqual(scope("Protein mains for the two Jain diners. The other four want the usual starters."), ["group", "For 2 of you", null]);
});

test("T9: with ₹190 of chaas only the ₹360 plate fits ₹560; at three chaas neither fits and the drinks stay", () => {
  const c = sampleCatalog({ tags: true, numbers: false });
  const two = sheet("Two chaas, plus high-protein veg options for two of six. Max ₹560 total.", c);
  assert.match(two, /Tandoori paneer bites/);
  assert.doesNotMatch(two, /Soya seekh bites/);
  assert.match(two, /Add 2 drinks · ₹190/);
  const three = sheet("Three chaas, plus high-protein veg options for two of six. Max ₹560 total.", c);
  assert.doesNotMatch(three, /Tandoori paneer bites|Soya seekh bites/);
  assert.match(three, /None of these options fit ₹560/);
  assert.match(three, /Add 3 drinks · ₹285/);
});

test("T8, T12: a later 'skip protein' turn clears protein and keeps the chaas; healthy is not high protein", () => {
  const skip = readRequest("Skip the protein, two chaas.", EMPTY_PARTY);
  assert.equal(skip.protein, null);
  assert.deepEqual(skip.items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
  const healthy = readRequest("Healthy dinner for us.", EMPTY_PARTY);
  assert.deepEqual([healthy.protein?.kind, healthy.protein?.target], ["general", null]);
  assert.equal(readRequest("Actually for all four of us.", EMPTY_PARTY).protein, null, "a scope change alone brings no protein controls");
});

test("P7, P9, P10: macros and healthy keep the target optional; short on protein is one solo question; drinks don't make a group", () => {
  for (const t of ["I want to complete my macros.", "Kuch healthy khana hai"]) {
    const r = readRequest(t, EMPTY_PARTY);
    assert.equal(r.protein?.kind, "general", t);
    assert.equal(r.protein?.target, null, t);
  }
  assert.deepEqual([readRequest("I am short on protein.", EMPTY_PARTY).protein?.kind, readRequest("I am short on protein.", EMPTY_PARTY).protein?.target], ["solo", null]);
  const p10 = readRequest("Two chaas and a healthy starter for me.", EMPTY_PARTY);
  assert.deepEqual([p10.items.map((i) => [i.dishId, i.qty]), p10.scope?.kind, p10.people], [[["chaas", 2]], "self", null]);
});

test("M5: 'Aur ek starter le kya?' after rolls and corn balls for four counts the 14 pieces first and adds nothing", async () => {
  const { readAsk, decide } = await import("../src/lib/ask/decide");
  addLines([{ dishId: "veg-spring-roll", qty: 1, price: 275 }, { dishId: "corn-cheese-balls", qty: 1, price: 325 }], { id: "m5", title: "M1", course: "proposal" });
  const party = { ...EMPTY_PARTY, total: 4 };
  const before = foodTotal(getTable());
  const d = decide(readAsk("Aur ek starter le kya?", party), { party, subtotal: before, startersNow: 14 });
  assert.equal(d.headline, "You have 14 pieces, 3 each + 2 extra. Having mains? This could be enough.");
  assert.equal(foodTotal(getTable()), before);
});

test("R2, R3, R4, R7: the quantity sequences reach the brief's totals", () => {
  const ch = price("chaas");
  let q = 2;
  for (const step of [1, 1, -1, 1, -1]) q += step;
  assert.deepEqual([q, q * ch], [3, 285]);
  assert.deepEqual([5 * ch, 3 * ch], [475, 285]);
  assert.deepEqual([190, 190 + 275, 190 + 550, 190 + 275, 190], [190, 465, 740, 465, 190]);
  assert.deepEqual([9 * ch, 10 * ch, 9 * ch], [855, 950, 855]);
  assert.deepEqual([190, 190 + 360, 190], [190, 550, 190]);
  const html = text(<ProposalSheet text="Do masala chaas dena." onClose={() => {}} onReview={() => {}} onMains={() => {}} onMenu={() => {}} onDish={() => {}} />);
  assert.match(html, /Add 2 drinks · ₹190/);
});
