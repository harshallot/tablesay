// WaiterVoice leftovers: the feed pads by the docked stack's live height, and the waiter line is
// host-written from everything the turn actually committed, so it mentions every change.
import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { __setPost, __setPostB, addFromMenu, homeAction, removeLine, send, sendTurn, setComposeMode, step, tap, undo, welcome, withHostLine } from "../src/lib/meal/dispatch";
import { buildView, mergeDidPhrases, waiterDidPhrases, waiterDidSentence } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { lintText, validateProgram } from "../src/lib/meal/openui/validate";
import { dockHeightPx, dockHeightStyle, observeDockHeight } from "../src/app/v4/_shell/dockHeight";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import { DISH_BY_ID } from "../src/data/menu";
import type { Meal, OpBody } from "../src/lib/meal/types";
import type { TurnResponse } from "../src/lib/meal/turn/serve";

const g = { kind: "guest" } as const;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_waiter");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
const part = (id: string, count: number, rules: string[]): OpBody => ({ kind: "audience", audience: { id, count, relation: { kind: "partition", of: "aud_table" }, rules: rules as never, source: g } });
const task = (id: string, aud: string, course = "starter"): OpBody => ({ kind: "openTask", task: { id, audienceIds: [aud], purpose: "suggest", course, prefs: {}, status: "open", shown: [], rejected: [], page: 0 } });
const stage = (dishId: string, qty = 1, audienceIds: string[] = ["aud_table"]): OpBody =>
  ({ kind: "stage", roundId: "round_1", lines: [{ lineId: `ln_${dishId}`, dishId, qty, audienceIds, prep: null, note: null }], source: g });

function start(m: Meal = freshMeal("7", "meal_waiter")) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(m));
  setComposeMode("a+composer");
  welcome();
}
const active = () => activeTurn(getMeal())!;
const lineOf = () => JSON.parse(active().program!.match(/root = Turn\(("(?:[^"\\]|\\.)*")/)![1]) as string;
const noteOf = () => {
  const f = active().facts?.n_waiter;
  return f?.kind === "note" ? f.text : null;
};
/** What the guests read: the waiter note when there is one, otherwise the Turn line. */
const speech = () => noteOf() ?? lineOf();

// ---------- dock height ----------

test("dock: height is whole pixels, never negative or NaN, and becomes the CSS variable", () => {
  assert.equal(dockHeightPx(123.2), 124);
  assert.equal(dockHeightPx(0), 0);
  assert.equal(dockHeightPx(-5), 0);
  assert.equal(dockHeightPx(Number.NaN), 0);
  assert.equal(dockHeightPx(undefined), 0);
  assert.deepEqual(dockHeightStyle(180.1), { "--v4-dock-height": "181px" });
});

test("dock: ResizeObserver reports the live height, deduped, and disconnects", () => {
  let height = 100;
  const el = { getBoundingClientRect: () => ({ height }) };
  const seen: number[] = [];
  let fire: (() => void) | null = null;
  let disconnected = false;
  class FakeRO {
    constructor(cb: () => void) { fire = cb; }
    observe() {}
    disconnect() { disconnected = true; }
  }
  const stop = observeDockHeight(el, (px) => seen.push(px), { ResizeObserver: FakeRO as never });
  assert.deepEqual(seen, [100]);
  height = 100.4;
  fire!();
  assert.deepEqual(seen, [100, 101]);
  fire!();
  assert.deepEqual(seen, [100, 101], "same whole pixels, no repeat");
  height = 220;
  fire!();
  assert.deepEqual(seen, [100, 101, 220]);
  stop();
  assert.equal(disconnected, true);
});

test("dock: without ResizeObserver it measures once and follows window resizes; no element is safe", () => {
  let height = 64;
  const el = { getBoundingClientRect: () => ({ height }) };
  const seen: number[] = [];
  let listener: (() => void) | null = null;
  const win = {
    addEventListener: (_t: "resize", l: () => void) => { listener = l; },
    removeEventListener: () => { listener = null; },
  };
  const stop = observeDockHeight(el, (px) => seen.push(px), { ResizeObserver: undefined, window: win });
  assert.deepEqual(seen, [64]);
  height = 96;
  listener!();
  assert.deepEqual(seen, [64, 96]);
  stop();
  assert.equal(listener, null);
  assert.doesNotThrow(() => observeDockHeight(null, () => {})());
});

// ---------- phrases from ops ----------

test("phrases: every committed op kind says what it did; questions and bookkeeping say nothing", () => {
  const m = build(
    { kind: "party", total: 6, source: g },
    part("aud_jain", 2, ["veg", "jain"]), part("aud_vegan", 2, ["veg", "vegan"]), part("aud_rest", 2, ["nonveg_ok"]),
    stage("paneer-tikka", 2, ["aud_rest"]), stage("chaas", 1, ["aud_rest"]),
    task("task_vegan", "aud_vegan"),
  );
  const chaas = m.lines.find((l) => l.dishId === "chaas")!;
  const tikka = m.lines.find((l) => l.dishId === "paneer-tikka")!;
  assert.deepEqual(waiterDidPhrases(m, stage("malai-paneer-tikka")), ["added the Malai Paneer Tikka"]);
  assert.deepEqual(waiterDidPhrases(m, stage("malai-paneer-tikka", 3, ["aud_jain"])), ["added 3 × Malai Paneer Tikka for the Jain pair"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "setQty", lineId: tikka.lineId, qty: 3 }), ["made it 3 × Paneer Tikka"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "step", lineId: chaas.lineId, delta: 1 }), ["added one more Masala Chaas"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "step", lineId: tikka.lineId, delta: -1 }), ["took one Paneer Tikka away"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "step", lineId: chaas.lineId, delta: -1 }), ["took the last Masala Chaas away"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "remove", lineId: chaas.lineId }), ["removed the Masala Chaas"]);
  assert.deepEqual(
    waiterDidPhrases(m, { kind: "replace", lineId: chaas.lineId, with: { lineId: "ln_new", dishId: "paneer-tikka", qty: 1, audienceIds: ["aud_table"] }, source: g }),
    ["swapped the Masala Chaas for the Paneer Tikka"],
  );
  assert.deepEqual(waiterDidPhrases(m, { kind: "party", total: 6, kids: 2, source: g }), ["noted a table of 6 with 2 kids"]);
  assert.deepEqual(waiterDidPhrases(m, part("aud_jain", 3, ["veg", "jain"])), ["noted 3 Jain guests"]);
  assert.deepEqual(waiterDidPhrases(m, part("aud_vegan", 1, ["veg", "vegan"])), ["noted 1 vegan guest"]);
  assert.deepEqual(waiterDidPhrases(m, part("aud_veg", 4, ["veg"])), ["noted 4 veg guests"]);
  assert.deepEqual(
    waiterDidPhrases(m, { kind: "constraint", constraint: { id: "c_b", subject: "meal", type: "budget", value: 150000, strength: "restriction", confirmed: true, source: g } }),
    ["kept it under ₹1,500"],
  );
  assert.deepEqual(
    waiterDidPhrases(m, { kind: "constraint", constraint: { id: "c_a", subject: "meal", type: "allergy", value: "peanut", strength: "restriction", confirmed: true, source: g } }),
    ["noted the peanut allergy"],
  );
  assert.deepEqual(
    waiterDidPhrases(m, { kind: "constraint", constraint: { id: "c_h", subject: { audienceId: "aud_vegan" }, type: "heat", value: "medium", strength: "restriction", confirmed: true, source: g } }),
    ["set the heat to medium for the two vegans"],
  );
  assert.deepEqual(waiterDidPhrases(m, task("task_new", "aud_vegan")), ["looked for starters for the two vegans"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "browse", taskId: "task_vegan", reject: [] }), ["looked for different starters for the two vegans"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "decline", taskId: "task_vegan" }), ["left the starters for the two vegans for now"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "defer", taskId: "task_vegan" }), ["left the starters for the two vegans for later"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "saveRound", roundId: "round_1" }), ["saved your round"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "showServer", roundId: "round_1" }), ["shown your round to your server"]);
  assert.deepEqual(waiterDidPhrases(m, { kind: "undo" }), ["put that back"]);
  // A question, its answer bookkeeping, and display writes claim no action.
  assert.deepEqual(waiterDidPhrases(m, { kind: "askPending", question: { id: "q1", kind: "party_size", payload: { id: "q1", kind: "party_size", adults: 4, kids: 0 }, askedTurnId: "t", createdAt: 1 } }), []);
  assert.deepEqual(waiterDidPhrases(m, { kind: "resolvePending", id: "q1" }), []);
  assert.deepEqual(waiterDidPhrases(m, { kind: "editQuestion", question: { id: "q1", kind: "party_size", adults: 5, kids: 0 } }), []);
  assert.deepEqual(waiterDidPhrases(m, { kind: "showTask", taskId: "task_vegan", page: 0, ids: [] }), []);
  // taskOps ride along, in order.
  assert.deepEqual(
    waiterDidPhrases(m, { kind: "party", total: 4, source: g, taskOps: [{ kind: "openTask", task: { id: "t2", audienceIds: ["aud_table"], purpose: "suggest", course: null, prefs: {}, status: "open", shown: [], rejected: [], page: 0 } }] }),
    ["noted a table of 4", "looked for ideas for the table"],
  );
});

test("phrases: merging dedupes, supersedes state, sums repeats and caps", () => {
  assert.deepEqual(mergeDidPhrases(["added the Chaas"], ["added the Chaas"]), ["added 2 × Chaas"]);
  assert.deepEqual(mergeDidPhrases(["noted a table of 6"], ["noted a table of 8"]), ["noted a table of 8"]);
  assert.deepEqual(mergeDidPhrases(["noted 2 Jain guests"], ["noted 3 Jain guests"]), ["noted 3 Jain guests"]);
  assert.deepEqual(mergeDidPhrases(["kept it under ₹1,000"], ["kept it under ₹1,500"]), ["kept it under ₹1,500"]);
  assert.deepEqual(mergeDidPhrases(["added one more Masala Chaas"], ["added one more Masala Chaas"]), ["added 2 more Masala Chaas"]);
  assert.deepEqual(mergeDidPhrases(["made it 2 × Chaas"], ["made it 3 × Chaas"]), ["made it 3 × Chaas"]);
  assert.deepEqual(mergeDidPhrases(["noted 2 kids"], ["noted a table of 6 with 2 kids"]), ["noted a table of 6 with 2 kids"]);
  assert.equal(mergeDidPhrases([], Array.from({ length: 20 }, (_, i) => `looked for ideas ${i}`)).length, 16);
  assert.equal(
    waiterDidSentence(["added the Paneer Tikka", "noted a table of 6", "kept it under ₹1,500"]),
    "I've added the Paneer Tikka, noted a table of 6, and kept it under ₹1,500.",
  );
});

// ---------- line composition ----------

test("line: a multi-change turn mentions everything, lints, and validates", () => {
  const m = build({ kind: "party", total: 6, source: g }, stage("paneer-tikka"));
  const v = buildView({
    meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`,
    didPhrases: ["added the Paneer Tikka", "noted a table of 6", "kept it under ₹1,500"],
  });
  assert.match(v.brief.line, /Paneer Tikka/);
  assert.match(v.brief.line, /table of six/);
  assert.match(v.brief.line, /under your budget/);
  assert.equal(lintText(v.brief.line), true, v.brief.line);
  assert.equal(validateProgram(compose(v.brief), v.brief).ok, true);
  // The exact amount reaches the guests through the note, which is the visible speech.
  const note = v.facts.n_waiter;
  assert.ok(note?.kind === "note" && note.text.includes("kept it under ₹1,500"), JSON.stringify(note));
});

test("line: allergy and server facts are exact in the note and softened only in the program line", () => {
  const m = build(stage("chaas"));
  const v = buildView({
    meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`,
    didPhrases: ["noted the peanut allergy", "saved your round", "shown your round to your server"],
  });
  assert.equal(lintText(v.brief.line), true, v.brief.line);
  assert.doesNotMatch(v.brief.line, /allerg|server|confirm/i);
  const note = v.facts.n_waiter;
  assert.ok(note?.kind === "note");
  assert.match(note.text, /noted the peanut allergy/);
  assert.match(note.text, /shown your round to your server/);
  assert.doesNotMatch(note.text, /confirmed/i, "shown is never claimed as confirmed");
  assert.equal(validateProgram(compose(v.brief), v.brief).ok, true);
});

test("line: a long turn drops nothing from the screen and still validates; digit dish names spell out", () => {
  const m = build(stage("chaas"));
  const phrases = [
    "added the Chicken 65", "added the Jain Malai Paneer Tikka for the Jain pair",
    "noted a table of 8 with 2 kids", "noted 3 Jain guests", "noted 2 vegan guests",
    "kept it under ₹2,400", "set the heat to medium for the table", "looked for starters for the two vegans",
  ];
  const v = buildView({ meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`, didPhrases: phrases });
  assert.equal(lintText(v.brief.line), true, v.brief.line);
  assert.equal(validateProgram(compose(v.brief), v.brief).ok, true);
  const note = v.facts.n_waiter;
  assert.ok(note?.kind === "note");
  for (const p of phrases) assert.ok(note.text.includes(p), `note is missing: ${p}`);
  // A catalogue name the lint rejects still shows exactly, via the note.
  const whisky = buildView({ meal: m, turnId: "turn_2", newLineId: (k) => `ln_${k}`, didPhrases: ["added the Blenders Pride Whisky"] });
  assert.equal(lintText(whisky.brief.line), true, whisky.brief.line);
  assert.equal(validateProgram(compose(whisky.brief), whisky.brief).ok, true);
  const wnote = whisky.facts.n_waiter;
  assert.ok(wnote?.kind === "note" && wnote.text.includes("Blenders Pride Whisky"));
  const sixtyFive = buildView({ meal: m, turnId: "turn_3", newLineId: (k) => `ln_${k}`, didPhrases: ["added the Chicken 65"] });
  assert.match(sixtyFive.brief.line, /Chicken sixty-five/);
});

test("line: error and question turns keep priority, still mention what happened, invent nothing", () => {
  const m = build(stage("chaas"));
  const err = buildView({
    meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`,
    response: { status: "error", changes: [], intents: [], questions: [] },
    didPhrases: ["added the Chaas"],
  });
  assert.match(err.brief.line, /^Sorry, that didn't go through\. I've added the Chaas\./);
  const questionOnly = buildView({
    meal: m, turnId: "turn_2", newLineId: (k) => `ln_${k}`,
    response: { status: "ok", changes: [], intents: [], questions: [{ id: "q1", kind: "which_dish", phrase: "paneer", options: ["paneer-tikka"], qty: 1, audienceIds: [] }] },
  });
  assert.equal(questionOnly.brief.line, "One thing to check before I add it.");
  assert.doesNotMatch(questionOnly.brief.line, /I've/);
  const withQuestion = buildView({
    meal: m, turnId: "turn_3", newLineId: (k) => `ln_${k}`,
    response: { status: "ok", changes: [], intents: [], questions: [{ id: "q1", kind: "which_dish", phrase: "paneer", options: ["paneer-tikka"], qty: 1, audienceIds: [] }] },
    didPhrases: ["noted a table of 4"],
  });
  assert.match(withQuestion.brief.line, /table of four/);
  assert.match(withQuestion.brief.line, /One thing to check\./);
});

// ---------- dispatch integration ----------

test("tap: adding a card names the dish, and later taps accumulate on the same turn", () => {
  start(build(
    { kind: "party", total: 6, source: g },
    part("aud_jain", 2, ["veg", "jain"]), part("aud_vegan", 2, ["veg", "vegan"]), part("aud_rest", 2, ["nonveg_ok"]),
    task("task_jain", "aud_jain"), task("task_vegan", "aud_vegan"),
  ));
  const choose = Object.keys(active().actionMap).find((k) => k.startsWith("c_task_vegan_"))!;
  const bound = active().actionMap[choose];
  const dishId = bound.kind === "op" && bound.op.kind === "stage" ? bound.op.lines[0].dishId : "";
  assert.ok(tap(choose).ok);
  assert.ok(speech().includes(DISH_BY_ID[dishId].name), speech());
  assert.match(speech(), /I've added the /);
  const line = getMeal().lines.find((l) => l.dishId === dishId)!;
  assert.ok(step(line.lineId, 1).ok);
  assert.ok(speech().includes(`added one more ${DISH_BY_ID[dishId].name}`), speech());
  assert.ok(speech().includes(`added the ${DISH_BY_ID[dishId].name}`), "the first add is still mentioned");
});

test("menu and favourite: adds and stepper changes are named", () => {
  start();
  assert.ok(addFromMenu("paneer-tikka").ok);
  assert.match(speech(), /added the Paneer Tikka/);
  assert.ok(homeAction("home_vada-pav_inc").ok);
  assert.match(speech(), /added the Vada Pav/);
  assert.match(speech(), /Paneer Tikka/, "earlier add still mentioned");
  assert.ok(homeAction("home_vada-pav_inc").ok);
  assert.match(speech(), /made it 2 × Vada Pav|made it two × Vada Pav/);
  assert.ok(homeAction("home_vada-pav_dec").ok);
  assert.match(speech(), /made it (1|one) × Vada Pav/);
  assert.ok(homeAction("home_vada-pav_dec").ok);
  assert.match(speech(), /removed the Vada Pav/);
});

test("qty, remove, undo and send: each says what it did, send never claims confirmed", () => {
  start();
  assert.ok(addFromMenu("chaas").ok);
  const line = getMeal().lines[0];
  assert.ok(step(line.lineId, 1).ok);
  assert.match(speech(), /added one more Masala Chaas/);
  assert.ok(undo().ok);
  assert.match(speech(), /put that back/);
  assert.ok(removeLine(getMeal().lines[0].lineId).ok);
  assert.match(speech(), /removed the Masala Chaas/);
  assert.ok(addFromMenu("paneer-tikka").ok);
  const roundId = getMeal().lines.find((l) => l.dishId === "paneer-tikka")!.roundId;
  assert.ok(send(roundId).ok);
  assert.match(speech(), /saved your round/);
  assert.match(speech(), /shown your round to your server/);
  assert.doesNotMatch(speech(), /confirmed/i);
  assert.equal(lintText(lineOf()), true, lineOf());
});

test("spice and budget confirms: the confirmed choice is mentioned with its fact", () => {
  start(build(
    { kind: "party", total: 4, source: g },
    { kind: "askPending", question: { id: "spice1", kind: "spice_level", payload: { id: "spice1", kind: "spice_level", level: "medium" }, askedTurnId: "t0", createdAt: 1 } },
  ));
  assert.ok(tap("q_spice1_confirm").ok, Object.keys(active().actionMap).join(","));
  assert.match(speech(), /set the heat to medium for the table/);

  start(build(
    { kind: "party", total: 4, source: g },
    { kind: "askPending", question: { id: "budget1", kind: "budget_picker", payload: { id: "budget1", kind: "budget_picker", mode: "table", tier: 1 }, askedTurnId: "t0", createdAt: 1 } },
  ));
  assert.ok(tap("q_budget1_confirm").ok, Object.keys(active().actionMap).join(","));
  assert.match(speech(), /kept it under ₹[\d,]+/);
  assert.match(lineOf(), /under your budget/);
  assert.equal(lintText(lineOf()), true, lineOf());
});

const reply = (changes: TurnResponse["changes"], extra: Partial<TurnResponse> = {}): TurnResponse => ({
  seq: 1, eventId: "evt_test", status: "ok", transcript: "test", ack: "Got it.", changes,
  idMap: {}, intents: [], questions: [], provenance: { a: { model: "test", ms: 1 } }, ...extra,
});
const change = (id: string, op: OpBody) => ({ id, op, refs: [], dependsOn: [], evidence: "test" });

test("language: one turn ordering, sizing the table and budgeting mentions all three", async () => {
  start();
  __setPost(async () => reply([
    change("c1", { kind: "party", total: 6, source: g }),
    change("c2", stage("paneer-tikka")),
    change("c3", { kind: "constraint", constraint: { id: "con_budget_table", subject: "meal", type: "budget", value: 150000, strength: "restriction", confirmed: true, source: g } }),
  ]));
  try {
    const { applied } = await sendTurn({ text: "six of us, paneer tikka, under fifteen hundred" });
    assert.equal(applied, 3);
  } finally {
    __setPost(null);
  }
  assert.match(speech(), /added the Paneer Tikka/);
  assert.match(speech(), /noted a table of 6/);
  assert.match(speech(), /kept it under ₹1,500/);
  assert.match(lineOf(), /Paneer Tikka/);
  assert.match(lineOf(), /table of six/);
  assert.equal(lintText(lineOf()), true, lineOf());
});

test("language: a question-only turn invents no action", async () => {
  start();
  __setPost(async () => reply([], {
    ack: undefined,
    questions: [{ id: "q1", kind: "which_dish", phrase: "paneer", options: ["paneer-tikka", "malai-paneer-tikka"], qty: 1, audienceIds: [] }],
  }));
  try {
    await sendTurn({ text: "paneer" });
  } finally {
    __setPost(null);
  }
  assert.doesNotMatch(speech(), /I've (added|noted|kept|looked)/);
  assert.match(lineOf(), /One thing to check/);
});

test("model: a stage B program cannot word the line; the host line is spliced over it", async () => {
  assert.equal(withHostLine('root = Turn("Invented!", [])', "Host line."), 'root = Turn("Host line.", [])');
  assert.equal(withHostLine("t_x = DietMix(\"x\", [], [])", "Host line."), null);
  start(build({ kind: "party", total: 4, source: g }, part("aud_vegan", 2, ["veg", "vegan"])));
  setComposeMode("a+b");
  __setPost(async () => reply([
    change("c1", stage("kothimbir-vadi", 1, ["aud_vegan"])),
    change("c2", task("task_vegan", "aud_vegan")),
  ], { ack: undefined }));
  __setPostB(async (brief) => {
    const t = brief.tasks[0];
    const cards = t.offer.slice(0, 3);
    const program = [
      `root = Turn("Free desserts for everyone tonight", [${t.section}])`,
      ...cards.map((c) => `${c.card} = DishCard(${JSON.stringify(t.taskId)}, ${JSON.stringify(c.dishId)}, "compact", @Do(${JSON.stringify(c.choose)}))`),
      `${t.section} = DietMix(${JSON.stringify(t.taskId)}, [${cards.map((c) => c.card).join(", ")}], [${t.options.map((o) => JSON.stringify(o)).join(", ")}])`,
    ].join("\n");
    return { program, ms: 1 };
  });
  try {
    await sendTurn({ text: "chaas, and starters for the vegans" });
  } finally {
    __setPost(null);
    __setPostB(null);
    setComposeMode("a+composer");
  }
  assert.equal(active().generated, "model", active().program ?? "");
  assert.doesNotMatch(active().program!, /Free desserts/);
  assert.match(lineOf(), /added the Kothimbir Vadi/);
  assert.match(lineOf(), /looked for starter ideas for the two vegans/);
  assert.equal(lintText(lineOf()), true, lineOf());
});
