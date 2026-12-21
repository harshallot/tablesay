// Late replies are rebased: independent changes apply, conflicting ones come back as suggestions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rebase, type Change } from "../src/lib/meal/rebase";
import { guest, meal, run, sixPartition, stage } from "./meal/helpers";

test("rebase applies independent changes and surfaces conflicting ones; nothing is dropped", () => {
  let m = run(meal(), stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }]));
  const seen = m.lines[0].ver;
  const changes: Change[] = [
    { id: "c1", op: { kind: "setQty", lineId: "A", qty: 3 }, refs: ["A"], target: { id: "A", ver: seen }, dependsOn: [], evidence: "make it three" },
    { id: "c2", op: stage("r1", [{ lineId: "B", dishId: "paneer-tikka", qty: 1 }]), refs: [], dependsOn: [], evidence: "and a paneer tikka" },
  ];
  // The guest tapped + while the reply was on its way.
  m = run(m, { kind: "step", lineId: "A", delta: 1 });
  const r = rebase(changes, m);
  assert.deepEqual(r.apply.map((c) => c.id), ["c2"]);
  assert.deepEqual(r.conflicts.map((c) => [c.change.id, c.problem]), [["c1", "target_changed"]]);
  assert.equal(r.apply.length + r.conflicts.length, changes.length);
  assert.deepEqual(r.preview.lines.map((l) => [l.lineId, l.qty]), [["A", 2], ["B", 1]]);
  assert.equal(m.lines.length, 1, "rebase never writes the meal itself");
});

test("rebase: a change applies only when what it depends on applies; an audience commits before a stage that targets it", () => {
  const m = sixPartition();
  const changes: Change[] = [
    { id: "aud", op: { kind: "audience", audience: { id: "JV", count: 1, relation: { kind: "subset", of: ["J"] }, rules: ["vegan"], source: guest } }, refs: ["J"], dependsOn: [], evidence: "one of the Jain pair is also vegan" },
    { id: "st", op: stage("r1", [{ lineId: "X", dishId: "chapati", qty: 1, audienceIds: ["JV"] }]), refs: ["JV"], dependsOn: ["aud"], evidence: "a chapati for them" },
    { id: "bad", op: stage("r1", [{ lineId: "Y", dishId: "paneer-tikka", qty: 1, audienceIds: ["V"] }]), refs: ["V"], dependsOn: [], evidence: "paneer for the vegans" },
    { id: "after-bad", op: stage("r1", [{ lineId: "Z", dishId: "chapati", qty: 1, audienceIds: ["V"] }]), refs: ["V"], dependsOn: ["bad"], evidence: "and bread with it" },
  ];
  const r = rebase(changes, m);
  assert.deepEqual(r.apply.map((c) => c.id), ["aud", "st"]);
  assert.deepEqual(r.conflicts.map((c) => [c.change.id, c.problem]), [["bad", "diet"], ["after-bad", "dependency"]]);
});
