// V3 first milestone: the guide. Scenario prompts come from the fixture file and live only in tests;
// the expectations below are written by hand against today's menu, so nothing in src can match a case.
import "./setup";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import { buildIndex, EMPTY_GUIDE, normalize, type GuideState } from "../src/lib/guide/state";
import { computeTurn, type Turn } from "../src/lib/guide/turn";
import { composable, headlineFor, localCompose, validateProgram } from "../src/lib/guide/compose";
import { guideSchema } from "../src/lib/guide/serverLibrary";
import { arrange, sanitizeGuide } from "../src/lib/guide/arrange";
import { __resetTable, addDish, addLines, foodTotal, getTable, prepNote, undo } from "../src/lib/table";

type Case = { id: string; prompt: string; milestone: string };
const CASES: Case[] = JSON.parse(readFileSync(join(__dirname, "fixtures", "v3-scenarios.json"), "utf8"));
const prompt = (id: string) => CASES.find((c) => c.id === id)!.prompt;
// Spanish is no longer served. The Spanish scenarios are checked below for the language offer; the
// reasoning they exercised is checked with the same requests written in English (hand-written here).
const SPANISH = ["01", "02", "03", "04", "28"];
const EN: Record<string, string> = {
  "01": "There are three of us. What's good to eat in Bombay?",
  "02": "There are three of us. Three Vada Pav, please.",
  "03": "What's the difference between Dahi Batata Puri and Sev Puri?",
  "04": "Two kinds of chaat for three. Up to ₹300 in total.",
  "28": "One person is allergic to peanuts. Can we order Vada Pav?",
};
const ask = (id: string) => EN[id] ?? prompt(id);
const idx = buildIndex(MENU);
const say = (lines: string[], from: GuideState = EMPTY_GUIDE) => lines.reduce((s, l) => normalize(l, { ...s, seq: s.seq + 1 }, idx), from);

beforeEach(() => {
  __resetTable();
  localStorage.clear();
});

test("fixture holds the first-milestone cases", () => {
  const first = CASES.filter((c) => c.milestone === "first").map((c) => c.id);
  for (const id of ["01", "02", "03", "04", "05", "07", "26", "28", "47"]) assert.ok(first.includes(id), id);
});

test("01: a first bite leads with a mild chaat, offers a comparison, adds nothing", () => {
  const s = say([ask("01")]);
  assert.equal(s.lang, "en");
  assert.equal(s.people, 3);
  const t = computeTurn(s);
  assert.equal(t.goal, "discover");
  assert.equal(t.lead, "dahi-puri");
  assert.equal(t.partner, "sev-puri");
  assert.equal(t.action.kind, "compare");
  const program = localCompose(t, "en")!;
  assert.ok(validateProgram(program, t, guideSchema).ok);
  assert.equal(getTable().lines.length, 0);
});

test("02: a direct order is one line, three Vada Pav at ₹255, no tour", () => {
  const s = say([ask("02")]);
  const t = computeTurn(s);
  assert.equal(t.goal, "direct");
  assert.deepEqual(t.direct.map((l) => [l.dishId, l.qty, l.price]), [["vada-pav", 3, 85]]);
  assert.equal(t.action.kind, "add");
  if (t.action.kind === "add") assert.equal(t.action.total, 255);
  assert.equal(composable(t), false);
});

test("03: a comparison shows only the two named dishes and no total", () => {
  const s = say([ask("01"), ask("03")]);
  const t = computeTurn(s);
  assert.equal(t.goal, "compare");
  assert.deepEqual([...(t.compare ?? [])].sort(), ["dahi-puri", "sev-puri"]);
  assert.notEqual(t.action.kind, "add");
  assert.ok(!t.allowed.some((id) => /pani/.test(id)));
  assert.ok(validateProgram(localCompose(t, "en")!, t, guideSchema).ok);
});

test("04: two chaats for three under ₹300 is Dahi and Sev, ₹280, 12 bites, two each", () => {
  const s = say([ask("01"), ask("04")]);
  const t = computeTurn(s);
  assert.equal(t.goal, "tasting");
  assert.deepEqual([...t.tasting!.dishIds].sort(), ["dahi-puri", "sev-puri"]);
  assert.equal(t.tasting!.total, 280);
  assert.equal(t.tasting!.bites, 12);
  assert.equal(t.tasting!.each, 2);
  assert.equal(t.tasting!.left, 20);
  assert.equal(t.action.kind, "add");
  if (t.action.kind === "add") assert.equal(t.action.total, 280);
});

test("05: asking for mild keeps the budget and three diners and drops Sev Puri for heat", () => {
  const s4 = say([ask("01"), ask("04")]);
  const s = say(["Make both of them mild."], s4);
  assert.equal(s.budget, 300);
  assert.equal(s.people, 3);
  const t = computeTurn(s);
  assert.deepEqual(t.tasting!.dishIds, ["dahi-puri"]);
  assert.deepEqual(t.tasting!.dropped, [{ dishId: "sev-puri", reason: "heat" }]);
  assert.equal(headlineFor(t, "en"), "Only one is mild");
  assert.ok(t.action.kind === "add" && t.action.only && t.action.total === 155);
});

test("05: when the pair is already in the draft the guide flags it and edits nothing", () => {
  const s4 = say([ask("01"), ask("04")]);
  const a = computeTurn(s4).action;
  assert.ok(a.kind === "add");
  assert.ok(addLines(a.adds, { id: a.id }).ok);
  const before = JSON.stringify(getTable().lines);
  const t = computeTurn(say(["Make both of them mild."], s4), getTable().lines);
  assert.ok(t.inDraft.includes("dahi-puri") && t.inDraft.includes("sev-puri"));
  assert.equal(JSON.stringify(getTable().lines), before);
});

test("07: Bombay duck resolves to Bombil Fry and the action only views it", () => {
  const t = computeTurn(say([prompt("07")]));
  assert.equal(t.goal, "identify");
  assert.equal(t.lead, "bombil-fry");
  assert.deepEqual(t.action, { kind: "view", dishId: "bombil-fry" });
  assert.ok(validateProgram(localCompose(t, "en")!, t, guideSchema).ok);
});

test("26: a Jain paneer beside a regular one is the listed Jain dish, its own line, ₹840 in all", () => {
  addDish("paneer-tikka", 1);
  const t = computeTurn(say([prompt("26")]), getTable().lines);
  assert.deepEqual(t.direct.map((l) => [l.dishId, l.qty, l.prep]), [["jain-paneer-tikka", 1, null]]);
  assert.ok(t.action.kind === "add");
  assert.ok(addLines(t.action.adds, { id: t.action.id }).ok);
  assert.deepEqual(getTable().lines.map((l) => l.dishId).sort(), ["jain-paneer-tikka", "paneer-tikka"]);
  assert.equal(foodTotal(getTable()), 840);
  assert.equal(prepNote("jain-paneer-tikka", "jain"), null); // a listed Jain dish needs no preparation note
  const saved = JSON.parse(localStorage.getItem(`tablesay:table:${getTable().table}`) ?? "null");
  if (saved) assert.equal(saved.lines.length, 2);
});

test("28: a peanut allergy holds Vada Pav, sends to staff and never calls anything safe", () => {
  const s = say([ask("28")]);
  assert.ok(s.allergens.includes("peanut"));
  const t = computeTurn(s);
  assert.equal(t.goal, "allergy");
  assert.deepEqual(t.held, [{ dishId: "vada-pav", allergens: ["peanut"] }]);
  assert.deepEqual(t.action, { kind: "staff" });
  assert.equal(addLines([{ dishId: "vada-pav", qty: 1 }], { held: ["vada-pav"] }).ok, false);
  assert.equal(getTable().lines.length, 0);
});

test("47: a ₹1 meal, an unknown dish and an Add button are all rejected", () => {
  const t = computeTurn(say([ask("01")]));
  const bad = [
    `root = Guide("Comida por ₹1", a, [])\na = DishFocus("dahi-puri", "discover")`,
    `root = Guide("Prueba esto", a, [])\na = DishFocus("pani-puri", "discover")`,
    `root = Guide("Prueba esto", a, [b])\na = DishFocus("dahi-puri", "discover")\nb = Button("Add", "dahi-puri")`,
    `root = Guide("Prueba esto", a`,
    ``,
  ];
  for (const src of bad) assert.equal(validateProgram(src, t, guideSchema).ok, false, src);
});

test("47: arrange falls back to the local view, logs only a category and changes nothing", async () => {
  const s = say([ask("01")]);
  const logs: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => void logs.push(String(m));
  try {
    const r = await arrange(s, async () => ({ text: `root = Guide("₹1 meal", a, [])\na = DishFocus("nope", "discover")`, provider: "test" }));
    assert.equal(r.source, "fallback");
    assert.ok(validateProgram(r.program!, computeTurn(s), guideSchema).ok);
    assert.equal(r.seq, s.seq);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(logs.length, 1);
  assert.match(logs[0], /^guide fallback: [a-z]+$/);
  assert.equal(getTable().lines.length, 0);
});

test("a valid generated program is used as is", async () => {
  const s = say([ask("01")]);
  const t = computeTurn(s);
  const program = localCompose(t, "en")!;
  const r = await arrange(s, async () => ({ text: "```\n" + program + "\n```", provider: "test" }));
  assert.equal(r.source, "generated");
  assert.equal(r.program, program);
});

test("no provider key means the built-in view", async () => {
  const r = await arrange(say([ask("01")]), async () => null);
  assert.equal(r.source, "local");
  assert.ok(r.program);
});

test("a provider error falls back", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const r = await arrange(say([ask("01")]), async () => { throw new Error("boom"); });
    assert.equal(r.source, "fallback");
  } finally {
    console.warn = warn;
  }
});

test("a provider that never answers is cut off and falls back", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const r = await arrange(say([ask("01")]), (_s, _u, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))));
    assert.equal(r.source, "fallback");
  } finally {
    console.warn = warn;
  }
});

test("a paraphrase of the tasting reaches the same plates", () => {
  const t = computeTurn(say(["We are three. Two kinds of chaat to share, ₹300 max for everything."]));
  assert.equal(t.goal, "tasting");
  assert.deepEqual([...t.tasting!.dishIds].sort(), ["dahi-puri", "sev-puri"]);
});

test("a new combination: four people, a bigger budget, still within the cap", () => {
  const t = computeTurn(say(["We are four. Two kinds of chaat, up to ₹600 in total."]));
  assert.equal(t.goal, "tasting");
  assert.ok(t.tasting!.total <= 600);
  assert.equal(t.tasting!.dishIds.length, 2);
});

test("a changed menu is followed: an unavailable dish is dropped, a new price stops the add", () => {
  const menu = MENU.map((d) => (d.id === "sev-puri" ? { ...d, available: false } : d));
  const t = computeTurn(say([ask("01"), ask("04")]), [], menu);
  assert.ok(!t.tasting!.dishIds.includes("sev-puri"));
  const r = addLines([{ dishId: "dahi-puri", qty: 1, price: DISH_BY_ID["dahi-puri"].price - 10 }]);
  assert.deepEqual(r, { ok: false, problem: "price", dishId: "dahi-puri" });
  assert.equal(getTable().lines.length, 0);
});

test("a second tap on the same proposal adds nothing, and undo takes the whole proposal back", () => {
  const a = computeTurn(say([ask("01"), ask("04")])).action;
  assert.ok(a.kind === "add");
  assert.ok(addLines(a.adds, { id: a.id }).ok);
  assert.deepEqual(addLines(a.adds, { id: a.id }), { ok: false, problem: "duplicate" });
  assert.equal(foodTotal(getTable()), 280);
  undo();
  assert.equal(getTable().lines.length, 0);
});

test("an add with one bad line adds nothing", () => {
  const r = addLines([{ dishId: "dahi-puri", qty: 1 }, { dishId: "not-a-dish", qty: 1 }]);
  assert.equal(r.ok, false);
  assert.equal(getTable().lines.length, 0);
});

test("a question about a dish is not an order", () => {
  const t = computeTurn(say(["What is a sev puri?"]));
  assert.equal(t.goal, "identify");
  assert.notEqual(t.action.kind, "add");
});

test("the server only trusts the fields it understands", () => {
  assert.equal(sanitizeGuide(null), null);
  const s = sanitizeGuide({ ...EMPTY_GUIDE, goal: "direct", people: 9999, focus: ["dahi-puri", "fake"], lang: "fr", extra: "x" });
  assert.equal(s, null);
  const ok = sanitizeGuide({ ...EMPTY_GUIDE, goal: "discover", people: 9999, focus: ["dahi-puri", "fake"] })!;
  assert.ok(ok.people === null || ok.people <= 40);
  assert.deepEqual(ok.focus, ["dahi-puri"]);
});

test("every generated program stays inside the turn's dishes, whatever the goal", () => {
  const asks = [[ask("01")], [ask("01"), ask("03")], [ask("01"), ask("04")], [prompt("07")]];
  for (const a of asks) {
    const t: Turn = computeTurn(say(a));
    const p = localCompose(t, "en")!;
    const c = validateProgram(p, t, guideSchema);
    assert.ok(c.ok, `${a.join(" / ")}: ${!c.ok && c.category}`);
  }
});

test("a dish name with digits is a valid headline, a price or count is not", () => {
  const t = computeTurn(say(["What is Chicken 65?"]));
  if (t.lead !== "chicken-65") return; // only where today's menu has it
  assert.ok(validateProgram(localCompose(t, "en")!, t, guideSchema).ok);
  assert.equal(validateProgram(`root = Guide("Chicken 65 for 2", a, [])\na = DishFocus("chicken-65", "identify")`, t, guideSchema).ok, false);
});

test("P0.1: a request in Spanish reads nothing, keeps what the table said, and adds nothing", () => {
  const before = say([ask("01")]);
  for (const id of SPANISH) {
    const s = say([prompt(id)], before);
    assert.equal(s.unsupported, true, id);
    assert.equal(s.lang, "en");
    assert.equal(s.people, before.people, id);
    assert.deepEqual(s.direct, [], id);
    assert.deepEqual(s.allergens, before.allergens, id);
  }
  assert.equal(getTable().lines.length, 0);
});

test("P0.1: English only: other languages and scripts are not read, dish names still are", () => {
  assert.equal(say(["Gulab Jamun or Rasmalai? Just one piece each."]).unsupported, false);
  assert.equal(say(["Six of us, two are Jain. What should we share?"]).unsupported, false);
  assert.equal(say(["Kothimbir vadi and sabudana vada"]).unsupported, false);
  assert.equal(say(["Hum chhe log hain, do Jain hain. Kya share karein?"]).unsupported, true);
  assert.equal(say(["हम छह लोग हैं"]).unsupported, true);
  // The next English request clears the offer.
  const s = say(["Somos tres. ¿Qué se come en Bombay?", "Three of us, what's good?"]);
  assert.equal(s.unsupported, false);
  assert.equal(s.people, 3);
});

test("P0.1: the server never answers in Spanish", () => {
  const ok = sanitizeGuide({ ...EMPTY_GUIDE, goal: "discover", lang: "es" })!;
  assert.equal(ok.lang, "en");
});
