// Projections: lanes, totals, sums, candidates, legal actions, folded summaries and the compact context.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID } from "../src/data/menu";
import { candidates, compactContext, dishSums, foldedSummary, lanes, legalActions, totals } from "../src/lib/meal/project";
import { guest, meal, run, sixPartition, stage } from "./meal/helpers";

const task = (id: string, audienceIds: string[], course = "starter") => ({ id, audienceIds, purpose: "suggest" as const, course, prefs: {}, status: "open" as const, shown: [] as string[], rejected: [] as string[], page: 0 });

test("lanes group the tray by audience; held lines stay visible but don't count", () => {
  let m = sixPartition();
  m = run(m, stage("r1", [{ lineId: "a", dishId: "jain-paneer-tikka", qty: 1, audienceIds: ["J"] }, { lineId: "b", dishId: "chicken-lollipop", qty: 2, audienceIds: ["N"] }, { lineId: "c", dishId: "chapati", qty: 2, audienceIds: ["J"] }]));
  m = run(m, { kind: "audience", audience: { id: "JV", count: 1, relation: { kind: "subset", of: ["J"] }, rules: ["vegan"], source: guest } });
  const l = lanes(m);
  assert.deepEqual(l.map((x) => [x.key, x.lines.map((y) => y.lineId), x.subtotalPaise]), [["J", ["a", "c"], 6000], ["N", ["b"], 78000]]);
  const t = totals(m);
  assert.deepEqual([t.totalPaise, t.heldPaise, t.proposedPaise, t.savedPaise, t.byRound.r1], [84000, 42000, 84000, 0, 84000]);
});

test("dishSums: the same dish across rounds is summed for display, and the lines stay separate", () => {
  const m = run(meal(), stage("r1", [{ lineId: "a", dishId: "chicken-lollipop", qty: 2 }]), stage("r2", [{ lineId: "b", dishId: "chicken-lollipop", qty: 1 }]));
  assert.deepEqual(dishSums(m), [{ dishId: "chicken-lollipop", prep: null, qty: 3, lineIds: ["a", "b"] }]);
  assert.equal(m.lines.length, 2);
});

test("candidates and legalActions: only dishes that suit the task's audience, minus what was turned down", () => {
  let m = sixPartition();
  m = run(m, { kind: "openTask", task: { ...task("tj", ["J"]), shown: ["jain-paneer-tikka", "paneer-tikka"], rejected: ["jain-masala-papad"] } });
  const c = candidates(m, "tj");
  assert.ok(c.length > 0);
  for (const id of c) assert.equal(DISH_BY_ID[id].jain, "yes", id);
  assert.ok(!c.includes("jain-masala-papad"));
  for (const id of c) assert.ok(["starter", "snack"].includes(DISH_BY_ID[id].course));
  const a = legalActions(m, "tj");
  assert.deepEqual(a.choose, ["jain-paneer-tikka"], "a shown dish that no longer fits is never offered");
  assert.equal(a.more, true);
  assert.equal(a.compare, false);
  assert.deepEqual(candidates(m, "missing"), []);
  m = run(m, { kind: "decline", taskId: "tj" });
  assert.deepEqual(legalActions(m, "tj").choose, []);
  for (const id of candidates(run(sixPartition(), { kind: "openTask", task: task("tv", ["V"], "drink") }), "tv")) assert.equal(DISH_BY_ID[id].alcohol, false);
});

test("foldedSummary reads the meal as it is now", () => {
  let m = run(meal(), stage("r1", [{ lineId: "a", dishId: "chicken-lollipop", qty: 2 }], { source: { kind: "model", turnId: "turn1" } }));
  assert.equal(foldedSummary(m, "turn1"), "2 × Chicken Lollipop");
  m = run(m, { kind: "step", lineId: "a", delta: 1 });
  assert.equal(foldedSummary(m, "turn1"), "3 × Chicken Lollipop");
  assert.equal(foldedSummary(m, "turn9"), "No changes");
});

test("compactContext keeps every audience, restriction and open task, caps only lines and history, and carries no names or notes", () => {
  let m = sixPartition();
  m = run(m, { kind: "constraint", constraint: { id: "al", subject: { audienceId: "N" }, type: "allergy", value: "mustard", strength: "restriction", confirmed: true, source: { kind: "guest", evidence: "Rahul can't have mustard" } } });
  m = run(m, { kind: "openTask", task: { ...task("tj", ["J"]), pendingQuestionId: "q1" } });
  for (let k = 0; k < 50; k++) m = run(m, stage(`r${k}`, [{ lineId: `l${k}`, dishId: "chapati", qty: 1, audienceIds: ["V"] }]));
  m.lines[0].note = "For Rahul, no ghee";
  const c = compactContext(m, { lines: 10 });
  assert.equal(c.audiences.length, 4);
  assert.deepEqual(c.restrictions.map((r) => r.type), ["allergy"]);
  assert.equal(c.tasks.length, 1);
  assert.deepEqual(c.pendingQuestion, { taskId: "tj", questionId: "q1" });
  assert.equal(c.lines.length, 10);
  assert.equal(c.partyTotal, 6);
  const s = JSON.stringify(c);
  assert.ok(!/Rahul|ghee|evidence|note/.test(s), s.slice(0, 200));
});

test("D7: keep the Jain twin for a Jain request or when the base is ineligible", () => {
  const m = run(sixPartition(),
    { kind: "openTask", task: task("regular", ["N"]) },
    { kind: "openTask", task: task("jain", ["J"]) },
    { kind: "openTask", task: task("shared", ["N", "J"]) });
  assert.ok(candidates(m, "regular").includes("paneer-tikka"));
  assert.ok(!candidates(m, "regular").some((id) => id.startsWith("jain-")));
  for (const id of ["jain", "shared"]) {
    assert.ok(candidates(m, id).includes("jain-paneer-tikka"));
    assert.ok(!candidates(m, id).includes("paneer-tikka"));
  }
  const excluded = run(m, { kind: "constraint", constraint: {
    id: "no-base", type: "exclude", strength: "restriction", subject: "meal",
    value: { dishId: "paneer-tikka" }, confirmed: true, source: guest,
  } });
  assert.ok(candidates(excluded, "regular").includes("jain-paneer-tikka"));
  const declined = run(m, { kind: "browse", taskId: "regular", reject: ["paneer-tikka"] });
  assert.ok(!candidates(declined, "regular").includes("jain-paneer-tikka"));
});
