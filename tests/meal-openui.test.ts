// Phase 3: the tablesay@1 registry, the validator and the composer.
import "./setup";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { buildView } from "../src/lib/meal/openui/brief";
import { compose } from "../src/lib/meal/openui/compose";
import { lintText, validateProgram } from "../src/lib/meal/openui/validate";
import { tablesayServerLibrary } from "../src/lib/meal/openui/schema";
import { tablesayLibrary } from "../src/lib/meal/openui/registry";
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
  assert.deepEqual(Object.keys(tablesayLibrary.components).sort(), ["ChoiceChips", "DietMix", "DishCard", "DishCompare", "DishExplainer", "OrderTray", "StatusNotice", "Turn", "WaiterVoice"]);
});

// ---------- composer ----------

test("composer: one section per open task, cards for up to three, every program valid", () => {
  const v = view(six());
  const p = compose(v.brief);
  assert.equal(validateProgram(p, v.brief).ok, true);
  assert.match(p, /t_task_jain = DietMix\("task_jain"/);
  assert.match(p, /t_task_vegan = DietMix\("task_vegan"/);
  assert.ok(v.brief.tasks.every((t) => t.visible.length <= 3 && t.visible.length > 0));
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
    ["unknown dish", swap(`"jain-paneer-tikka", "compact"`, `"chicken-lollipop", "compact"`)],
    ["wrong-audience dish", swap(`DishCard("task_vegan", "kothimbir-vadi"`, `DishCard("task_vegan", "jain-paneer-tikka"`)],
    ["made-up action", swap(`@Do("c_task_jain_jain_paneer_tikka")`, `@Do("c_free_dessert")`)],
    ["another action step", swap(`@Do("c_task_jain_jain_paneer_tikka")`, `@ToAssistant("hi")`)],
    ["$state", `$count = 0\n${good}`],
    ["Query", `${good}\nq = Query("menu", {})`],
    ["partial program", good.split("\n").slice(0, 3).join("\n")],
    ["unknown component", swap(`DietMix("task_jain"`, `Banner("task_jain"`)],
    ["prices in text", swap(`Turn("Here are some ideas for each of you."`, `Turn("Only ₹200 each!"`)],
    ["claims in text", swap(`Turn("Here are some ideas for each of you."`, `Turn("These are nut-free and safe."`)],
    ["a task left out", good.replace(", t_task_vegan]", "]")],
    ["a statement renamed", good.replaceAll("t_task_jain", "jain_section")],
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
  const b = [lines[0].replace("[t_task_jain, t_task_vegan]", "[t_task_vegan, t_task_jain]"), ...lines.slice(1)].join("\n");
  assert.notEqual(a, b);
  assert.equal(validateProgram(a, v.brief).ok, true);
  assert.equal(validateProgram(b, v.brief).ok, true);
});
