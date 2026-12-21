// DietMix elicitation: typed and spoken turns use the real stage A projection with fixture replies.
import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { __setPost, homeAction, sendTurn, setComposeMode, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { buildView } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { modelBrief } from "../src/lib/meal/openui/modelbrief";
import { validateProgram } from "../src/lib/meal/openui/validate";
import { dietCounts } from "../src/lib/meal/dietmix";
import { candidates } from "../src/lib/meal/project";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import type { StageAChange, StageAReply } from "../src/lib/meal/turn/schema";
import { serveTurn, type TurnResponse } from "../src/lib/meal/turn/serve";
import type { Meal, OpBody } from "../src/lib/meal/types";

const g = { kind: "guest" } as const;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_dietmix");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
function start(m: Meal = freshMeal("7", "meal_dietmix")) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(m));
  setComposeMode("a+composer");
  welcome();
}
const active = () => activeTurn(getMeal())!;
const program = () => active().program!;
const dietPending = () => getMeal().pending.find((q) => q.kind === "diet_mix");
const counts = () => dietCounts(getMeal().audiences);
const action = (suffix: string) => {
  const id = Object.keys(active().actionMap).find((x) => x.startsWith("dm_") && x.endsWith(`_${suffix}`));
  assert.ok(id, `no dm action ${suffix} in ${Object.keys(active().actionMap)}`);
  return id;
};
function pickerAction(suffix: string) {
  const id = Object.keys(active().actionMap).find((key) => /^(edit_)?q_/.test(key) && key.endsWith(`_${suffix}`));
  assert.ok(id, `Missing ${suffix} on ${program()}`);
  return id;
}
const tapDm = (suffix: string, times = 1) => {
  for (let i = 0; i < times; i++) assert.ok(tap(action(suffix)).ok, suffix);
};

const change = (c: Partial<StageAChange>): StageAChange => ({
  ref: "c1", op: "suggest", for: [], phrase: null, qty: null, unit: null, course: null, taste: null,
  ingredient: null, targetRef: null, constraintType: null, value: null, strength: null, dependsOn: [],
  evidence: "", ...c,
});
const aud = (ref: string, count: number, rules: string[], relation = "partition", of = ["aud_table"]) =>
  ({ ref, count, rules, relation, of, evidence: ref }) as StageAReply["audiences"][number];

async function say(text: string, extra: Partial<StageAReply> = {}, voice = false): Promise<TurnResponse> {
  __setPost(async ({ json, audio }) => {
    const reply: StageAReply = {
      status: "ok", transcript: text, ack: null, partyTotal: null, audiences: [], changes: [],
      intents: [], unresolved: [], conflict: null, next: { focus: null, decision: null }, ...extra,
    };
    const served = await serveTurn(json, audio ? new Uint8Array(64) : null, { model: "test", callA: async () => ({ ok: true, raw: JSON.stringify(reply), ms: 1 }) });
    return "body" in served ? served.body : { error: served.error };
  });
  try {
    const { response } = await sendTurn(voice ? { audio: new Blob(["voice"]) } : { text });
    assert.ok(response, "no response");
    return response;
  } finally {
    __setPost(null);
  }
}
const suggest = (c: Partial<StageAChange> = {}) => ({ changes: [change({ evidence: "suggest", ...c })] });
const dietSay = (value: string, evidence: string) =>
  change({ ref: "c_diet", op: "restrict", constraintType: "diet" as never, value, evidence });

test("a group size alone offers a tap-only path through dietary choices to group ideas", async () => {
  start();
  const r = await say("We are eight people.", { partyTotal: 8 });
  assert.equal(getMeal().party.total, 8);
  assert.deepEqual(r.questions.map((q) => q.kind), ["diet_mix"]);
  assert.match(program(), /DietMix\(/);
  assert.doesNotMatch(program(), /PartySize|DishCard/);
  assert.equal(getMeal().audiences.length, 1, "no assumed split");
  assert.equal(getMeal().tasks.length, 0);

  tapDm("veg_inc", 5);
  tapDm("nonveg_inc", 3);
  tapDm("avoid_mushroom");
  tapDm("allergy_peanut");
  tapDm("done");
  assert.deepEqual(getMeal().tasks.map((t) => t.audienceIds), [["aud_veg"], ["aud_nonveg"]]);
  assert.match(program(), /DishCard/);
  assert.ok(getMeal().constraints.some((c) => c.type === "allergy" && c.value === "peanut"));
  assert.ok(getMeal().constraints.some((c) => c.id === "con_avoid_mushroom"));
  const add = Object.entries(active().actionMap).find(([, a]) => a.kind === "op" && a.op.kind === "stage");
  assert.ok(add && tap(add[0]).ok);
  assert.equal(getMeal().lines.length, 1);
});

test("a clear spoken group size goes straight to the picker and Skip shows table ideas after reload", async () => {
  start();
  await say("We are eight people.", { partyTotal: 8, audiences: [aud("aud_table", 8, [], "root", [])] }, true);
  assert.match(program(), /DietMix\(/);
  assert.equal(getMeal().party.total, 8);
  __resetMealStore();
  hydrateMeal("7");
  tapDm("skip");
  assert.equal(dietPending(), undefined);
  assert.deepEqual(getMeal().tasks.map((t) => t.audienceIds), [["aud_table"]]);
  assert.equal(getMeal().audiences.length, 1);
  assert.match(program(), /DishCard/);
  assert.ok(undo().ok);
  assert.match(program(), /DietMix\(/);
  assert.equal(getMeal().party.total, 8);
  assert.ok(undo().ok, "undo the original spoken count in one tap");
  assert.equal(getMeal().party.total, null);
  assert.equal(dietPending(), undefined);
});

test("the headcount follow-up stays out of corrections, pending questions and explicit requests", async () => {
  start(build({ kind: "party", total: 4, source: g }));
  await say("Actually, there are eight of us", { partyTotal: 8 });
  assert.equal(dietPending(), undefined);

  start();
  await say("Something spicy", suggest({ taste: "spicy" }));
  await say("We are eight", { partyTotal: 8 });
  assert.deepEqual(getMeal().pending.map((q) => q.kind), ["spice_level"]);

  start();
  await say("We are eight, suggest starters", { partyTotal: 8, ...suggest({ course: "starter" }) });
  assert.equal(dietPending(), undefined);
  assert.match(program(), /DishCard/);
});

test("a diet mention or the Plan a round tap opens DietMix", async () => {
  start();
  await say("We are 8, some Jain", { partyTotal: 8, changes: [dietSay("jain", "some Jain")] });
  assert.ok(dietPending(), "a diet mention opens the editor");
  assert.equal(getMeal().party.total, 8);
  assert.deepEqual(counts(), { veg: 0, jain: 0, vegan: 0, nonveg: 0 });
  assert.match(program(), /diet_mix = DietMix\("dietmix:/);
  assert.doesNotMatch(program(), /DishCard/);
  assert.equal(getMeal().tasks.length, 0);
  // Every editor action is host-issued and checked; a made-up id or a dropped editor fails.
  const view = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => `ln_${k}` });
  const composed = compose(view.brief);
  assert.equal(validateProgram(composed, view.brief).ok, true, composed);
  assert.deepEqual(modelBrief(view.brief, getMeal()).dietMix, { options: view.brief.dietMix!.options });
  assert.equal(validateProgram(composed.replace(/dm_[A-Za-z0-9_]+_done/, "dm_made_up_done"), view.brief).ok, false);
  assert.equal(validateProgram(composed.replace(/\[diet_mix\]|, diet_mix\]/, (m) => m.startsWith("[") ? "[]" : "]"), view.brief).ok, false);

  start();
  assert.ok(homeAction("home_plan").ok);
  assert.ok(dietPending(), "tapping Plan a round opens DietMix");
  assert.match(program(), /DietMix\(/);
});

test("steppers dispatch audience ops immediately and are undoable; Done confirms, Change reopens", async () => {
  start();
  await say("We are 8, some Jain", { partyTotal: 8, changes: [dietSay("jain", "some Jain")] });
  tapDm("veg_inc", 5);
  tapDm("nonveg_inc", 3);
  assert.deepEqual(counts(), { veg: 5, jain: 0, vegan: 0, nonveg: 3 });
  assert.ok(undo().ok);
  assert.equal(counts().nonveg, 2);
  tapDm("nonveg_inc");
  tapDm("done");
  const q = dietPending();
  assert.ok(q && q.payload.kind === "diet_mix" && q.payload.confirmed, "confirmed summary stays");
  assert.equal(getMeal().tasks.length, 0, "no suggestion was asked for, so none opens");
  tapDm("change");
  const reopened = dietPending();
  assert.ok(reopened && reopened.payload.kind === "diet_mix" && !reopened.payload.confirmed);
  tapDm("done");
  assert.ok(dietPending()?.payload.kind === "diet_mix" && (dietPending()!.payload as { confirmed?: boolean }).confirmed);
});

test("too many: veg + non-veg past the table size blocks Done", async () => {
  start();
  await say("Table for 8, some vegan", { partyTotal: 8, changes: [dietSay("vegan", "some vegan")] });
  tapDm("veg_inc", 6);
  tapDm("nonveg_inc", 3);
  assert.deepEqual([counts().veg, counts().nonveg], [6, 3]);
  tapDm("done");
  const q = dietPending();
  assert.ok(q && q.payload.kind === "diet_mix" && !q.payload.confirmed, "still editing");
  tapDm("nonveg_dec");
  tapDm("done");
  assert.ok((dietPending()!.payload as { confirmed?: boolean }).confirmed);
});

test("no trigger: 'we want starters' with no diet mentioned suggests straight away", async () => {
  start();
  await say("We want starters", suggest({ course: "starter", evidence: "we want starters" }));
  assert.equal(dietPending(), undefined, "category alone never opens DietMix");
  const tasks = getMeal().tasks.filter((t) => t.status === "open");
  assert.deepEqual(tasks.map((t) => [t.audienceIds, t.course]), [[["aud_table"], "starter"]]);
  assert.match(program(), /DishCard/);
});

test("diet mention: 'something for everyone, some Jain' shows the Jain row, capped by veg", async () => {
  start();
  await say("Something for everyone, some Jain", suggest({ evidence: "something for everyone, some Jain" }));
  const q = dietPending();
  assert.ok(q && q.payload.kind === "diet_mix" && q.payload.rows.includes("jain"));
  tapDm("veg_inc", 2);
  tapDm("jain_inc", 3);
  assert.equal(counts().jain, 2, "Jain cannot pass the veg count");
  tapDm("veg_dec");
  assert.deepEqual([counts().veg, counts().jain], [1, 1], "shrinking veg shrinks its subset");
  tapDm("nonveg_inc", 2);
  tapDm("done");
  assert.equal(getMeal().tasks.filter((t) => t.status === "open").length, 2);
  const vegTask = getMeal().tasks.find((t) => t.audienceIds.includes("aud_veg"))!;
  assert.ok(vegTask);
});

test("no trigger: 'we want to eat spicy' asks only SpiceLevel, then shows cards", async () => {
  start();
  await say("We want to eat spicy", suggest({ taste: "spicy", evidence: "we want to eat spicy" }));
  assert.equal(dietPending(), undefined, "spice alone never opens DietMix");
  assert.equal(getMeal().tasks.length, 0, "no cards before the level is picked");
  assert.ok(getMeal().pending.some((q) => q.kind === "spice_level"));
  assert.match(program(), /SpiceLevel/);
  assert.doesNotMatch(program(), /DishCard|DietMix/);
  assert.ok(tap(pickerAction("medium")).ok);
  assert.ok(tap(pickerAction("confirm")).ok);
  assert.equal(getMeal().pending.some((q) => q.kind === "spice_level"), false);
  assert.equal(getMeal().constraints.find((c) => c.type === "heat")?.value, "medium");
  const tasks = getMeal().tasks.filter((t) => t.status === "open");
  assert.deepEqual(tasks.map((t) => t.audienceIds), [["aud_table"]]);
  assert.ok(tasks.every((t) => t.prefs.taste === "spicy"));
  assert.match(program(), /DishCard/);
});

test("no trigger: a specific level ('very spicy') skips DietMix and the spice question", async () => {
  start();
  await say("We want something very spicy", suggest({ taste: "spicy", evidence: "very spicy" }));
  assert.equal(dietPending(), undefined);
  assert.equal(getMeal().pending.some((q) => q.kind === "spice_level"), false);
  assert.equal(getMeal().constraints.find((c) => c.type === "heat")?.value, "hot");
  assert.equal(getMeal().tasks.filter((t) => t.status === "open").length, 1);
  assert.match(program(), /DishCard/);
});

test("no trigger: single person, known mix, and a direct order", async () => {
  start();
  await say("I want something spicy", suggest({ taste: "spicy", evidence: "I want something spicy" }));
  assert.equal(dietPending(), undefined);
  assert.ok(getMeal().pending.some((q) => q.kind === "spice_level"), "only the level is asked");
  assert.equal(getMeal().tasks.length, 0);

  start(build(
    { kind: "party", total: 4, source: g },
    { kind: "audience", audience: { id: "aud_veg", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["veg"], source: g } },
    { kind: "audience", audience: { id: "aud_nonveg", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["nonveg_ok"], source: g } },
  ));
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  assert.equal(dietPending(), undefined);
  assert.ok(getMeal().tasks.some((t) => t.status === "open"));

  start();
  await say("We want paneer tikka", { changes: [change({ op: "order", phrase: "paneer tikka", qty: 1, evidence: "paneer tikka" })] });
  assert.equal(dietPending(), undefined);
  assert.equal(getMeal().lines.length, 1);
});

test("typed answer while the editor is open resolves the mix and advances", async () => {
  start();
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  assert.ok(dietPending());
  await say("Four of us, two veg, one Jain, no peanuts", {
    partyTotal: 4,
    audiences: [aud("new_veg", 2, ["veg"]), aud("new_jain", 1, ["veg", "jain"], "subset", ["new_veg"])],
    changes: [change({ op: "restrict", constraintType: "allergy", value: "peanut", evidence: "no peanuts" })],
  });
  assert.deepEqual(counts(), { veg: 2, jain: 1, vegan: 0, nonveg: 2 });
  assert.equal(getMeal().party.total, 4);
  assert.ok(getMeal().constraints.some((c) => c.type === "allergy" && c.value === "peanut"));
  assert.ok((dietPending()!.payload as { confirmed?: boolean }).confirmed);
  assert.equal(getMeal().tasks.filter((t) => t.status === "open" && t.course === "starter").length, 2);
});

test("an inconsistent answer re-asks and does not corrupt the counts", async () => {
  start();
  await say("We are 8, some Jain", { partyTotal: 8, changes: [dietSay("jain", "some Jain")] });
  tapDm("veg_inc", 3);
  await say("Five veg, five non-veg", {
    audiences: [aud("new_veg", 5, ["veg"]), aud("new_nonveg", 5, ["nonveg_ok"])],
  });
  const q = dietPending();
  assert.ok(q && q.payload.kind === "diet_mix" && !q.payload.confirmed && q.payload.note, "re-asks with a status note");
  assert.deepEqual(counts(), { veg: 3, jain: 0, vegan: 0, nonveg: 0 }, "stepper counts untouched");
  await say("Three veg, five non-veg", {
    audiences: [aud("new_veg", 3, ["veg"]), aud("new_nonveg", 5, ["nonveg_ok"])],
  });
  assert.deepEqual(counts(), { veg: 3, jain: 0, vegan: 0, nonveg: 5 });
  assert.ok((dietPending()!.payload as { confirmed?: boolean }).confirmed);
});

test("allergy chips are a multi-select toggle in the editor: no holds, no notices, undo works", async () => {
  start();
  await say("We are 4, some Jain", { partyTotal: 4, changes: [dietSay("jain", "some Jain")] });
  tapDm("allergy_peanut");
  tapDm("allergy_milk");
  const values = () => getMeal().constraints.filter((c) => c.type === "allergy").map((c) => c.value).sort();
  assert.deepEqual(values(), ["milk", "peanut"], "both selected");
  assert.equal(getMeal().holds.length, 0, "a declaration in the editor raises no hold");
  assert.doesNotMatch(program(), /StatusNotice/, "and no notice above the DietMix card");
  tapDm("allergy_peanut");
  assert.deepEqual(values(), ["milk"], "tap again deselects, the other stays");
  assert.equal(getMeal().holds.length, 0);
  assert.ok(undo().ok, "undoing a chip toggle works");
  assert.deepEqual(values(), ["milk", "peanut"]);
  tapDm("veg_inc", 2);
  tapDm("nonveg_inc", 2);
  tapDm("done");
  assert.ok((dietPending()!.payload as { confirmed?: boolean }).confirmed);
  assert.deepEqual(values(), ["milk", "peanut"], "allergies survive into the confirmed summary");
  assert.equal(getMeal().holds.length, 0, "Done with no lines to hold raises no hold");
  assert.doesNotMatch(program(), /StatusNotice/);
  tapDm("change");
  tapDm("allergy_peanut");
  assert.deepEqual(values(), ["milk"], "after Change, deselect is free while nothing is held");
  assert.equal(getMeal().holds.length, 0);
});

test("Done with an affected staged line raises exactly one hold and locks the chip", async () => {
  start(build({
    kind: "stage", roundId: "r1", source: g,
    lines: [{ lineId: "L1", dishId: "sabudana-vada", qty: 1, audienceIds: [], prep: null }],
  }));
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  assert.ok(dietPending(), "editor opens over the staged line");
  tapDm("allergy_peanut");
  assert.equal(getMeal().holds.length, 0, "selecting in the unconfirmed editor still raises no hold");
  assert.doesNotMatch(program(), /StatusNotice/);
  tapDm("allergy_peanut");
  assert.equal(getMeal().constraints.filter((c) => c.type === "allergy").length, 0, "and deselect is free before Done");
  tapDm("allergy_peanut");
  tapDm("veg_inc", 2);
  tapDm("nonveg_inc", 2);
  tapDm("done");
  assert.equal(getMeal().holds.filter((h) => !h.releasedAt).length, 1, "Done raises one hold for the covered line");
  assert.equal(program().match(/StatusNotice/g)?.length, 1, "exactly one notice");
  tapDm("change");
  assert.equal(tap(action("allergy_peanut")).ok, false, "a real hold locks the chip: server view releases it");
  assert.ok(getMeal().constraints.some((c) => c.type === "allergy" && c.value === "peanut"));
  assert.equal(getMeal().holds.filter((h) => !h.releasedAt).length, 1);
});

test("a spoken allergy in the editor shows no notice and the chip can correct it", async () => {
  start();
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  assert.ok(dietPending());
  await say("No peanuts", {
    changes: [change({ op: "restrict", constraintType: "allergy", value: "peanut", evidence: "no peanuts" })],
  });
  assert.ok(getMeal().constraints.some((c) => c.type === "allergy" && c.value === "peanut"));
  assert.equal(getMeal().holds.length, 0);
  assert.doesNotMatch(program(), /StatusNotice/);
  tapDm("allergy_peanut");
  assert.equal(getMeal().constraints.filter((c) => c.type === "allergy").length, 0,
    "the chip removes the spoken declaration, whatever id it was created under");
});

test("staging after an allergy declaration materialises the hold; undoing the staging takes it back", async () => {
  start();
  await say("We are 4, some Jain", { partyTotal: 4, changes: [dietSay("jain", "some Jain")] });
  tapDm("allergy_peanut");
  tapDm("veg_inc", 2);
  tapDm("nonveg_inc", 2);
  tapDm("done");
  assert.equal(getMeal().holds.length, 0);
  const staged = reduce(getMeal(), {
    kind: "stage", roundId: "r1", source: g, opId: "stage-after-allergy", mealId: getMeal().mealId, baseRev: getMeal().rev,
    lines: [{ lineId: "L9", dishId: "chapati", qty: 2, audienceIds: [], prep: null }],
  } as never);
  assert.ok(staged.ok);
  assert.equal(staged.next.holds.filter((h) => !h.releasedAt).length, 1, "now there is a line to hold");
  const undone = reduce(staged.next, {
    kind: "undo", opId: "undo-stage", mealId: staged.next.mealId, baseRev: staged.next.rev,
  } as never);
  assert.ok(undone.ok, "undoing the staging is not blocked by the hold it raised");
  assert.equal(undone.next.lines.length, 0);
  assert.equal(undone.next.holds.filter((h) => !h.releasedAt).length, 0);
});

test("Skip starts table ideas without inventing a diet or split, preserving the course and prefs", async () => {
  start();
  await say("We want smoky starters, some Jain", suggest({ course: "starter", taste: "smoky", evidence: "we want smoky starters, some Jain" }));
  const view = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => "ln_" + k });
  for (const key of ["skip", "avoid_mushroom", "avoid_paneer"]) {
    const id = action(key);
    assert.equal(validateProgram(compose(view.brief).replace(id, "forged"), view.brief).ok, false);
  }
  tapDm("skip");
  assert.equal(dietPending(), undefined);
  const [t] = getMeal().tasks;
  assert.deepEqual(t.audienceIds, ["aud_table"]);
  assert.equal(t.course, "starter");
  assert.equal(t.prefs.taste, "smoky");
  assert.equal(getMeal().party.total, null);
  assert.ok(candidates(getMeal(), t.id).includes("chicken-lollipop"));
  assert.match(program(), /DishCard/);
  assert.ok(undo().ok);
  assert.ok(dietPending());
  assert.equal(getMeal().tasks.length, 0);
});

test("avoid chips independently filter suggestions without holding or removing a named order", async () => {
  start(build({ kind: "stage", roundId: "r1", source: g, lines: [
    { lineId: "L1", dishId: "mushroom-tikka", qty: 1, audienceIds: [], prep: null },
  ] }));
  const prior = getMeal().lines;
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  const { brief } = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => "ln_" + k });
  const swapped = compose(brief).replace('"tray")', JSON.stringify(action("skip")) + ")");
  assert.equal(validateProgram(swapped, brief).ok, false, "a valid Skip cannot stand in for View round");
  tapDm("avoid_mushroom");
  tapDm("avoid_paneer", 2);
  assert.equal(getMeal().constraints.length, 1);
  tapDm("skip");
  const m = getMeal();
  assert.deepEqual(m.lines, prior);
  assert.deepEqual(m.holds, []);
  assert.doesNotMatch(program(), /StatusNotice/);
  const ids = candidates(m, m.tasks[0].id);
  assert.ok(!ids.includes("mushroom-tikka"));
  assert.ok(ids.includes("paneer-tikka"));
  assert.ok(undo().ok);
  tapDm("avoid_mushroom");
  tapDm("skip");
  assert.ok(candidates(getMeal(), getMeal().tasks[0].id).includes("mushroom-tikka"));
});

test("Skip still protects existing lines under a declared allergy", async () => {
  start(build({ kind: "stage", roundId: "r1", source: g,
    lines: [{ lineId: "L1", dishId: "sabudana-vada", qty: 1, audienceIds: [], prep: null }] }));
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  tapDm("allergy_peanut");
  tapDm("skip");
  assert.equal(getMeal().holds.filter((h) => !h.releasedAt && h.reason === "allergy").length, 1);
  assert.match(program(), /StatusNotice/);
  assert.equal(undo().ok, false);
  assert.equal(getMeal().holds[0].releasedAt, undefined);
});

test("Skip after a diet mention opens ideas, and Skip after Change keeps existing tasks", async () => {
  start();
  await say("We are 8, some Jain", { partyTotal: 8, changes: [dietSay("jain", "some Jain")] });
  tapDm("skip");
  assert.equal(getMeal().party.total, 8);
  assert.match(program(), /DishCard/);
  start();
  await say("We want starters, some Jain", suggest({ course: "starter", evidence: "we want starters, some Jain" }));
  tapDm("veg_inc", 2);
  tapDm("done");
  const tasks = getMeal().tasks.map(t => t.id);
  tapDm("change");
  tapDm("skip");
  assert.deepEqual(getMeal().tasks.map(t => t.id), tasks);
});

test("plural starters survive No mushroom and Skip with four guests and no ordered dish", async () => {
  start();
  await say("We are four, suggest some starters for us, some Jain.", {
    ...suggest({ course: "starters", evidence: "suggest some starters for us, some Jain" }), partyTotal: 4,
  });
  tapDm("avoid_mushroom");
  assert.doesNotMatch(program(), /in your round/);
  tapDm("skip");
  assert.match(program(), /DishCard/);
  assert.ok(!program().includes("mushroom-tikka"));
  assert.deepEqual(getMeal().lines, []);
});

test("PartySize confirms adults plus kids in one reversible answer", async () => {
  start();
  await say("Plan a round");
  assert.match(program(), /PartySize/);
  assert.ok(tap(pickerAction("kids_inc")).ok);
  assert.equal(getMeal().party.total, null);
  assert.ok(tap(pickerAction("confirm")).ok);
  assert.equal(getMeal().party.total, 5);
  assert.equal(getMeal().audiences.find((a) => a.rules.includes("kids"))?.count, 1);
  assert.ok(tap("change_answer").ok);
  assert.equal(getMeal().party.total, null);
  assert.equal(getMeal().audiences.some((a) => a.rules.includes("kids")), false);
  assert.match(program(), /PartySize/);
});

test("SpiceLevel confirms a heat limit only for the named group", async () => {
  start(build({ kind: "party", total: 4, source: g }, {
    kind: "audience", audience: { id: "kids", count: 2, rules: ["kids"], source: g, relation: { kind: "subset", of: ["aud_table"] } },
  }));
  await say("Not too spicy for the kids", suggest({ for: ["kids"], evidence: "Not too spicy for the kids" }));
  assert.match(program(), /SpiceLevel/);
  assert.ok(tap(pickerAction("mild")).ok);
  assert.ok(tap(pickerAction("confirm")).ok);
  const heat = getMeal().constraints.find((c) => c.type === "heat");
  assert.equal(heat?.value, "mild");
  assert.deepEqual(heat?.subject, { audienceId: "kids" });
});

test("BudgetPicker scales a catalogue tier to a single table cap in paise", async () => {
  start(build({ kind: "party", total: 3, source: g }));
  await say("Something cheap");
  assert.match(program(), /BudgetPicker/);
  const light = active().actionMap[pickerAction("tier_0")];
  assert.ok("label" in light && light.label);
  const perHead = Number(light.label.split("₹").at(-1));
  assert.ok(perHead > 0);
  assert.ok(tap(pickerAction("table")).ok);
  assert.ok(tap(pickerAction("confirm")).ok);
  assert.equal(getMeal().constraints.find((c) => c.type === "budget")?.value, perHead * 3 * 100);
});

test("only one headcount editor, with DietMix taking priority over PartySize", async () => {
  start();
  await say("Plan a round");
  await say("Plan a round with vegan options", suggest({ evidence: "vegan options" }));
  assert.deepEqual(getMeal().pending.map((p) => p.kind), ["diet_mix"]);
  start(build({ kind: "party", total: 2, source: g }));
  await say("Plan a round");
  assert.equal(getMeal().pending.some((p) => p.kind === "party_size"), false);
});
