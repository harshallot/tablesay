// Compare asked by speech or typing: one DishCompare with working picks, in an open task when both
// dishes are visible there and task-less (staged for the whole table) otherwise.
import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { __setPost, sendTurn, setComposeMode, tap, welcome } from "../src/lib/meal/dispatch";
import { buildView } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { modelBrief } from "../src/lib/meal/openui/modelbrief";
import { validateProgram } from "../src/lib/meal/openui/validate";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import { STAGE_A_FIELDS } from "../src/lib/meal/turn/prompt";
import type { StageAReply } from "../src/lib/meal/turn/schema";
import { serveTurn, type TurnResponse } from "../src/lib/meal/turn/serve";
import type { Meal, OpBody } from "../src/lib/meal/types";

const g = { kind: "guest" } as const;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_cmp");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
const part = (id: string, count: number, rules: string[]): OpBody => ({ kind: "audience", audience: { id, count, relation: { kind: "partition", of: "aud_table" }, rules: rules as never, source: g } });

function start(m: Meal) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(m));
  setComposeMode("a+composer");
  welcome();
}
const active = () => activeTurn(getMeal())!;

type PartialReply = Partial<StageAReply>;
const replyFor = (text: string): PartialReply => {
  if (/mango lassi/i.test(text)) return { intents: ["explain"], unresolved: ["mango lassi"], ack: "I can tell you about the mango lassi." };
  if (/unicorn soup/i.test(text)) return { intents: ["explain"], unresolved: ["unicorn soup"], ack: "I can tell you about the unicorn soup." };
  if (/pav bhaji/i.test(text) && !/or|difference/i.test(text)) return { intents: ["explain"], unresolved: ["pav bhaji"] };
  return { intents: ["compare"], unresolved: ["paneer tikka", "hara bhara kebab"] };
};

/** Typed turns through the real stage A projection, with the model's reply written here. */
async function say(text: string, extra: PartialReply = {}): Promise<TurnResponse> {
  __setPost(async ({ json }) => {
    const reply: StageAReply = {
      status: "ok", transcript: text, ack: null, partyTotal: null, audiences: [], changes: [],
      intents: [], unresolved: [], conflict: null, next: { focus: null, decision: null },
      ...replyFor(text), ...extra,
    };
    const served = await serveTurn(json, null, { model: "test", callA: async () => ({ ok: true, raw: JSON.stringify(reply), ms: 1 }) });
    return "body" in served ? served.body : { error: served.error };
  });
  try {
    const { response } = await sendTurn({ text });
    assert.ok(response, "no response");
    return response;
  } finally {
    __setPost(null);
  }
}

test("stage A fields: A-or-B phrasings are intent compare, not op suggest", () => {
  assert.ok(STAGE_A_FIELDS.includes('- "A or B?", "should I have A or B", "difference between A and B" are intent compare with both dishes in unresolved; not op suggest.'));
});

for (const phrase of [
  "paneer tikka or hara bhara kebab?",
  "what's the difference between paneer tikka and hara bhara kebab?",
  "should I have paneer tikka or hara bhara kebab?",
]) {
  test(`compare from typing: "${phrase}" gives one DishCompare with working picks`, async () => {
    start(build({ kind: "party", total: 4, source: g }));
    const r = await say(phrase);
    assert.deepEqual(r.focus, ["paneer-tikka", "hara-bhara-kabab"]);
    const program = active().program!;
    assert.equal(program.match(/DishCompare\(/g)?.length, 1, program);
    assert.doesNotMatch(program, /DishExplainer/);
    assert.match(program, /compare = DishCompare\("", \["paneer-tikka", "hara-bhara-kabab"\], @Do\("c_cmp_paneer_tikka"\), @Do\("c_cmp_hara_bhara_kabab"\)\)/);
    // No prefs stated this turn, so no Best match.
    assert.deepEqual(active().facts?.compare, { kind: "compare", dishIds: ["paneer-tikka", "hara-bhara-kabab"], best: -1 });
    // Every action id in the program passes validateProgram against the same brief.
    const view = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => `ln_${k}`, compare: { dishIds: ["paneer-tikka", "hara-bhara-kabab"] } });
    assert.equal(validateProgram(program, view.brief).ok, true, program);
    assert.equal(validateProgram(compose(view.brief), view.brief).ok, true);
    assert.equal(validateProgram(program.replace("c_cmp_paneer_tikka", "c_cmp_made_up"), view.brief).ok, false);
    assert.equal(validateProgram(program.replace(/\[compare\]|, compare\]/, (m) => m.startsWith("[") ? "[]" : "]"), view.brief).ok, false, "compare left off the screen");
    // The pick stages the dish for the whole table.
    assert.ok(tap("c_cmp_paneer_tikka").ok);
    const line = getMeal().lines.find((l) => l.dishId === "paneer-tikka");
    assert.ok(line, "pick staged a line");
    assert.deepEqual(line.audienceIds, ["aud_table"]);
    assert.equal(line.qty, 1);
  });
}

test("explain from typing still gives one DishExplainer", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  await say("what is the pav bhaji?");
  const program = active().program!;
  assert.equal(program.match(/DishExplainer\(/g)?.length, 1, program);
  assert.match(program, /DishExplainer\("pav-bhaji"\)/);
  assert.doesNotMatch(program, /DishCompare/);
  // A model can provide the intent without isolating the dish phrase.
  await say("What is the pav bhaji?", { unresolved: [] });
  assert.match(active().program!, /DishExplainer\("pav-bhaji"\)/);
});

test("compare Best match only when the turn states prefs to score against", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  const r = await say("paneer tikka or hara bhara kebab? I want something crispy", {
    changes: [{ ref: "c1", op: "suggest", for: [], phrase: null, qty: null, unit: null, course: "starter", taste: "crispy", ingredient: null, targetRef: null, constraintType: null, value: null, strength: null, dependsOn: [], evidence: "something crispy" }],
  });
  assert.deepEqual(r.prefs, { taste: "crispy" });
  const fact = active().facts?.compare;
  assert.ok(fact?.kind === "compare");
  assert.equal(fact.best, 1, "Hara Bhara Kebab is the crispy one");
  assert.deepEqual(fact.prefs, { taste: "crispy" });
});

test("compare inside an open task that shows both dishes uses that task and its choose actions", async () => {
  const m = build(
    { kind: "party", total: 4, source: g },
    { kind: "openTask", task: { id: "task_starters", audienceIds: ["aud_table"], purpose: "suggest", course: "starter", prefs: { ingredient: "paneer" }, status: "open", shown: ["paneer-tikka", "hara-bhara-kabab", "sev-puri"], rejected: [], page: 0, visible: { page: 0, ids: ["paneer-tikka", "hara-bhara-kabab", "sev-puri"] } } },
  );
  start(m);
  await say("paneer tikka or hara bhara kebab?");
  const program = active().program!;
  assert.equal(program.match(/DishCompare\(/g)?.length, 1, program);
  assert.match(program, /DishCompare\("task_starters", \["paneer-tikka", "hara-bhara-kabab"\], @Do\("c_task_starters_paneer_tikka"\), @Do\("c_task_starters_hara_bhara_kabab"\)\)/);
  assert.doesNotMatch(program, /c_cmp_/);
  assert.ok(tap("c_task_starters_paneer_tikka").ok);
  assert.equal(getMeal().tasks.find((t) => t.id === "task_starters")?.status, "fulfilled");
  assert.deepEqual(getMeal().lines[0].audienceIds, ["aud_table"]);
});

test("task-less pick that doesn't suit someone asks who it's for, as ordering by name does", async () => {
  const m = build({ kind: "party", total: 4, source: g }, part("aud_jain", 2, ["veg", "jain"]), part("aud_rest", 2, ["nonveg_ok"]));
  start(m);
  __setPost(async ({ json }) => {
    const reply: StageAReply = {
      status: "ok", transcript: "paneer tikka or jain paneer tikka?", ack: null, partyTotal: null, audiences: [], changes: [],
      intents: ["compare"], unresolved: ["paneer tikka", "jain paneer tikka"], conflict: null, next: { focus: null, decision: null },
    };
    const served = await serveTurn(json, null, { model: "test", callA: async () => ({ ok: true, raw: JSON.stringify(reply), ms: 1 }) });
    return "body" in served ? served.body : { error: served.error };
  });
  try {
    await sendTurn({ text: "paneer tikka or jain paneer tikka?" });
  } finally {
    __setPost(null);
  }
  assert.match(active().program!, /DishCompare\("", \["paneer-tikka", "jain-paneer-tikka"\]/);
  // Paneer Tikka is not on the Jain menu, so the pick asks instead of staging for the table.
  assert.ok(tap("c_cmp_paneer_tikka").ok);
  assert.equal(getMeal().lines.length, 0);
  const pending = getMeal().pending.at(-1);
  assert.equal(pending?.kind, "which_audience");
  assert.match(active().program!, /ChoiceChips/);
  const summary = Object.keys(active().actionMap).find((id) => id.startsWith("fq_q_cmp_"));
  if (summary) assert.ok(tap(summary).ok);
  const option = Object.entries(active().actionMap).find(([id]) => id.startsWith("q_cmp_") && id.endsWith("_0"))?.[0];
  assert.ok(option, JSON.stringify(Object.keys(active().actionMap)));
  assert.ok(tap(option).ok);
  const line = getMeal().lines.find((l) => l.dishId === "paneer-tikka");
  assert.ok(line, "answer staged the dish");
  assert.deepEqual(line.audienceIds, ["aud_rest"]);
});

test("stage B brief carries the task-less compare with its pick ids", () => {
  const m = build({ kind: "party", total: 4, source: g });
  const view = buildView({ meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`, compare: { dishIds: ["paneer-tikka", "hara-bhara-kabab"] } });
  assert.deepEqual(modelBrief(view.brief, m).compare, {
    dishIds: ["paneer-tikka", "hara-bhara-kabab"],
    choose: ["c_cmp_paneer_tikka", "c_cmp_hara_bhara_kabab"],
  });
  assert.equal(validateProgram(compose(view.brief), view.brief).ok, true);
});

// Asked about a dish that is not on the menu: the host says so plainly over the model's ack and offers
// the closest real alternatives as cards; it never invents the dish or an explainer for it.
test("not on menu: \"what's mango lassi?\" says so and offers Sweet Lassi and Aam Panna cards", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  const r = await say("what's mango lassi?");
  assert.deepEqual(r.notOnMenu, { phrase: "mango lassi", alternatives: ["sweet-lassi", "aam-panna"] });
  assert.equal(r.ack, "Mango lassi isn't on our menu. Closest we have:");
  assert.equal(r.focus, undefined);
  const program = active().program!;
  assert.doesNotMatch(program, /DishExplainer|DishCompare/);
  assert.match(program, /missing = DietMix\("", \[d__sweet_lassi, d__aam_panna\], \[\]\)/);
  assert.match(program, /d__sweet_lassi = DishCard\("", "sweet-lassi", "compact", @Do\("c_alt_sweet_lassi"\)\)/);
  assert.match(program, /d__aam_panna = DishCard\("", "aam-panna", "compact", @Do\("c_alt_aam_panna"\)\)/);
  assert.deepEqual(active().facts?.notOnMenu, {
    kind: "notOnMenu", phrase: "mango lassi", dishIds: ["sweet-lassi", "aam-panna"],
    why: ["Closest to a mango lassi: sweet and creamy.", "Closest to a mango lassi: sweet-sour and fruity."],
  });
  const note = Object.values(active().facts ?? {}).find((f) => f.kind === "note");
  assert.equal(note?.kind === "note" ? note.text : null, "Mango lassi isn't on our menu. Closest we have:");
  // Every action id passes validateProgram; dropping or inventing a card does not.
  const view = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => `ln_${k}`, notOnMenu: { phrase: "mango lassi", alternatives: ["sweet-lassi", "aam-panna"] } });
  assert.equal(validateProgram(program, view.brief).ok, true, program);
  assert.equal(validateProgram(compose(view.brief), view.brief).ok, true);
  assert.equal(validateProgram(program.replace("c_alt_sweet_lassi", "c_alt_made_up"), view.brief).ok, false);
  assert.equal(validateProgram(program.replace(/\[missing\]|, missing\]/, (m) => m.startsWith("[") ? "[]" : "]"), view.brief).ok, false, "alternatives left off the screen");
  assert.deepEqual(modelBrief(view.brief, getMeal()).notOnMenu, {
    dishIds: ["sweet-lassi", "aam-panna"],
    choose: ["c_alt_sweet_lassi", "c_alt_aam_panna"],
    why: ["Closest to a mango lassi: sweet and creamy.", "Closest to a mango lassi: sweet-sour and fruity."],
  });
  // No Jain or vegan audience at this table, so neither diet is mentioned in the why lines.
  for (const why of view.brief.notOnMenu!.why) assert.doesNotMatch(why, /jain|vegan/i);
  // The Add stages the alternative for the whole table.
  assert.ok(tap("c_alt_sweet_lassi").ok);
  const line = getMeal().lines.find((l) => l.dishId === "sweet-lassi");
  assert.ok(line, "Add staged a line");
  assert.deepEqual(line.audienceIds, ["aud_table"]);
  assert.equal(line.qty, 1);
});

test("not on menu with no close alternative: plain notice, no cards, no crash", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  const r = await say("what is the unicorn soup?");
  assert.deepEqual(r.notOnMenu, { phrase: "unicorn soup", alternatives: [] });
  assert.equal(r.ack, "Unicorn soup isn't on our menu.");
  const program = active().program!;
  assert.doesNotMatch(program, /DishExplainer|DishCompare|DietMix|DishCard/);
  const note = Object.values(active().facts ?? {}).find((f) => f.kind === "note");
  assert.equal(note?.kind === "note" ? note.text : null, "Unicorn soup isn't on our menu.");
});

test("an ambiguous phrase is not a not-on-menu turn", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  const r = await say("what is the paneer?", { intents: ["explain"], unresolved: ["paneer"], ack: null });
  assert.equal(r.notOnMenu, undefined);
});

test("not-on-menu alternative that doesn't suit someone asks who it's for", async () => {
  const m = build({ kind: "party", total: 4, source: g }, part("aud_jain", 2, ["veg", "jain"]), part("aud_rest", 2, ["nonveg_ok"]));
  start(m);
  const r = await say("what's paneer lassi?", { intents: ["explain"], unresolved: ["paneer lassi"], ack: null });
  assert.deepEqual(r.notOnMenu?.alternatives, ["paneer-tikka", "jain-paneer-tikka"]);
  // A Jain audience is at the table: Jain is mentioned only for the dish that truly is Jain.
  const jainFact = active().facts?.notOnMenu;
  assert.equal(jainFact?.kind, "notOnMenu");
  if (jainFact?.kind === "notOnMenu") {
    assert.doesNotMatch(jainFact.why[0], /jain/i);
    assert.match(jainFact.why[1], /Jain too\./);
  }
  // Paneer Tikka is not on the Jain menu, so its Add asks instead of staging for the table.
  assert.ok(tap("c_alt_paneer_tikka").ok);
  assert.equal(getMeal().lines.length, 0);
  assert.equal(getMeal().pending.at(-1)?.kind, "which_audience");
  assert.match(active().program!, /ChoiceChips/);
  const option = Object.entries(active().actionMap).find(([id]) => id.startsWith("q_alt_") && id.endsWith("_0"))?.[0];
  assert.ok(option, JSON.stringify(Object.keys(active().actionMap)));
  assert.ok(tap(option).ok);
  const line = getMeal().lines.find((l) => l.dishId === "paneer-tikka");
  assert.ok(line, "answer staged the dish");
  assert.deepEqual(line.audienceIds, ["aud_rest"]);
});

test("not-on-menu why lines mention vegan only with a vegan audience, and only where truthful", async () => {
  const m = build({ kind: "party", total: 4, source: g }, part("aud_vegan", 2, ["veg", "vegan"]), part("aud_rest", 2, ["nonveg_ok"]));
  start(m);
  const r = await say("what's mango lassi?");
  assert.deepEqual(r.notOnMenu?.alternatives, ["sweet-lassi", "aam-panna"]);
  const fact = active().facts?.notOnMenu;
  assert.equal(fact?.kind, "notOnMenu");
  if (fact?.kind === "notOnMenu") {
    assert.doesNotMatch(fact.why[0], /vegan/i, "Sweet Lassi is not vegan");
    assert.match(fact.why[1], /Vegan too\./, "Aam Panna is vegan");
    assert.doesNotMatch(fact.why.join(" "), /jain/i, "no Jain audience, no Jain mention");
  }
});
