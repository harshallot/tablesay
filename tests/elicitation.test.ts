// Elicitation pickers and menu-home controls: PartySize, SpiceLevel, BudgetPicker, ChoiceChips,
// combined home filters and favourite steppers. Typed turns go through the real stage A projection
// with the model's reply written here (same harness as tests/dietmix.test.ts); the host, not the
// model, decides which question is asked. See docs/v4/codex/UI-HANDOFF.md "Tests still needed".
import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { __setPost, favouriteLine, homeAction, sendTurn, setComposeMode, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { buildView } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { validateProgram } from "../src/lib/meal/openui/validate";
import { picker } from "../src/lib/meal/elicitation";
import { eligible } from "../src/lib/meal/policy";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import type { StageAChange, StageAReply } from "../src/lib/meal/turn/schema";
import { serveTurn, type TurnResponse } from "../src/lib/meal/turn/serve";
import type { Meal, OpBody } from "../src/lib/meal/types";
import { DISH_BY_ID, MENU, isVeg, jainOk } from "../src/data/menu";
import { FAVOURITES } from "../src/data/menu-home";
import { padEnergy } from "../src/app/v4/_shell/useRecorder";

const g = { kind: "guest" } as const;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_elicitation");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
function start(m: Meal = freshMeal("7", "meal_elicitation")) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(m));
  setComposeMode("a+composer");
  welcome();
}
/** A table whose diet mix is already known, so DietMix never takes priority over the pickers. */
const knownDiet = (total = 4) => build(
  { kind: "party", total, source: g },
  { kind: "audience", audience: { id: "aud_veg", count: total / 2, relation: { kind: "partition", of: "aud_table" }, rules: ["veg"], source: g } },
  { kind: "audience", audience: { id: "aud_nonveg", count: total / 2, relation: { kind: "partition", of: "aud_table" }, rules: ["nonveg_ok"], source: g } },
);
const active = () => activeTurn(getMeal())!;
const program = () => active().program!;
const pendingKinds = () => getMeal().pending.map((q) => q.kind);
const constraint = (type: string) => getMeal().constraints.find((c) => c.type === type);
/** The one host-issued picker/choice action ending in `_<suffix>` on the current screen. */
function act(suffix: string) {
  const id = Object.keys(active().actionMap).find((k) => /^(edit_)?q_/.test(k) && k.endsWith(`_${suffix}`));
  assert.ok(id, `no action _${suffix} in ${Object.keys(active().actionMap)}`);
  return id;
}
const tapAct = (suffix: string, times = 1) => {
  for (let i = 0; i < times; i++) assert.ok(tap(act(suffix)).ok, suffix);
};
const labelOf = (suffix: string) => {
  const a = active().actionMap[act(suffix)];
  return "label" in a ? a.label : undefined;
};

const change = (c: Partial<StageAChange>): StageAChange => ({
  ref: "c1", op: "suggest", for: [], phrase: null, qty: null, unit: null, course: null, taste: null,
  ingredient: null, targetRef: null, constraintType: null, value: null, strength: null, dependsOn: [],
  evidence: "", ...c,
});
async function say(text: string, extra: Partial<StageAReply> = {}): Promise<TurnResponse> {
  __setPost(async ({ json }) => {
    const reply: StageAReply = {
      status: "ok", transcript: text, ack: null, partyTotal: null, audiences: [], changes: [],
      intents: [], unresolved: [], conflict: null, next: { focus: null, decision: null }, ...extra,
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
const suggest = (c: Partial<StageAChange> = {}) => ({ changes: [change({ evidence: "suggest", ...c })] });
const restrict = (constraintType: string, value: string, evidence: string) =>
  change({ ref: "c2", op: "restrict", constraintType: constraintType as never, value, evidence });

/** Catalogue medians exactly as elicitation.ts derives the tiers, recomputed from MENU. */
function median(course: string) {
  const prices = MENU.filter((d) => d.available && d.course === course).map((d) => d.price).sort((a, b) => a - b);
  return prices[Math.floor(prices.length / 2)];
}
const caps = () => {
  const light = median("snack");
  const proper = light + median("main");
  return [light, proper, proper + median("starter") + median("dessert")];
};

// ---------- triggers and skips ----------

test("vague spice with a known mix asks only SpiceLevel; confirming shows the cards", async () => {
  start(knownDiet());
  const r = await say("We want something spicy", suggest({ taste: "spicy", evidence: "we want something spicy" }));
  assert.deepEqual(r.questions.map((q) => q.kind), ["spice_level"]);
  assert.deepEqual(pendingKinds(), ["spice_level"]);
  assert.match(program(), /SpiceLevel\(/);
  assert.doesNotMatch(program(), /DishCard|DietMix/, "no cards until the level is picked");
  assert.equal(constraint("heat"), undefined, "no level is inferred before the guest picks one");
  assert.equal(getMeal().tasks.length, 0);
  tapAct("medium");
  tapAct("confirm");
  assert.equal(constraint("heat")?.value, "medium");
  assert.deepEqual(getMeal().tasks.filter((t) => t.status === "open").map((t) => t.audienceIds).sort(),
    [["aud_nonveg"], ["aud_veg"]], "the request itself is not dropped; each known side gets cards");
  assert.match(program(), /DishCard/);
});

test("vague spice with an unknown mix still asks only SpiceLevel, never DietMix", async () => {
  start();
  await say("We want something spicy", suggest({ taste: "spicy", evidence: "we want something spicy" }));
  assert.deepEqual(pendingKinds(), ["spice_level"], "no diet was mentioned, so no DietMix");
  assert.doesNotMatch(program(), /DietMix|DishCard/);
  assert.equal(getMeal().tasks.length, 0);
  tapAct("hot");
  tapAct("confirm");
  assert.equal(getMeal().tasks.filter((t) => t.status === "open").length, 1);
  assert.match(program(), /DishCard/);
});

test("a clear level skips the spice question: 'very spicy' and 'mild' write the heat cap directly", async () => {
  for (const [text, level] of [["We want something very spicy", "hot"], ["Something mild for us", "mild"]] as const) {
    start(knownDiet());
    const r = await say(text, {
      changes: [change({ taste: level === "hot" ? "spicy" : null, evidence: text }), restrict("heat", level, text)],
    });
    assert.equal(r.questions.some((q) => q.kind === "spice_level"), false, text);
    assert.equal(pendingKinds().includes("spice_level"), false, text);
    assert.equal(constraint("heat")?.value, level, text);
    assert.equal(getMeal().tasks.filter((t) => t.status === "open").length, 1, text);
  }
});

test("'cheap snacks for the table' with no headcount asks PartySize first, BudgetPicker queued behind it", async () => {
  start();
  const r = await say("Cheap snacks for the table", suggest({ course: "snack", evidence: "cheap snacks for the table" }));
  assert.deepEqual(r.questions.map((q) => q.kind), ["party_size", "budget_picker"]);
  assert.deepEqual(pendingKinds(), ["party_size", "budget_picker"]);
  assert.match(program(), /PartySize\(/);
  assert.doesNotMatch(program(), /BudgetPicker\(/, "price ranges wait for the headcount");
  // Answering the headcount surfaces the budget picker with tiers scaled to that party.
  tapAct("adults_inc"); // draft 5 adults; nothing written yet
  assert.equal(getMeal().party.total, null);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 5);
  assert.deepEqual(pendingKinds(), ["budget_picker"]);
  assert.match(program(), /BudgetPicker\(/);
  assert.equal(labelOf("tier_0"), `Light ₹0–₹${caps()[0]}`);
  tapAct("tier_2");
  tapAct("confirm");
  assert.equal(constraint("budget")?.value, caps()[2] * 5 * 100, "feast cap × 5 heads, in paise");
});

test("'cheap' with a known headcount asks only BudgetPicker; a known party skips PartySize", async () => {
  start(knownDiet());
  const r = await say("Cheap snacks for the table", suggest({ course: "snack", evidence: "cheap snacks" }));
  assert.deepEqual(r.questions.map((q) => q.kind), ["budget_picker"]);
  assert.match(program(), /BudgetPicker\(/);
  assert.doesNotMatch(program(), /PartySize\(/);

  start(build({ kind: "party", total: 2, source: g }));
  await say("Plan a round");
  assert.equal(pendingKinds().includes("party_size"), false, "known partyTotal is never re-asked");
});

test("an exact cap skips BudgetPicker: 'under 300 each' and 'under ₹300' write the budget directly", async () => {
  start(knownDiet());
  let r = await say("Snacks under 300 each", {
    changes: [change({ course: "snack", evidence: "snacks under 300 each" }), restrict("budget", "1200", "under 300 each")],
  });
  assert.equal(r.questions.some((q) => q.kind === "budget_picker"), false);
  assert.equal(constraint("budget")?.value, 300 * 4 * 100, "₹300 a head × 4, stored once for the table in paise");
  assert.equal(constraint("budget")?.subject, "meal");

  start(knownDiet());
  r = await say("Snacks under ₹300", {
    changes: [change({ course: "snack", evidence: "snacks under ₹300" }), restrict("budget", "300", "under ₹300")],
  });
  assert.equal(r.questions.some((q) => q.kind === "budget_picker"), false);
  assert.equal(constraint("budget")?.value, 300 * 100, "a table cap is not multiplied by heads");
});

// Typed "plan a round" asks PartySize with plan set, like home_plan, so confirming opens suggestions.
test("'plan a round' with no headcount asks PartySize; confirming opens the planning task", async () => {
  start();
  const r = await say("Plan a round");
  assert.deepEqual(r.questions.map((q) => q.kind), ["party_size"]);
  assert.match(program(), /PartySize\(/);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 4, "the preset draft is four adults");
  assert.equal(getMeal().tasks.filter((t) => t.status === "open").length, 1);
  assert.match(program(), /DishCard/);
});

test("'we're six, something spicy under 300 each': no DietMix, only SpiceLevel, then cards in budget", async () => {
  start();
  const r = await say("We're six, something spicy under 300 each", {
    partyTotal: 6,
    changes: [change({ taste: "spicy", evidence: "something spicy" }), restrict("budget", "1800", "under 300 each")],
  });
  assert.equal(getMeal().party.total, 6, "the stated headcount is never re-asked");
  assert.equal(constraint("budget")?.value, 300 * 6 * 100, "exact per-head cap, no BudgetPicker");
  assert.deepEqual(r.questions.map((q) => q.kind), ["spice_level"],
    "headcount and budget given, no diet mentioned: only the spice level is asked");
  assert.deepEqual(pendingKinds(), ["spice_level"]);
  assert.equal(getMeal().tasks.length, 0, "no suggestions before the level is picked");
  assert.doesNotMatch(program(), /DishCard|DietMix|PartySize|BudgetPicker/);
  assert.match(program(), /SpiceLevel\(/);

  tapAct("medium");
  tapAct("confirm");
  assert.equal(constraint("heat")?.value, "medium");
  const tasks = getMeal().tasks.filter((t) => t.status === "open");
  assert.deepEqual(tasks.map((t) => t.audienceIds), [["aud_table"]], "one table task, no invented split");
  assert.match(program(), /DishCard/);
  const shown = [...program().matchAll(/DishCard\([^,]+,\s*"([^"]+)"/g)].map((m) => DISH_BY_ID[m[1]]).filter(Boolean);
  assert.ok(shown.length > 0, "cards are shown");
  for (const d of shown) {
    assert.ok(d.price <= 300, `${d.name} ₹${d.price} is within ₹300 a head`);
    assert.ok(["none", "mild", "medium"].includes(d.spice), `${d.name} is ${d.spice}, within medium`);
  }
});

test("tapping Plan a round opens DietMix; pad ink follows the real mic level with a 0.6 fallback", () => {
  start();
  assert.ok(homeAction("home_plan").ok);
  assert.deepEqual(pendingKinds(), ["diet_mix"]);
  assert.match(program(), /DietMix\(/);
  assert.equal(padEnergy(null), 0.6, "no level available: fixed fallback");
  assert.equal(padEnergy(0), 0, "silence writes no ink");
  assert.ok(Math.abs(padEnergy(0.058) - 0.45) < 1e-9, "RMS scaled as Pad.tsx scaled it");
  assert.equal(padEnergy(1), 1, "clamped");
});

// ---------- each confirm writes the right op; Change and undo ----------

test("PartySize confirm writes party total plus a kids audience in one answer; Change and undo restore", async () => {
  start();
  await say("Plan a round");
  tapAct("kids_inc", 2);
  tapAct("adults_dec"); // draft: 3 adults, 2 kids — still only a draft
  assert.equal(getMeal().party.total, null);
  assert.equal(getMeal().audiences.some((a) => a.rules.includes("kids")), false);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 5);
  const kids = getMeal().audiences.find((a) => a.rules.includes("kids"));
  assert.equal(kids?.count, 2);
  assert.deepEqual(kids?.relation, { kind: "subset", of: ["aud_table"] });
  assert.deepEqual(pendingKinds(), []);
  // Change reopens the same question with the draft intact and the write taken back.
  assert.ok(tap("change_answer").ok);
  assert.equal(getMeal().party.total, null);
  assert.equal(getMeal().audiences.some((a) => a.rules.includes("kids")), false);
  assert.deepEqual(pendingKinds(), ["party_size"]);
  const payload = getMeal().pending[0].payload;
  assert.ok(payload.kind === "party_size" && payload.adults === 3 && payload.kids === 2);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 5);
  assert.ok(undo().ok);
  assert.equal(getMeal().party.total, null, "undo restores the prior state");
  assert.deepEqual(pendingKinds(), ["party_size"]);
});

test("SpiceLevel confirm writes the heat cap for the table; Change reopens, undo restores", async () => {
  start(knownDiet());
  await say("We want something spicy", suggest({ taste: "spicy", evidence: "spicy" }));
  tapAct("hot");
  assert.equal(constraint("heat"), undefined, "draft edits write nothing");
  tapAct("confirm");
  assert.equal(constraint("heat")?.value, "hot");
  assert.equal(constraint("heat")?.subject, "meal");
  assert.deepEqual(pendingKinds(), []);
  assert.ok(tap("change_answer").ok);
  assert.equal(constraint("heat"), undefined);
  assert.deepEqual(pendingKinds(), ["spice_level"]);
  tapAct("mild");
  tapAct("confirm");
  assert.equal(constraint("heat")?.value, "mild");
  assert.ok(undo().ok);
  assert.equal(constraint("heat"), undefined);
  assert.deepEqual(pendingKinds(), ["spice_level"]);
});

test("SpiceLevel confirm can scope the cap to a named audience only", async () => {
  start(build(
    { kind: "party", total: 4, source: g },
    { kind: "audience", audience: { id: "kids", count: 2, rules: ["kids"], source: g, relation: { kind: "subset", of: ["aud_table"] } } },
  ));
  await say("Not too spicy for the kids", suggest({ for: ["kids"], evidence: "not too spicy for the kids" }));
  assert.deepEqual(pendingKinds(), ["spice_level"]);
  tapAct("none");
  tapAct("confirm");
  assert.equal(constraint("heat")?.value, "none");
  assert.deepEqual(constraint("heat")?.subject, { audienceId: "kids" });
});

test("BudgetPicker confirm stores tier cap × party in paise in both modes; Change and undo restore", async () => {
  for (const mode of ["head", "table"] as const) {
    start(build({ kind: "party", total: 3, source: g }));
    await say("Something cheap");
    assert.deepEqual(pendingKinds(), ["budget_picker"]);
    if (mode === "table") tapAct("table");
    tapAct("tier_1");
    assert.equal(constraint("budget"), undefined, "draft edits write nothing");
    tapAct("confirm");
    assert.equal(constraint("budget")?.value, caps()[1] * 3 * 100, `${mode} mode still stores the whole-table cap`);
    assert.equal(constraint("budget")?.subject, "meal");
    assert.deepEqual(pendingKinds(), []);
    assert.ok(tap("change_answer").ok, mode);
    assert.equal(constraint("budget"), undefined, mode);
    assert.deepEqual(pendingKinds(), ["budget_picker"], mode);
    tapAct("confirm");
    assert.equal(constraint("budget")?.value, caps()[1] * 3 * 100, mode);
    assert.ok(undo().ok, mode);
    assert.equal(constraint("budget"), undefined, mode);
    assert.deepEqual(pendingKinds(), ["budget_picker"], mode);
  }
});

test("ChoiceChips single: one tap answers, a stale re-tap is refused, undo reopens the question", async () => {
  start();
  await say("We want tikka", { changes: [change({ op: "order", phrase: "tikka", qty: 1, evidence: "tikka" })] });
  assert.deepEqual(pendingKinds(), ["which_dish"]);
  assert.match(program(), /ChoiceChips\(/);
  const first = act("0");
  assert.equal(labelOf("0"), DISH_BY_ID["paneer-tikka"].name);
  assert.ok(tap(first).ok);
  assert.deepEqual(getMeal().lines.map((l) => [l.dishId, l.qty]), [["paneer-tikka", 1]]);
  assert.deepEqual(pendingKinds(), []);
  const stale = tap(first);
  assert.equal(stale.ok, false, "the answered chip is no longer on screen");
  assert.equal(stale.problem, "stale");
  assert.equal(getMeal().lines.length, 1, "a stale tap writes nothing");
  assert.ok(undo().ok);
  assert.equal(getMeal().lines.length, 0);
  assert.deepEqual(pendingKinds(), ["which_dish"]);
});

test("ChoiceChips multi: toggles apply together only on Done; Change/undo restore both tasks", async () => {
  start(build(
    { kind: "party", total: 4, source: g },
    { kind: "openTask", task: { id: "task_a", audienceIds: ["aud_table"], purpose: "suggest", course: "starter", prefs: {}, status: "open", shown: ["veg-crispy"], rejected: [], page: 0, visible: { page: 0, ids: ["veg-crispy"] } } },
    { kind: "openTask", task: { id: "task_b", audienceIds: ["aud_table"], purpose: "suggest", course: "main", prefs: {}, status: "open", shown: ["dal-tadka"], rejected: [], page: 0, visible: { page: 0, ids: ["dal-tadka"] } } },
  ));
  await say("Neither of those", { changes: [change({ op: "neither", evidence: "neither of those" })] });
  assert.deepEqual(pendingKinds(), ["which_task"]);
  assert.equal(Object.keys(active().actionMap).some((k) => k.endsWith("_confirm")), false, "no Done until something is picked");
  tapAct("0");
  tapAct("1");
  assert.deepEqual(getMeal().tasks.map((t) => t.rejected), [[], []], "toggles alone reject nothing");
  tapAct("0"); // toggle the first back off, then on again: selection is a draft
  tapAct("0");
  tapAct("confirm");
  assert.deepEqual(
    getMeal().tasks.map((t) => [t.id, t.rejected]),
    [["task_a", ["veg-crispy"]], ["task_b", ["dal-tadka"]]],
    "Done applies the whole selection in one answer",
  );
  assert.deepEqual(pendingKinds(), []);
  assert.ok(tap("change_answer").ok);
  assert.deepEqual(getMeal().tasks.map((t) => t.rejected), [[], []], "Change takes the whole answer back");
  assert.deepEqual(pendingKinds(), ["which_task"]);
  tapAct("confirm");
  assert.deepEqual(getMeal().tasks.map((t) => t.rejected), [["veg-crispy"], ["dal-tadka"]]);
  assert.ok(undo().ok);
  assert.deepEqual(getMeal().tasks.map((t) => t.rejected), [[], []]);
  assert.deepEqual(pendingKinds(), ["which_task"]);
});

test("Change only reopens the latest answer; an older confirm is not changeable from the new screen", async () => {
  start(build({ kind: "party", total: 3, source: g }));
  await say("Something cheap");
  const budgetConfirm = act("confirm");
  tapAct("confirm");
  assert.equal(constraint("budget")?.value, caps()[0] * 3 * 100);
  // A newer turn moves on; the old confirm id is stale and change_answer is gone with its turn.
  await say("We want something spicy", suggest({ taste: "spicy", evidence: "spicy" }));
  assert.equal(tap(budgetConfirm).ok, false);
  assert.equal(tap("change_answer").ok, false, "only the latest answer on its own turn carries Change");
  assert.equal(constraint("budget")?.value, caps()[0] * 3 * 100, "the budget answer stands");
});

// ---------- budget tiers from catalogue medians ----------

test("budget tiers are catalogue medians: labels and caps in head and table mode", () => {
  const [light, proper, feast] = caps();
  assert.ok(light > 0 && proper > light && feast > proper, "tiers rise with each added course");
  const meal = build({ kind: "party", total: 4, source: g });
  const names = ["Light", "Proper meal", "Feast"];
  for (const mode of ["head", "table"] as const) {
    const scale = mode === "head" ? 1 : 4;
    for (const tier of [0, 1, 2] as const) {
      const { fact, options } = picker(meal, { id: "q1", kind: "budget_picker", mode, tier }, "q_q1", g);
      const labels = Object.fromEntries(options.map(([id, a]) => [id, "label" in a ? a.label : ""]));
      assert.equal(fact.mode, mode);
      assert.equal(fact.state, ["light", "proper-meal", "feast"][tier]);
      for (const t of [0, 1, 2] as const) {
        const low = t ? caps()[t - 1] * scale + 1 : 0;
        assert.equal(labels[`edit_q_q1_tier_${t}`], `${names[t]} ₹${low}–₹${caps()[t] * scale}`, `${mode} tier ${t}`);
      }
      assert.equal(labels["q_q1_confirm"], `${names[tier]} · up to ₹${caps()[tier] * 4} total`,
        "confirm always names the whole-table upper bound");
      assert.deepEqual(fact.selected, [`edit_q_q1_${mode}`, `edit_q_q1_tier_${tier}`]);
    }
  }
  // Per-head arithmetic: the stored cap divided by heads is exactly the tier cap.
  const { options } = picker(meal, { id: "q1", kind: "budget_picker", mode: "head", tier: 2 }, "q_q1", g);
  const confirm = options.find(([id]) => id === "q_q1_confirm")![1];
  assert.ok(confirm.kind === "op" && confirm.op.kind === "constraint");
  assert.equal(Number((confirm.op as { constraint: { value: number } }).constraint.value) / 100 / 4, feast);
});

test("BudgetPicker without a headcount offers no tiers and no confirm, only mode edits and Skip", () => {
  const { fact, options } = picker(freshMeal("7", "meal_x"), { id: "q1", kind: "budget_picker", mode: "head", tier: 0 }, "q_q1", g);
  assert.match(fact.prompt, /how many are eating/);
  assert.deepEqual(options.map(([id]) => id), ["edit_q_q1_head", "edit_q_q1_table", "q_q1_skip"]);
});

// ---------- boundary counts ----------

test("PartySize boundaries: adults min 1, kids min 0, total cap 60, state names at 2 and 10+", () => {
  const meal = freshMeal("7", "meal_x");
  const ids = (adults: number, kids: number) => {
    const { fact, options } = picker(meal, { id: "q1", kind: "party_size", adults, kids }, "q_q1", g);
    return { fact, ids: options.map(([id]) => id), labels: options.map(([, a]) => ("label" in a ? a.label : "")) };
  };
  let r = ids(1, 0);
  assert.equal(r.fact.state, "default");
  assert.deepEqual(r.ids, ["edit_q_q1_adults_inc", "edit_q_q1_kids_inc", "q_q1_confirm"], "no dec below the minimums");
  assert.equal(r.labels.at(-1), "Table of 1");
  r = ids(2, 0);
  assert.equal(r.fact.state, "table-for-two");
  r = ids(9, 0);
  assert.equal(r.fact.state, "default");
  r = ids(9, 1);
  assert.equal(r.fact.state, "big-group", "10 total is a big group, kids included");
  assert.equal(r.labels.at(-1), "Table of 10 including 1 kid");
  r = ids(59, 1);
  assert.equal(r.fact.state, "big-group");
  assert.deepEqual(r.ids, ["edit_q_q1_adults_dec", "edit_q_q1_kids_dec", "q_q1_confirm"], "no inc past the 60 cap");
  assert.equal(r.labels.at(-1), "Table of 60 including 1 kid");
  r = ids(1, 9);
  assert.ok(!r.ids.includes("edit_q_q1_adults_dec"), "adults never drop below 1 even with kids present");
  assert.equal(r.labels.at(-1), "Table of 10 including 9 kids");
});

test("PartySize draft edits clamp through dispatch: dec at 1 adult is not issued, inc stops at 60", async () => {
  start();
  await say("Plan a round");
  tapAct("adults_dec", 3); // 4 -> 1
  assert.equal(Object.keys(active().actionMap).some((k) => k.endsWith("_adults_dec")), false);
  assert.equal(tap("edit_stale_adults_dec").ok, false);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 1);
});

// ---------- stale taps and invalid / reordered OpenUI options ----------

test("validateProgram rejects forged, dropped and reordered question options", async () => {
  start(build({ kind: "party", total: 3, source: g }));
  await say("Something cheap");
  const view = buildView({ meal: getMeal(), turnId: active().turnId, newLineId: (k) => `ln_${k}` });
  const composed = compose(view.brief);
  assert.equal(validateProgram(composed, view.brief).ok, true, composed);
  const question = view.brief.questions[0];
  assert.equal(question.component, "BudgetPicker");
  const [first, second] = question.options;
  // Forged option id.
  assert.equal(validateProgram(composed.replace(first, "edit_q_forged_head"), view.brief).ok, false);
  // Dropped option (the confirm).
  const confirm = question.options.at(-1)!;
  assert.equal(validateProgram(composed.replace(`, "${confirm}"`, ""), view.brief).ok, false);
  // Reordered options: order is host-issued and checked exactly.
  const swapped = composed.replace(`"${first}", "${second}"`, `"${second}", "${first}"`);
  assert.notEqual(swapped, composed);
  assert.equal(validateProgram(swapped, view.brief).ok, false);
  // Wrong component for the question.
  assert.equal(validateProgram(composed.replace("BudgetPicker(", "ChoiceChips("), view.brief).ok, false);
  // The whole question left off the screen.
  const dropped = composed
    .replace(/\na_q_\S+ = BudgetPicker\([^\n]*/, "")
    .replace(/\[a_q_\S+\]/, "[]");
  assert.doesNotMatch(dropped, /BudgetPicker/);
  assert.equal(validateProgram(dropped, view.brief).ok, false);
});

test("stale taps write nothing: a queued question's confirm and an answered confirm are not live", async () => {
  start();
  await say("Cheap snacks for the table", suggest({ course: "snack", evidence: "cheap snacks" }));
  // BudgetPicker is queued behind PartySize: its confirm id exists in the pending payload's
  // namespace but was never issued on this screen, so tapping it is stale.
  const budget = getMeal().pending.find((q) => q.kind === "budget_picker")!;
  const queued = tap(`q_${budget.id}_confirm`);
  assert.equal(queued.ok, false);
  assert.equal(queued.problem, "stale");
  assert.equal(constraint("budget"), undefined);
  assert.equal(getMeal().party.total, null);
  // Answer PartySize, move to a newer turn, then re-tap the old confirm: also stale.
  const partyConfirm = act("confirm");
  tapAct("confirm");
  assert.equal(getMeal().party.total, 4);
  await say("We want paneer tikka", { changes: [change({ op: "order", phrase: "paneer tikka", qty: 1, evidence: "paneer tikka" })] });
  const stale = tap(partyConfirm);
  assert.equal(stale.ok, false);
  assert.equal(stale.problem, "stale");
  assert.equal(getMeal().party.total, 4, "the old screen cannot answer again");
});

// ---------- refresh / mid-meal reload ----------

test("a pending question and its draft survive a reload and can still be answered", async () => {
  start();
  await say("Plan a round");
  tapAct("kids_inc");
  tapAct("adults_inc"); // draft 5 adults, 1 kid
  const pendingBefore = structuredClone(getMeal().pending);
  __resetMealStore(); // as after a refresh: storage is left as it is
  const reloaded = hydrateMeal("7");
  welcome();
  assert.deepEqual(reloaded.pending, pendingBefore);
  assert.match(program(), /PartySize\(/);
  tapAct("confirm");
  assert.equal(getMeal().party.total, 6);
  assert.equal(getMeal().audiences.find((a) => a.rules.includes("kids"))?.count, 1);
});

test("a confirmed answer and its Change survive a reload mid-meal", async () => {
  start(build({ kind: "party", total: 3, source: g }));
  await say("Something cheap");
  tapAct("tier_1");
  tapAct("confirm");
  assert.equal(constraint("budget")?.value, caps()[1] * 3 * 100);
  __resetMealStore();
  hydrateMeal("7");
  welcome();
  assert.equal(constraint("budget")?.value, caps()[1] * 3 * 100);
  assert.match(program(), /BudgetPicker\("confirmed", \["change_answer"\]\)/);
  assert.ok(tap("change_answer").ok);
  assert.equal(constraint("budget"), undefined);
  assert.deepEqual(pendingKinds(), ["budget_picker"]);
});

// ---------- home filters combine (predicate level: MenuHome state is component-local) ----------

// MenuHome.tsx keeps `active` in useState and there is no DOM/interaction harness in this suite
// (render.test.tsx is renderToStaticMarkup only), so the intersection is checked with the exact
// predicates the component uses, over the same eligible() base it filters from.
const homeFilters = [
  { id: "veg", matches: isVeg },
  { id: "jain", matches: jainOk },
  { id: "mild", matches: (d: (typeof MENU)[number]) => d.spice === "none" || d.spice === "mild" },
  { id: "under_200", matches: (d: (typeof MENU)[number]) => d.price < 200 },
];
const homeMatches = (meal: Meal, activeIds: string[]) =>
  MENU.filter((d) => eligible(d, [], meal, { purpose: "suggest" }).ok &&
    homeFilters.every((f) => !activeIds.includes(f.id) || f.matches(d)));

test("home filters intersect: each added filter only narrows, all four together match the predicate intersection", () => {
  const meal = freshMeal("7", "meal_filters");
  const base = homeMatches(meal, []);
  assert.ok(base.length > 0 && base.length < MENU.length, "the base is eligible dishes, not the whole catalogue");
  assert.ok(base.every((d) => d.available && !d.alcohol));
  let previous = base;
  for (const f of homeFilters) {
    const narrowed = homeMatches(meal, [f.id]);
    assert.ok(narrowed.length < base.length, `${f.id} narrows`);
    assert.ok(narrowed.every((d) => base.includes(d) && f.matches(d)), f.id);
    previous = narrowed;
  }
  void previous;
  const all = homeMatches(meal, homeFilters.map((f) => f.id));
  assert.deepEqual(
    all.map((d) => d.id),
    base.filter((d) => isVeg(d) && jainOk(d) && (d.spice === "none" || d.spice === "mild") && d.price < 200).map((d) => d.id),
  );
  assert.ok(all.length > 0 && all.length < homeMatches(meal, ["jain"]).length);
  // Order of toggling does not matter.
  assert.deepEqual(
    homeMatches(meal, ["under_200", "mild", "jain", "veg"]).map((d) => d.id),
    all.map((d) => d.id),
  );
});

test("home Jain filter is strict: jain=yes only, never on-request; veg and mild predicates are exact", () => {
  const meal = freshMeal("7", "meal_filters");
  const jain = homeMatches(meal, ["jain"]);
  assert.ok(jain.length > 0);
  assert.ok(jain.every((d) => d.veg === "yes" && d.jain === "yes"));
  const onRequest = MENU.filter((d) => d.jain === "on_request");
  assert.ok(onRequest.length > 0, "the catalogue really has on-request dishes to exclude");
  assert.ok(onRequest.every((d) => !jain.includes(d)), "on-request is never offered as Jain");
  assert.ok(homeMatches(meal, ["veg"]).every((d) => d.veg === "yes"));
  const mild = homeMatches(meal, ["mild"]);
  assert.ok(mild.every((d) => d.spice === "none" || d.spice === "mild"));
  assert.ok(mild.some((d) => d.spice === "none") && mild.some((d) => d.spice === "mild"));
  assert.ok(!mild.some((d) => d.spice === "medium" || d.spice === "hot"));
});

test("home Under ₹200 is strict: ₹200 itself is excluded", () => {
  const meal = freshMeal("7", "meal_filters");
  const under = homeMatches(meal, ["under_200"]);
  assert.ok(under.every((d) => d.price < 200));
  // No catalogue dish sits exactly on ₹200 today, so check the boundary dish by dish around it.
  const atOrOver = MENU.filter((d) => d.price >= 200);
  assert.ok(atOrOver.length > 0 && atOrOver.every((d) => !under.includes(d)));
  const justUnder = MENU.filter((d) => d.price < 200 && eligible(d, [], meal, { purpose: "suggest" }).ok);
  assert.deepEqual(under.map((d) => d.id), justUnder.map((d) => d.id));
  assert.ok(under.some((d) => d.price >= 190), "dishes just under the boundary stay in");
});

test("home filters respect meal eligibility: a Jain table and a peanut allergy narrow the base first", () => {
  const jainTable = build(
    { kind: "party", total: 2, source: g },
    { kind: "audience", audience: { id: "aud_table", count: 2, relation: { kind: "root" }, rules: ["veg", "jain"], source: g } },
  );
  assert.ok(homeMatches(jainTable, []).every((d) => jainOk(d)), "even with no filter tapped, only Jain dishes show");
  assert.deepEqual(homeMatches(jainTable, ["veg"]).map((d) => d.id), homeMatches(jainTable, []).map((d) => d.id));
  const peanut = build({
    kind: "constraint",
    constraint: { id: "con_a", type: "allergy", subject: "meal", value: "peanut", strength: "restriction", confirmed: true, source: g },
  });
  assert.ok(homeMatches(peanut, []).every((d) => !d.allergens.includes("peanut")));
});

// ---------- favourite steppers ----------

test("favourite steppers stage through dispatch: dahi-batata-puri maps to dahi-puri, qty steps, dec to zero removes", () => {
  start();
  assert.deepEqual(FAVOURITES.map((f) => f.key), ["vada-pav", "sev-puri", "dahi-batata-puri", "pav-bhaji"]);
  assert.equal(FAVOURITES.find((f) => f.key === "dahi-batata-puri")?.dishId, "dahi-puri");
  assert.ok(homeAction("home_dahi-batata-puri_inc").ok);
  assert.deepEqual(getMeal().lines.map((l) => [l.dishId, l.qty, l.audienceIds]), [["dahi-puri", 1, ["aud_table"]]]);
  assert.equal(favouriteLine(getMeal(), "dahi-puri")?.qty, 1);
  assert.ok(homeAction("home_dahi-batata-puri_inc").ok);
  assert.equal(favouriteLine(getMeal(), "dahi-puri")?.qty, 2);
  assert.equal(getMeal().lines.length, 1, "stepping edits the same line, never a second one");
  assert.ok(homeAction("home_dahi-batata-puri_dec").ok);
  assert.equal(favouriteLine(getMeal(), "dahi-puri")?.qty, 1);
  assert.ok(homeAction("home_dahi-batata-puri_dec").ok);
  assert.equal(getMeal().lines.length, 0, "dec to zero removes the line");
  assert.equal(favouriteLine(getMeal(), "dahi-puri"), undefined);
  const stale = homeAction("home_dahi-batata-puri_dec");
  assert.equal(stale.ok, false, "dec with nothing staged is stale, not a negative quantity");
  assert.equal(homeAction("home_not-a-favourite_inc").ok, false);
  assert.ok(undo().ok, "stepper writes are ordinary undoable ops");
  assert.equal(favouriteLine(getMeal(), "dahi-puri")?.qty, 1);
});

test("every favourite stepper stages its catalogue dish at the catalogue price", () => {
  start();
  for (const { key, dishId } of FAVOURITES) {
    assert.ok(homeAction(`home_${key}_inc`).ok, key);
    const line = favouriteLine(getMeal(), dishId);
    assert.equal(line?.dishId, dishId, key);
    assert.equal(line?.pricePaise, DISH_BY_ID[dishId].price * 100, key);
  }
  assert.equal(getMeal().lines.length, FAVOURITES.length);
});

test("favourite steppers respect eligibility: a Jain table and a peanut allergy block the tap", () => {
  start(build(
    { kind: "party", total: 2, source: g },
    { kind: "audience", audience: { id: "aud_table", count: 2, relation: { kind: "root" }, rules: ["veg", "jain"], source: g } },
  ));
  const jainBlock = homeAction("home_sev-puri_inc"); // sev-puri is Jain on request only
  assert.equal(jainBlock.ok, false);
  assert.equal(jainBlock.problem, "diet");
  assert.equal(getMeal().lines.length, 0, "nothing is staged for a group it does not suit");

  start(build({
    kind: "constraint",
    constraint: { id: "con_a", type: "allergy", subject: "meal", value: "peanut", strength: "restriction", confirmed: true, source: g },
  }));
  const allergyBlock = homeAction("home_vada-pav_inc"); // vada-pav carries peanut
  assert.equal(allergyBlock.ok, false);
  assert.equal(allergyBlock.problem, "allergy");
  assert.equal(getMeal().lines.length, 0);
  assert.equal(getMeal().holds.length, 0, "a blocked tap raises no hold");
});
