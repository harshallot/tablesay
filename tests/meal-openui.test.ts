// Phase 3: the tablesay@2 registry, the validator and the composer.
import "./setup";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { __setPost, __setPostB, addFromMenu, removeLine, send, staffAction, setQty, step, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import { modelBrief, spliceHost } from "../src/lib/meal/openui/modelbrief";
import { ModelBrief } from "../src/lib/meal/turn/stageb";
import { buildView } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { lintText, validateProgram } from "../src/lib/meal/openui/validate";
import { tablesayServerLibrary } from "../src/lib/meal/openui/schema";
import { tablesayLibrary } from "../src/lib/meal/openui/registry";
import { DISH_BY_ID } from "../src/data/menu";
import { candidates } from "../src/lib/meal/project";
import { matchScore } from "../src/lib/meal/policy";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import type { Meal, OpBody } from "../src/lib/meal/types";

const g = { kind: "guest" } as const;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_ui");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
const part = (id: string, count: number, rules: string[]): OpBody => ({ kind: "audience", audience: { id, count, relation: { kind: "partition", of: "aud_table" }, rules: rules as never, source: g } });
const task = (id: string, aud: string, course = "starter"): OpBody => ({ kind: "openTask", task: { id, audienceIds: [aud], purpose: "suggest", course, prefs: {}, status: "open", shown: [], rejected: [], page: 0 } });
const six = () => build({ kind: "party", total: 6, source: g }, part("aud_jain", 2, ["veg", "jain"]), part("aud_vegan", 2, ["veg", "vegan"]), part("aud_rest", 2, ["nonveg_ok"]), task("task_jain", "aud_jain"), task("task_vegan", "aud_vegan"));
const view = (m: Meal, extra = {}) => buildView({ meal: m, turnId: "turn_1", newLineId: (k) => `ln_${k}`, ...extra });

// ---------- registry ----------

function snapshot(name: string, value: string) {
  const f = `tests/fixtures/v4/registry/${name}`;
  if (!existsSync(f) || process.env.UPDATE_SNAPSHOTS === "1") writeFileSync(f, value);
  assert.equal(value, readFileSync(f, "utf8"), `${name} changed: bump REGISTRY_VERSION and update the snapshot`);
}
test("registry: library.prompt() and library.toJSONSchema() match their snapshots, on the phone and the server", () => {
  snapshot("prompt.txt", tablesayServerLibrary.prompt());
  snapshot("schema.json", JSON.stringify(tablesayServerLibrary.toJSONSchema(), null, 1));
  assert.equal(JSON.stringify(tablesayLibrary.toJSONSchema()), JSON.stringify(tablesayServerLibrary.toJSONSchema()), "the phone's library has the server's signatures");
  assert.deepEqual(Object.keys(tablesayLibrary.components).sort(), ["BudgetPicker", "ChoiceChips", "DietMix", "DishCard", "DishCompare", "DishExplainer", "OpenTasks", "OrderTray", "PartySize", "SpiceLevel", "StatusNotice", "Turn", "WaiterVoice"]);
});

// ---------- composer ----------

test("composer: newest task gets cards by default and the rest get summary actions", () => {
  const v = view(six());
  const p = compose(v.brief);
  assert.equal(validateProgram(p, v.brief).ok, true);
  assert.equal(v.brief.focus, "task_vegan");
  assert.match(p, /OpenTasks\(.*Jain starters · 3 ideas.*@Do\("f_task_jain"\)/);
  assert.doesNotMatch(p, /t_task_jain = DietMix/);
  assert.match(p, /t_task_vegan = DietMix\("task_vegan"/);
  assert.equal(v.brief.tasks[1].visible.length, 3);
  assert.deepEqual(v.brief.tasks[0].visible, []);
  assert.equal(v.brief.tasks[0].collapsed, true);
  assert.equal(v.taskWrites.length, 1);
  assert.ok(!Object.keys(v.actionMap).some((k) => k.startsWith("c_task_jain")));
  // Every card's dish suits its task's group.
  for (const t of v.brief.tasks) for (const d of t.visible) assert.ok(t.eligible.includes(d));
});

test("composer: a hold comes first; a compare shows exactly the two asked for; a question becomes chips", () => {
  const m = build(
    { kind: "party", total: 4, source: g },
    { kind: "constraint", constraint: { id: "c_nut", subject: "meal", type: "allergy", value: "peanut", strength: "restriction", confirmed: false, source: g } },
    task("task_t", "aud_table"),
  );
  const v0 = view(m);
  const two = v0.brief.tasks[0].visible.slice(0, 2);
  const v = view({ ...m, tasks: m.tasks.map((t) => ({ ...t, visible: { page: 0, ids: v0.brief.tasks[0].visible } })) }, {
    compare: { taskId: "task_t", dishIds: two },
    response: { status: "ok", changes: [], intents: [], questions: [{ id: "q1", kind: "which_dish", phrase: "paneer", options: ["paneer-tikka", "malai-paneer-tikka"], qty: 1, audienceIds: [] }] },
  });
  const p = compose(v.brief);
  assert.equal(validateProgram(p, v.brief).ok, true, p);
  const root = p.split("\n")[0];
  if (m.holds.length) assert.match(root, /\[h_/);
  assert.match(p, /DishCompare\("task_t", \[/);
  assert.match(p, /ChoiceChips\("q_q1", \["q_q1_0", "q_q1_1"\]\)/);
});

test("composer: when choices run out it says so and offers the menu, never a repeat", () => {
  let m = six();
  const v1 = view(m);
  const t = v1.brief.tasks.find((x) => x.taskId === "task_vegan")!;
  const pool = t.eligible;
  m = { ...m, tasks: m.tasks.map((x) => (x.id === "task_vegan" ? { ...x, rejected: pool.slice(0, -0 || pool.length), page: 3 } : x)) };
  const v = view(m);
  const vt = v.brief.tasks.find((x) => x.taskId === "task_vegan")!;
  assert.equal(vt.pending, true);
  assert.ok(v.brief.notes.some((n) => n.reason === "ran_out"));
  assert.ok(Object.values(v.actionMap).some((a) => a.kind === "shell" && a.control === "menu"));
  assert.equal(validateProgram(compose(v.brief), v.brief).ok, true);
});

test("composer: every template waiter line passes the text lint", () => {
  const lines = new Set<string>();
  const m = six();
  for (const did of [null, "added", "noted", "removed", "browsed", "declined", "deferred", "undid", "saved"] as const) lines.add(view(m, { did }).brief.line);
  for (const status of ["ok", "unclear", "no_speech", "error"] as const) lines.add(view(m, { response: { status, changes: [], intents: [], questions: [] } }).brief.line);
  lines.add(view(freshMeal("7", "x")).brief.line);
  for (const l of lines) assert.equal(lintText(l), true, l);
});

// ---------- validator ----------

test("validator: rejects whole any program that breaks a rule", () => {
  const v = view(six());
  const good = compose(v.brief);
  const ok = (src: string) => validateProgram(src, v.brief);
  assert.equal(ok(good).ok, true);
  const swap = (a: string, b: string) => good.replace(a, b);
  const cases: [string, string][] = [
    ["empty", ""],
    ["unknown dish", swap(`"kothimbir-vadi", "compact"`, `"made-up-dish", "compact"`)],
    ["wrong-audience dish", swap(`DishCard("task_vegan", "kothimbir-vadi"`, `DishCard("task_vegan", "jain-paneer-tikka"`)],
    ["made-up action", swap(`@Do("c_task_vegan_kothimbir_vadi")`, `@Do("c_free_dessert")`)],
    ["another action step", swap(`@Do("c_task_vegan_kothimbir_vadi")`, `@ToAssistant("hi")`)],
    ["full-size cards in a three-card task", good.replaceAll('"compact"', '"full"')],
    ["wrong chip label", swap("Jain starters", "Vegan starters")],
    ["wrong chip target", swap(`@Do("f_task_jain")`, `@Do("x_task_vegan")`)],
    ["fabricated chip", swap("f_task_jain", "f_unknown")],
    ["extra chip argument", swap(`@Do("f_task_jain")`, `@Do("f_task_jain", "x_task_vegan")`)],
    ["duplicate chip row", swap("[open_tasks, ", "[open_tasks, open_tasks, ")],
    ["missing chips", good.split("\n").filter((s) => !s.startsWith("open_tasks =")).join("\n").replace("open_tasks, ", "")],
    ["duplicate task", swap("t_task_vegan]", "t_task_vegan, t_task_vegan]")],
    ["$state", `$count = 0\n${good}`],
    ["Query", `${good}\nq = Query("menu", {})`],
    ["partial program", good.split("\n").slice(0, 3).join("\n")],
    ["unknown component", swap(`DietMix("task_vegan"`, `Banner("task_vegan"`)],
    ["prices in text", swap(`Turn("Here are some ideas for each of you."`, `Turn("Only ₹200 each!"`)],
    ["claims in text", swap(`Turn("Here are some ideas for each of you."`, `Turn("These are nut-free and safe."`)],
    ["a task left out", good.replace(", t_task_vegan]", "]")],
    ["a statement renamed", good.replaceAll("t_task_vegan", "vegan_section")],
    ["a ternary root", `root = $x ? Turn("a", []) : Turn("b", [])\n$x = true`],
  ];
  for (const [name, src] of cases) {
    const r = ok(src);
    assert.equal(r.ok, false, `${name} was accepted`);
  }
});

test("validator: at least two different valid compositions come from the same components", () => {
  const v = view(six());
  const a = compose(v.brief);
  // A model may order sections differently and use full cards for fewer dishes; both are valid.
  const lines = a.split("\n");
  const b = [lines[0].replace("[open_tasks, t_task_vegan]", "[t_task_vegan, open_tasks]"), ...lines.slice(1)].join("\n");
  assert.notEqual(a, b);
  assert.equal(validateProgram(a, v.brief).ok, true);
  assert.equal(validateProgram(b, v.brief).ok, true);
});

function pending(id: string, createdAt: number, dishId: string): OpBody {
  const line = { lineId: `ln_${id}`, dishId, qty: 2, audienceIds: [] };
  return { kind: "askPending", question: {
    id, askedTurnId: "earlier", createdAt, kind: "which_audience",
    payload: { id, kind: "which_audience", dishId, phrase: dishId, qty: 2, options: ["other"],
      line: { id, op: { kind: "stage", roundId: "r", source: g, lines: [line] }, refs: [dishId], dependsOn: [], evidence: "" } },
  } };
}
const busy = () => build(
  part("vegan", 2, ["vegan"]), part("other", 2, []),
  task("starter", "vegan"), task("main", "other", "main"), task("drink", "other", "drink"),
  pending("later", 20, "chaas"), pending("first", 10, "paneer-tikka"),
);
function start(m: Meal) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(m));
  welcome();
}
const active = () => activeTurn(getMeal())!;

test("D8: three tasks and two questions show one full task, the oldest question and one summary row", () => {
  const m = busy();
  const v = view(m);
  const p = compose(v.brief);
  assert.equal(v.brief.focus, "drink");
  assert.equal(v.brief.tasks.filter((t) => t.collapsed).length, 2);
  assert.equal(p.match(/(?:DietMix|DishCompare)\(/g)?.length, 1);
  assert.equal(p.match(/ChoiceChips\(/g)?.length, 1);
  assert.equal(p.match(/OpenTasks\(/g)?.length, 1);
  assert.equal(v.brief.questions[0].id, "q_first");
  assert.deepEqual(v.brief.openTasks.map((x) => x.label), ["Who are the 2 masala chaas for?", "Vegan starters · 3 ideas", "Mains for the other two · 3 ideas"]);
  assert.ok(validateProgram(p, v.brief).ok, p);
  const model = ModelBrief.parse(modelBrief(v.brief, m));
  assert.deepEqual(model.tasks.map((t) => t.taskId), ["drink"]);
  assert.deepEqual(model.question, v.brief.questions[0]);
  assert.deepEqual(Object.keys(model).sort(), ["compare", "dietMix", "explain", "notOnMenu", "question", "tasks"]);
  assert.ok(model.tasks[0].offer.length);
  for (const dish of model.tasks[0].offer) assert.deepEqual(Object.keys(dish).sort(), ["card", "choose", "dishId"]);
  assert.doesNotMatch(JSON.stringify(model), /q_later|Vegan starters|Mains for the other two/);
  const spliced = spliceHost(p, v.brief)!;
  assert.ok(validateProgram(spliced, v.brief).ok, spliced);
  assert.ok(!validateProgram(spliceHost(p.replace("Vegan starters", "Made up"), v.brief)!, v.brief).ok);
});

test("D8: tapping task and question summaries changes focus locally without answering or spending Undo", () => {
  let calls = 0;
  __setPost(async () => { calls++; return { error: "unexpected" }; });
  __setPostB(async () => { calls++; return { program: null, ms: 0 }; });
  try {
    start(busy());
    const before = getMeal();
    const id = active().turnId;
    assert.ok(tap("f_starter").ok);
    assert.equal(active().focus, "starter");
    assert.match(active().program!, /DietMix\("starter"/);
    assert.ok(!tap("f_starter").ok);
    assert.ok(tap("fq_q_later").ok);
    assert.match(active().program!, /ChoiceChips\("q_later"/);
    assert.equal(active().focus, "starter");
    assert.equal(active().turnId, id);
    assert.deepEqual(getMeal().pending, before.pending);
    assert.deepEqual(getMeal().undo, before.undo);
    assert.ok(!tap("q_first_0").ok);
    assert.ok(tap("q_later_0").ok);
    assert.match(active().program!, /ChoiceChips\("q_first"/);
    assert.equal(getMeal().lines[0].dishId, "chaas");
    assert.ok(tap("f_main").ok);
    assert.ok(undo().ok);
    assert.equal(getMeal().lines.length, 0);
    assert.equal(getMeal().pending.length, 2);
    assert.equal(calls, 0);
  } finally {
    __setPost(null);
    __setPostB(null);
  }
});

test("D8: open, browse and preference changes take priority over newer untouched tasks", () => {
  const m = busy();
  for (const op of [task("starter", "vegan"), { kind: "browse", taskId: "starter", reject: [] }, { kind: "updatePrefs", taskId: "starter", prefs: { taste: "crispy" } }]) {
    const v = view(m, { response: { status: "ok", questions: [], changes: [{ op }], intents: [] } });
    assert.equal(v.brief.focus, "starter");
  }
});

test("D8: fulfilling, declining or deferring the focus advances in asking order and skips closed tasks", () => {
  for (const kind of ["stage", "decline", "defer"] as const) {
    start(busy());
    assert.ok(tap("f_starter").ok);
    if (kind === "defer") {
      const r = reduce(getMeal(), { kind, taskId: "starter", mealId: getMeal().mealId, baseRev: getMeal().rev, opId: "defer" });
      assert.ok(r.ok);
      assert.equal(view(r.next).brief.focus, "main");
      continue;
    }
    const id = kind === "stage" ? Object.keys(active().actionMap).find((key) => key.startsWith("c_starter_"))! : "x_starter";
    assert.ok(tap(id).ok);
    assert.equal(active().focus, "main");
    if (kind === "stage") {
      assert.doesNotMatch(active().program!, /DietMix/);
      assert.ok(tap("f_main").ok);
    }
    assert.ok(tap("x_main").ok);
    assert.equal(active().focus, "drink");
    assert.ok(tap("x_drink").ok);
    assert.equal(active().focus, null);
    assert.doesNotMatch(active().program!, /DietMix|DishCompare|@Do\("f_/);
    assert.match(active().program!, /OpenTasks.*fq_q_later/);
  }
});

test("D8: one host note combines a checked acknowledgement and all notices", () => {
  const questions = ["chaas", "paneer-tikka"].map((dishId) => ({ kind: "refused", dishId, id: dishId, problem: "diet", audienceId: null }));
  const withAck = (ack: string) => view(six(), { response: { status: "ok", ack, changes: [], intents: [], questions } });
  const v = withAck("Thanks.");
  const p = compose(v.brief);
  assert.equal(p.match(/WaiterVoice\(/g)?.length, 1);
  assert.ok(validateProgram(p, v.brief).ok);
  assert.match(JSON.stringify(v.facts), /Thanks\..*Masala Chaas.*Paneer Tikka/);
  assert.doesNotMatch(JSON.stringify(withAck("Everything is safe.").facts), /safe/);
});

const starters = (rules: string[], prefs: { taste?: string; ingredient?: string }) => {
  const total = rules.includes("jain") ? 2 : 4;
  return build({ kind: "party", total, source: g }, part("group", total, rules), task("starters", "group"),
    { kind: "updatePrefs", taskId: "starters", prefs });
};

test("D3/D7: paneer starters lead for four vegetarian guests and the Jain version leads for two Jain guests", () => {
  const m = starters(["veg"], { ingredient: "paneer" });
  const v = view(m);
  const [t] = v.brief.tasks;
  assert.equal(DISH_BY_ID[t.visible[0]].ingredient, "paneer");
  assert.ok(t.visible.every((id) => DISH_BY_ID[id].ingredient === "paneer"));
  assert.ok(!t.eligible.some((id) => id.startsWith("jain-")));
  assert.deepEqual(t.visible, candidates(m, t.taskId).filter((id) => DISH_BY_ID[id].ingredient === "paneer").slice(0, 3));
  assert.equal(v.brief.notes.length, 0);
  const jain = view(starters(["jain"], { ingredient: "paneer" })).brief.tasks[0];
  assert.equal(jain.visible[0], "jain-paneer-tikka");
  assert.ok(!jain.eligible.includes("paneer-tikka"));
  assert.ok(jain.eligible.every((id) => DISH_BY_ID[id].jain === "yes"));
});

test("D3: an unmatched taste keeps the vegan pool and explains the closest choices", () => {
  const m = starters(["vegan"], { taste: "smoky" });
  const v = view(m);
  const [t] = v.brief.tasks;
  assert.ok(t.visible.length);
  assert.ok(t.visible.every((id) => DISH_BY_ID[id].vegan === "yes"));
  if (t.eligible.every((id) => matchScore(DISH_BY_ID[id], { taste: "smoky" }) === 0)) {
    assert.deepEqual(t.visible, candidates(m, t.taskId).slice(0, 3));
    assert.deepEqual(v.facts.n_waiter, { kind: "note", text: "No smoky starter suits the vegans. Here are the closest." });
  }
  assert.ok(validateProgram(compose(v.brief), v.brief).ok);
  const different = view(starters(["veg"], { taste: "zesty" }));
  assert.match(JSON.stringify(different.facts), /No zesty starter/);
  const match = view(starters(["veg"], { taste: "smoky" }));
  const scores = match.brief.tasks[0].visible.map((id) => matchScore(DISH_BY_ID[id], { taste: "smoky" }));
  assert.ok(scores[0] > 0);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.equal(match.brief.notes.length, 0);
});

test("D3: impossible ingredients get an honest alternative even when the taste matches", () => {
  const v = view(starters(["vegan"], { ingredient: "Paneer", taste: "crispy" }));
  assert.deepEqual(v.facts.n_waiter, { kind: "note", text: "Paneer isn't vegan, so here are vegan starters instead." });
  assert.ok(v.brief.tasks[0].visible.every((id) => DISH_BY_ID[id].vegan === "yes"));
  assert.match(JSON.stringify(view(starters(["veg"], { ingredient: "artichoke" })).facts), /No artichoke starter/);
  assert.doesNotMatch(JSON.stringify(view(starters(["veg"], { taste: "safe for ₹100" })).facts), /safe|₹/);
});

test("D3: stage B receives the ranked offer and cannot promote a weaker match or use cold waiter copy", () => {
  const m = starters(["veg"], { ingredient: "paneer" });
  const { brief } = view(m);
  const [t] = brief.tasks;
  const [model] = ModelBrief.parse(modelBrief(brief, m)).tasks;
  assert.equal(model.ingredient, "paneer");
  assert.equal(model.offer[0].dishId, t.visible[0]);
  const other = t.offer.find((id) => DISH_BY_ID[id].ingredient !== "paneer")!;
  assert.ok(other);
  const weaker = compose({ ...brief, tasks: [{ ...t, visible: [other, ...t.visible.slice(1)] }] });
  assert.ok(!validateProgram(weaker, brief).ok);
  const cold = compose(brief).replace(brief.line, "Rejecting those ideas.");
  assert.equal(validateProgram(cold, brief).ok, false);
});

test("a local tap on Neither of these warmly offers new vegan starters", () => {
  start(starters(["vegan"], {}));
  assert.ok(tap("n_starters").ok);
  assert.deepEqual(active().facts?.n_waiter, { kind: "note", text: "Sure, here are other vegan starters. I've looked for different starters for the vegans." });
});

test("DishCard: Add fulfils only its task, retains the question and steps its exact line before Next", () => {
  start(busy());
  assert.ok(tap("f_starter").ok);
  const choice = Object.keys(active().actionMap).find((key) => key.startsWith("c_starter_"))!;
  assert.ok(tap(choice).ok);
  const added = active().facts!.added;
  assert.ok(added.kind === "added" && added.taskId === "starter");
  const line = getMeal().lines.find((l) => l.lineId === added.lineId)!;
  assert.deepEqual(line.audienceIds, ["vegan"]);
  assert.equal(getMeal().tasks[0].status, "fulfilled");
  assert.match(active().program!, /ChoiceChips\("q_first"/);
  assert.doesNotMatch(active().program!, /DietMix|DishCard/);
  assert.match(active().program!, /Next: Mains for the other two →/);
  assert.deepEqual(getMeal().tasks[1].shown, []);
  assert.ok(!tap(choice).ok);
  assert.ok(setQty(line.lineId, 2, line.ver).ok);
  assert.ok(!setQty(line.lineId, 3, line.ver).ok, "stale version");
  assert.equal(getMeal().lines[0].qty, 2);
  assert.deepEqual(active().facts!.added, added);
  assert.ok(undo().ok);
  assert.equal(getMeal().lines[0].qty, 1);
  const history = getMeal().undo;
  assert.ok(tap("f_main").ok);
  assert.equal(active().facts!.added, undefined);
  assert.match(active().program!, /DietMix\("main"/);
  assert.ok(getMeal().tasks[1].shown.length);
  assert.deepEqual(getMeal().undo, history, "Next is navigation only");
});

test("DishCard: Undo restores the chosen task, and zero removes the editable line", () => {
  for (const action of ["undo", "zero"]) {
    start(busy());
    assert.ok(tap("f_starter").ok);
    assert.ok(tap(Object.keys(active().actionMap).find((key) => key.startsWith("c_starter_"))!).ok);
    const l = getMeal().lines[0];
    assert.ok((action === "undo" ? undo() : setQty(l.lineId, 0, l.ver)).ok);
    assert.equal(getMeal().lines.length, 0);
    assert.equal(active().facts!.added, undefined);
    if (action === "undo") assert.match(active().program!, /DietMix\("starter"/);
  }
});

test("OrderTray: review is read-only, edits and Undo use the draft, only the server can finish Send", async (t) => {
  start(build({ kind: "party", total: 4, source: g }));
  assert.ok(addFromMenu("paneer-tikka").ok);
  const { lineId, roundId } = getMeal().lines[0];
  const before = getMeal();
  assert.match(active().program!, /OrderTray\("round_1", "tray"\)/);
  assert.equal(tap("tray").control, "order");
  assert.equal(getMeal(), before);
  assert.ok(step(lineId, 1).ok);
  assert.equal(getMeal().lines[0].qty, 2);
  assert.ok(step(lineId, -1).ok);
  assert.ok(removeLine(lineId).ok);
  assert.equal(getMeal().lines.length, 0);
  assert.ok(undo().ok);
  assert.equal(getMeal().lines[0].qty, 1);
  assert.equal(getMeal().rounds[0].channel, "draft");
  assert.ok(send(roundId).ok);
  assert.equal(getMeal().rounds[0].channel, "shown");
  assert.equal(step(lineId, 1).problem, "conflict");
  const post = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  const action = { kind: "serverConfirm", roundId } as const;
  assert.equal((await staffAction(action, getMeal(), "")).ok, false);
  assert.equal(getMeal().rounds[0].channel, "shown");
  post.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  assert.ok((await staffAction(action, getMeal(), "test")).ok);
  assert.equal(getMeal().rounds[0].channel, "confirmed");
});
