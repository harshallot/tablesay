// Handoff P0 checks: the stale Spanish setting, return-visit invitations on a fake clock, and the
// six-to-four dessert decision. The table is built through the same calls the buttons use; no dish is
// special-cased and nothing here is imported by the app.
import "./setup";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import { __resetLang, getLang, setLang } from "../src/lib/i18n";
import { EMPTY_PARTY, type Party } from "../src/lib/party";
import { __resetTable, __setClock, addLines, declineOffer, foodTotal, getTable, hydrateTable, setParty, undo } from "../src/lib/table";
import { homeHint, returnContext } from "../src/lib/homeHint";
import { comparePortions, countableDesserts, sweetsDecision } from "../src/lib/sweets";
import { flush } from "./setup";

let t = 0;
beforeEach(() => {
  __resetTable();
  __resetLang();
  localStorage.clear();
  t = Date.UTC(2026, 11, 20, 14, 0);
  __setClock(() => t);
});
afterEach(() => __setClock(null));
const minutes = (m: number) => (t += m * 60000);

const SIX: Party = { ...EMPTY_PARTY, total: 6, veg: 2, jain: 2, rest: 4, others: "chicken", budget: 3000, budgetScope: "meal" };

function sixAtTheTable() {
  setParty(SIX);
  assert.ok(addLines([{ dishId: "corn-cheese-balls", qty: 1 }, { dishId: "chicken-tikka", qty: 2 }], { id: "r-starters", course: "starters" }).ok);
  assert.ok(addLines([{ dishId: "jain-pav-bhaji", qty: 2 }, { dishId: "chicken-biryani", qty: 2 }], { id: "r-mains", course: "mains" }).ok);
}

// ---------- P0.1 ----------

test("P0.1: a saved Spanish setting becomes English, the stale key goes, and the draft is untouched", async () => {
  localStorage.setItem("menu-sagar:lang", "es");
  sixAtTheTable();
  await flush();
  const saved = localStorage.getItem(`menu-sagar:table:${getTable().table}`);
  __resetTable();
  hydrateTable();
  assert.equal(getLang(), "en");
  assert.equal(localStorage.getItem("menu-sagar:lang"), null);
  assert.equal(foodTotal(getTable()), 2535);
  assert.equal(localStorage.getItem(`menu-sagar:table:${getTable().table}`), saved);
  // Nothing can switch it back.
  setLang("es" as never);
  assert.equal(getLang(), "en");
});

// ---------- P0.3 return visits ----------

test("P0.3: return invitations follow the draft and the clock, and time never adds or removes food", () => {
  assert.equal(homeHint(returnContext(getTable(), t)), "welcome");
  setParty(SIX);
  addLines([{ dishId: "corn-cheese-balls", qty: 1 }], { id: "s1", course: "starters" });
  const before = JSON.stringify(getTable().lines);
  minutes(3);
  assert.equal(homeHint(returnContext(getTable(), t)), "resume");
  minutes(6); // 9 minutes
  assert.equal(homeHint(returnContext(getTable(), t)), "resume");
  minutes(1); // 10
  assert.equal(homeHint(returnContext(getTable(), t)), "offer-mains");
  minutes(60); // a table with only starters can still want more starters: the invitation stays mains, nothing else moves
  assert.equal(homeHint(returnContext(getTable(), t)), "offer-mains");
  assert.equal(JSON.stringify(getTable().lines), before);
});

test("P0.3: mains in the draft, 15 minutes away, offers dessert; a no is kept; 4 hours asks about the table", () => {
  sixAtTheTable();
  minutes(14);
  assert.equal(homeHint(returnContext(getTable(), t)), "resume");
  minutes(1);
  assert.equal(homeHint(returnContext(getTable(), t)), "offer-dessert");
  declineOffer("dessert");
  minutes(20);
  assert.equal(homeHint(returnContext(getTable(), t)), "review");
  minutes(240);
  assert.equal(homeHint(returnContext(getTable(), t)), "confirm-continuation");
  assert.equal(foodTotal(getTable()), 2535); // never deleted on a timer
});

test("P0.3: a declined dessert survives a reload, a missing clock just resumes", async () => {
  sixAtTheTable();
  declineOffer("dessert");
  await flush();
  __resetTable();
  hydrateTable();
  assert.deepEqual(getTable().declined, ["dessert"]);
  assert.equal(homeHint({ ...returnContext(getTable(), t), elapsedMinutes: undefined }), "resume");
  assert.equal(homeHint({ ...returnContext(getTable(), t), elapsedMinutes: Number.NaN }), "resume");
});

// ---------- P0.3 six to four ----------

test("the catalogue matches the handoff fixture", () => {
  const p = (id: string) => [DISH_BY_ID[id].price, DISH_BY_ID[id].pieces];
  assert.deepEqual(p("gulab-jamun"), [155, 2]);
  assert.deepEqual(p("rasmalai"), [185, 2]);
  assert.deepEqual(countableDesserts(SIX).map((d) => d.id).sort(), ["gulab-jamun", "rasmalai"]);
  // Desserts without a reliable piece count are never treated as countable.
  for (const d of MENU.filter((d) => d.course === "dessert" && d.pieces === null)) assert.ok(!countableDesserts(SIX).includes(d));
});

test("six for dessert: Gulab Jamun fits at ₹465, Rasmalai is ₹90 over, and nothing is added yet", () => {
  sixAtTheTable();
  assert.equal(foodTotal(getTable()), 2535);
  const d = sweetsDecision({ count: 6, party: getTable().party, subtotal: foodTotal(getTable()) });
  assert.equal(d.mode, "one");
  const g = d.fitting[0];
  assert.deepEqual([g.dishId, g.portions, g.pieces, g.add, g.total, g.left], ["gulab-jamun", 3, 6, 465, 3000, 0]);
  assert.deepEqual(d.over.map((o) => [o.dishId, o.add, o.over]), [["rasmalai", 555, 90]]);
  assert.equal(foodTotal(getTable()), 2535);
});

test("four for dessert: both fit; Rasmalai previews ₹2,905 and ₹95 left; Add commits once; Undo restores", () => {
  sixAtTheTable();
  const d = sweetsDecision({ count: 4, party: getTable().party, subtotal: foodTotal(getTable()) });
  assert.equal(d.mode, "many");
  assert.deepEqual(d.fitting.map((o) => [o.dishId, o.portions, o.pieces, o.add, o.left]), [["gulab-jamun", 2, 4, 310, 155], ["rasmalai", 2, 4, 370, 95]]);
  const r = d.fitting.find((o) => o.dishId === "rasmalai")!;
  assert.equal(r.total, 2905);
  const id = `sweets-${r.dishId}-${r.portions}-${getTable().rounds.length}`;
  assert.ok(addLines([{ dishId: r.dishId, qty: r.portions, price: r.price }], { id, course: "dessert" }).ok);
  assert.deepEqual(addLines([{ dishId: r.dishId, qty: r.portions, price: r.price }], { id, course: "dessert" }), { ok: false, problem: "duplicate" });
  assert.equal(foodTotal(getTable()), 2905);
  assert.equal(getTable().lines.find((l) => l.dishId === "rasmalai")!.qty, 2);
  assert.equal(getTable().party.total, 6); // the table is still six
  undo();
  assert.equal(foodTotal(getTable()), 2535);
  assert.equal(3000 - foodTotal(getTable()), 465);
});

test("five for dessert: six pieces with one spare, never half a portion", () => {
  sixAtTheTable();
  const d = sweetsDecision({ count: 5, party: getTable().party, subtotal: foodTotal(getTable()) });
  const g = d.fitting.find((o) => o.dishId === "gulab-jamun")!;
  assert.deepEqual([g.portions, g.pieces, g.spare, g.add], [3, 6, 1, 465]);
});

test("a changed price is refused at Add, a missing dish drops out, no cap means every option fits", () => {
  sixAtTheTable();
  const menu = MENU.map((d) => (d.id === "rasmalai" ? { ...d, available: false } : d));
  assert.deepEqual(sweetsDecision({ count: 4, party: getTable().party, subtotal: 2535, menu }).options.map((o) => o.dishId), ["gulab-jamun"]);
  assert.deepEqual(addLines([{ dishId: "rasmalai", qty: 2, price: 170 }], { id: "x" }), { ok: false, problem: "price", dishId: "rasmalai" });
  const open = sweetsDecision({ count: 4, party: { ...SIX, budget: null, budgetScope: null }, subtotal: 2535 });
  assert.equal(open.cap, null);
  assert.equal(open.fitting.length, 2);
  // A tighter cap leaves nothing that fits, and says so rather than offering an over-budget Add.
  const tight = sweetsDecision({ count: 6, party: { ...SIX, budget: 2600 }, subtotal: 2535 });
  assert.equal(tight.mode, "none");
  assert.throws(() => comparePortions(0, 2, 155, 0, null), RangeError);
});

test("the open-ended dessert question names both desserts, so the guide can scope the same decision", async () => {
  const { buildIndex, EMPTY_GUIDE, normalize } = await import("../src/lib/guide/state");
  const s = normalize("Gulab Jamun ya Rasmalai? Bas ek-ek piece.", EMPTY_GUIDE, buildIndex(MENU));
  assert.equal(s.unsupported, false);
  assert.deepEqual([...s.focus].sort(), ["gulab-jamun", "rasmalai"]);
  sixAtTheTable();
  const d = sweetsDecision({ count: 6, party: getTable().party, subtotal: foodTotal(getTable()), dishIds: s.focus });
  assert.deepEqual(d.options.map((o) => o.dishId), ["gulab-jamun", "rasmalai"]);
  assert.equal(getTable().lines.some((l) => l.dishId === "gulab-jamun" || l.dishId === "rasmalai"), false);
});
