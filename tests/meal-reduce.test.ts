// The reducer: the plan's phase 1 table tests, plus a property test on line sums.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mealPaise, opHash, reduce, rulesFor } from "../src/lib/meal/reduce";
import { totals } from "../src/lib/meal/project";
import { STAFF_APPROVED } from "../src/lib/meal/types";
import type { Constraint, Meal } from "../src/lib/meal/types";
import { aud, guest, id, meal, model, op, run, sixPartition, stage } from "./meal/helpers";

const sumLines = (m: Meal) => m.lines.filter((l) => l.status !== "held").reduce((t, l) => t + l.pricePaise * l.qty, 0);

test("line sums equal totals, for any mix of stages, steps and removals (property)", () => {
  let seed = 11;
  const rand = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % k);
  const dishes = ["chicken-lollipop", "paneer-tikka", "veg-crispy", "chapati", "chaas", "masala-papad"];
  for (let trial = 0; trial < 40; trial++) {
    let m = meal();
    for (let k = 0; k < 25; k++) {
      const pick = rand(3);
      const lines = m.lines;
      const body =
        pick === 0 || !lines.length
          ? stage(`r${rand(3)}`, [{ dishId: dishes[rand(dishes.length)], qty: 1 + rand(3) }])
          : pick === 1
            ? { kind: "step" as const, lineId: lines[rand(lines.length)].lineId, delta: rand(2) ? 1 : -1 }
            : { kind: "remove" as const, lineId: lines[rand(lines.length)].lineId };
      const r = reduce(m, op(m, body));
      if (r.ok) m = r.next;
      assert.equal(totals(m).totalPaise, sumLines(m));
      assert.equal(mealPaise(m), sumLines(m));
    }
  }
});

test("replaying an opId returns the same result; the same opId with another payload is a conflict", () => {
  const m = meal();
  const first = op(m, { ...stage("r1", [{ lineId: "L1", dishId: "chicken-lollipop", qty: 2 }]), opId: "same" });
  const r1 = reduce(m, first);
  assert.ok(r1.ok);
  const r2 = reduce(r1.next, { ...first, baseRev: r1.next.rev });
  assert.ok(r2.ok && r2.duplicate && r2.next === r1.next && r2.label === r1.label);
  const other = reduce(r1.next, op(r1.next, { ...stage("r1", [{ lineId: "L2", dishId: "paneer-tikka", qty: 1 }]), opId: "same" }));
  assert.deepEqual(other, { ok: false, problem: "duplicate_payload", detail: undefined });
  assert.notEqual(opHash(first), opHash({ ...first, kind: "stage", lines: [] } as never));
  assert.equal(opHash(first), opHash({ ...first, baseRev: 99 }), "a replay against a newer revision is the same op");
});

test("two stepper taps count twice; one tap replayed counts once", () => {
  let m = run(meal(), stage("r1", [{ lineId: "L1", dishId: "chicken-lollipop", qty: 1 }]));
  m = run(m, { kind: "step", lineId: "L1", delta: 1 }, { kind: "step", lineId: "L1", delta: 1 });
  assert.equal(m.lines[0].qty, 3);
  const tap = op(m, { kind: "step", lineId: "L1", delta: 1, opId: "tap" });
  const once = reduce(m, tap);
  assert.ok(once.ok);
  const again = reduce(once.next, tap);
  assert.ok(again.ok);
  assert.equal(again.next.lines[0].qty, 4);
});

test("an absolute count needs the version it was made against; a stale one is refused", () => {
  let m = run(meal(), stage("r1", [{ lineId: "L1", dishId: "chicken-lollipop", qty: 1 }]));
  const ver = m.lines[0].ver;
  m = run(m, { kind: "step", lineId: "L1", delta: 1 });
  assert.deepEqual(reduce(m, op(m, { kind: "setQty", lineId: "L1", qty: 3, expectedVer: ver })), { ok: false, problem: "stale", detail: "line changed since" });
  assert.equal(reduce(m, op(m, { kind: "setQty", lineId: "L1", qty: 3 })).ok, false, "no version, no absolute edit");
  m = run(m, { kind: "setQty", lineId: "L1", qty: 3, expectedVer: m.lines[0].ver });
  assert.equal(m.lines[0].qty, 3);
});

test("the same dish in two rounds stays two lines; removing it from round 2 leaves round 1 untouched", () => {
  let m = run(meal(), stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 2 }]), stage("r2", [{ lineId: "B", dishId: "chicken-lollipop", qty: 1 }]));
  assert.equal(m.lines.length, 2);
  assert.deepEqual(m.lines.map((l) => [l.roundId, l.qty]), [["r1", 2], ["r2", 1]]);
  const r1 = m.lines[0];
  m = run(m, { kind: "remove", lineId: "B" });
  assert.deepEqual(m.lines, [r1]);
});

test("undo takes back one step, scoped to its round, from the stored inverse", () => {
  let m = run(meal(), stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 2 }]), stage("r2", [{ lineId: "B", dishId: "paneer-tikka", qty: 1 }]));
  m = run(m, { kind: "step", lineId: "A", delta: 1 });
  // Undo for round 2 takes back the round 2 stage, not the later round 1 step.
  m = run(m, { kind: "undo", roundId: "r2" });
  assert.deepEqual(m.lines.map((l) => [l.lineId, l.qty]), [["A", 3]]);
  m = run(m, { kind: "undo", roundId: "r1" });
  assert.deepEqual(m.lines.map((l) => [l.lineId, l.qty]), [["A", 2]]);
  // The inverse is stored on the meal, so it survives a reload (a JSON round trip).
  const reloaded = JSON.parse(JSON.stringify(m)) as Meal;
  const back = run(reloaded, { kind: "undo" });
  assert.deepEqual(back.lines, []);
  assert.deepEqual(reduce(back, op(back, { kind: "undo" })), { ok: false, problem: "nothing_to_undo", detail: undefined });
});

test("undo never overwrites a change made since: a step after the stage makes the stage's undo a conflict", () => {
  let m = run(meal(), stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }]));
  m = run(m, { kind: "step", lineId: "A", delta: 1 });
  m.undo = m.undo.slice(0, 1); // only the stage's inverse is left
  const r = reduce(m, op(m, { kind: "undo" }));
  assert.ok(!r.ok && r.problem === "conflict");
});

test("a Jain/vegan/non-veg partition, then 'one of the Jain pair is also vegan', rechecks the Jain lines", () => {
  let m = sixPartition();
  m = run(m, stage("r1", [{ lineId: "JPT", dishId: "jain-paneer-tikka", qty: 1, audienceIds: ["J"] }, { lineId: "CH", dishId: "chapati", qty: 2, audienceIds: ["J"] }]));
  assert.deepEqual(m.lines.map((l) => l.status), ["proposed", "proposed"]);
  m = run(m, aud({ id: "JV", count: 1, relation: { kind: "subset", of: ["J"] }, rules: ["vegan"] }));
  assert.equal(m.party.total, 6, "a subset never changes the table count");
  const [jpt, ch] = m.lines;
  assert.equal(jpt.status, "held", "milk: no longer suits the vegan in the Jain pair");
  assert.equal(jpt.heldReason, "conflict");
  assert.equal(ch.status, "proposed", "chapati is Jain-safe and vegan");
  assert.equal(m.lines.length, 2, "held, not removed or swapped");
});

test("a vegan audience can't be staged Paneer Tikka; a Jain audience can't have regular Paneer Tikka but can have Jain Paneer Tikka and chapati", () => {
  const m = sixPartition();
  assert.deepEqual(reduce(m, op(m, stage("r1", [{ dishId: "paneer-tikka", qty: 1, audienceIds: ["V"] }]))), { ok: false, problem: "diet", detail: "paneer-tikka" });
  assert.deepEqual(reduce(m, op(m, stage("r1", [{ dishId: "paneer-tikka", qty: 1, audienceIds: ["J"] }]))), { ok: false, problem: "diet", detail: "paneer-tikka" });
  assert.ok(reduce(m, op(m, stage("r1", [{ dishId: "jain-paneer-tikka", qty: 1, audienceIds: ["J"] }, { dishId: "chapati", qty: 2, audienceIds: ["J"] }]))).ok);
  assert.ok(reduce(m, op(m, stage("r1", [{ dishId: "paneer-tikka", qty: 1, audienceIds: ["N"] }]))).ok);
  assert.equal(reduce(m, op(m, stage("r1", [{ dishId: "chicken-lollipop", qty: 1, audienceIds: [] }]))).ok, false, "a table dish feeds the Jain and vegan guests too");
});

test("an allergy hold blocks saveRound for its scope; only releaseHold from the server view lifts it", () => {
  let m = sixPartition();
  m = run(m, stage("r1", [{ lineId: "JL", dishId: "jain-paneer-tikka", qty: 1, audienceIds: ["J"] }, { lineId: "NL", dishId: "chicken-lollipop", qty: 1, audienceIds: ["N"] }]));
  const allergy: Constraint = { id: "al", subject: { audienceId: "N" }, type: "allergy", value: "mustard", strength: "restriction", confirmed: true, source: model };
  m = run(m, { kind: "constraint", constraint: allergy });
  assert.equal(m.holds.length, 1);
  assert.deepEqual(reduce(m, op(m, { kind: "saveRound", roundId: "r1" })), { ok: false, problem: "held", detail: "NL" });
  assert.deepEqual(reduce(m, op(m, { kind: "releaseHold", holdId: "hold_al", by: "guest" as never, reviewedStamp: m.stamp, at: 1 })), { ok: false, problem: "not_server_view", detail: undefined });
  const forged = { kind: "releaseHold", holdId: "hold_al", by: "server-view", reviewedStamp: m.stamp, at: 1 };
  assert.equal(reduce(m, op(m, forged as never)).ok, false, "the old string marker is insufficient");
  assert.equal(reduce(m, op(m, { kind: "releaseHold", holdId: "hold_al", by: STAFF_APPROVED, reviewedStamp: "older", at: 1 })).ok, false);
  const saved = JSON.parse(JSON.stringify(m));
  assert.deepEqual(reduce(saved, op(saved, { kind: "undo" })), { ok: false, problem: "held", detail: undefined });
  // Removing the allergy can't lift the hold either.
  assert.equal(reduce(m, op(m, { kind: "constraint", constraint: { ...allergy, confirmed: true, source: guest }, remove: true })).ok, false);
  m = run(m, { kind: "releaseHold", holdId: "hold_al", by: STAFF_APPROVED, reviewedStamp: m.stamp, at: 1700000000000 });
  assert.equal(m.holds[0].releasedAt, 1700000000000);
  assert.equal(m.holds[0].releasedBy, "server-view");
  m = run(m, { kind: "saveRound", roundId: "r1" });
  assert.deepEqual(m.lines.map((l) => l.status), ["saved", "saved"]);
});

test("an allergy declaration with no line in scope raises no hold and can be removed; a stale hold heals", () => {
  const allergy: Constraint = { id: "al", subject: "meal", type: "allergy", value: "peanut", strength: "restriction", confirmed: true, source: guest };
  let m = run(meal(), { kind: "constraint", constraint: allergy });
  assert.equal(m.holds.length, 0, "nothing to hold yet");
  m = run(m, { kind: "constraint", constraint: allergy, remove: true });
  assert.equal(m.constraints.length, 0, "deselect is free");
  // A meal saved before that rule: a hold with no line in scope. Removing the declaration prunes it.
  const stale = { ...run(meal(), { kind: "constraint", constraint: allergy }),
    holds: [{ id: "hold_al", scope: "table" as const, reason: "allergy" as const, constraintId: "al" }] };
  const healed = run(stale, { kind: "constraint", constraint: allergy, remove: true });
  assert.equal(healed.constraints.length, 0);
  assert.equal(healed.holds.length, 0);
});

test("a hold for one audience leaves another audience's round free to save", () => {
  let m = sixPartition();
  m = run(m, stage("r1", [{ dishId: "chicken-lollipop", qty: 1, audienceIds: ["N"] }]));
  m = run(m, { kind: "constraint", constraint: { id: "al", subject: { audienceId: "V" }, type: "allergy", value: "peanut", strength: "restriction", confirmed: true, source: model } });
  m = run(m, { kind: "saveRound", roundId: "r1" });
  assert.equal(m.lines[0].status, "saved");
});

test("a double-tapped save saves once", () => {
  let m = run(meal(), stage("r1", [{ dishId: "chicken-lollipop", qty: 2 }]));
  const save = op(m, { kind: "saveRound", roundId: "r1", opId: "save-r1-rev1" });
  const a = reduce(m, save);
  assert.ok(a.ok);
  const b = reduce(a.next, save);
  assert.ok(b.ok && b.duplicate);
  assert.equal(b.next.rev, a.next.rev);
  assert.equal(b.next.rounds[0].history.length, 1);
  // A second save with a new id finds nothing left to save.
  assert.equal(reduce(a.next, op(a.next, { kind: "saveRound", roundId: "r1" })).ok, false);
});

test("a failed write leaves the meal exactly as it was", () => {
  const m = run(meal(), stage("r1", [{ lineId: "A", dishId: "chicken-lollipop", qty: 1 }]));
  const before = JSON.stringify(m);
  for (const body of [
    stage("r1", [{ dishId: "nope", qty: 1 }]),
    stage("r1", [{ dishId: "chicken-lollipop", qty: 0 }]),
    { kind: "step" as const, lineId: "missing", delta: 1 },
    { kind: "serverConfirm" as const, roundId: "r1", by: STAFF_APPROVED as typeof STAFF_APPROVED, reviewedStamp: m.stamp, at: 1 },
    { kind: "party" as const, total: 0, source: guest },
  ]) {
    const r = reduce(m, op(m, body));
    assert.equal(r.ok, false, body.kind);
  }
  assert.equal(JSON.stringify(m), before);
  assert.equal(reduce(m, { ...op(m, { kind: "step", lineId: "A", delta: 1 }), mealId: "other" }).ok, false, "an op for another meal is never applied");
});

test("loosening a restriction needs the guest's confirmed tap; tightening doesn't", () => {
  let m = sixPartition();
  const c: Constraint = { id: "d", subject: { audienceId: "N" }, type: "diet", value: "veg", strength: "restriction", confirmed: false, source: model };
  m = run(m, { kind: "constraint", constraint: c });
  m = run(m, { kind: "constraint", constraint: { ...c, value: "vegan" } });
  assert.deepEqual(reduce(m, op(m, { kind: "constraint", constraint: { ...c, value: "veg" } })), { ok: false, problem: "needs_confirmation", detail: "loosening a restriction" });
  assert.equal(reduce(m, op(m, { kind: "constraint", constraint: { ...c, strength: "preference" } })).ok, false);
  assert.equal(reduce(m, op(m, { kind: "constraint", constraint: c, remove: true })).ok, false);
  m = run(m, { kind: "constraint", constraint: { ...c, confirmed: true, source: guest }, remove: true });
  assert.equal(m.constraints.length, 0);
  // Taking a rule off a group is loosening too.
  assert.equal(reduce(m, op(m, aud({ id: "J", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: [], source: model }))).ok, false);
});

test("replace keeps the original line until the new one is chosen", () => {
  let m = run(meal(), stage("r1", [{ lineId: "A", dishId: "paneer-tikka", qty: 2 }]));
  m = run(m, { kind: "replace", lineId: "A", with: { lineId: "B", dishId: "veg-crispy", qty: 2, audienceIds: [] }, source: guest });
  assert.deepEqual(m.lines.map((l) => [l.lineId, l.replaces ?? null]), [["A", null], ["B", "A"]]);
  // Choosing (saving the round) drops the original; removing the swap would have kept it.
  const kept = run(m, { kind: "remove", lineId: "B" });
  assert.deepEqual(kept.lines.map((l) => l.lineId), ["A"]);
  m = run(m, { kind: "saveRound", roundId: "r1" });
  assert.deepEqual(m.lines.map((l) => [l.lineId, l.status, "replaces" in l]), [["B", "saved", false]]);
});

test("Confirmed by your server: only after the round is saved, shown, and confirmed from the server view", () => {
  let m = run(meal(), stage("r1", [{ dishId: "chicken-lollipop", qty: 1 }]));
  assert.equal(reduce(m, op(m, { kind: "showServer", roundId: "r1" })).ok, false, "save first");
  m = run(m, { kind: "saveRound", roundId: "r1" }, { kind: "showServer", roundId: "r1" });
  assert.equal(reduce(m, op(m, { kind: "serverConfirm", roundId: "r1", by: "guest" as never, reviewedStamp: m.stamp, at: 1 })).ok, false);
  assert.equal(reduce(m, op(m, { kind: "serverConfirm", roundId: "r1", by: "server-view" as never, reviewedStamp: m.stamp, at: 1 })).ok, false);
  m = run(m, { kind: "serverConfirm", roundId: "r1", by: STAFF_APPROVED, reviewedStamp: m.stamp, at: 42 });
  assert.deepEqual([m.rounds[0].channel, m.rounds[0].confirmedAt], ["confirmed", 42]);
  assert.equal(reduce(m, op(m, { kind: "step", lineId: m.lines[0].lineId, delta: 1 })).ok, false, "a confirmed round can't change");
});

test("tasks: open, defer and decline; a declined kind is remembered for the visit", () => {
  let m = sixPartition();
  const task = { id: "t1", audienceIds: ["J"], purpose: "suggest" as const, course: "starter", prefs: {}, status: "open" as const, shown: [], rejected: [], page: 0 };
  m = run(m, { kind: "openTask", task }, { kind: "defer", taskId: "t1" });
  assert.equal(m.tasks[0].status, "deferred");
  m = run(m, { kind: "decline", taskId: "t1" });
  assert.deepEqual([m.tasks[0].status, m.declined], ["declined", ["suggest:starter"]]);
  assert.equal(reduce(m, op(m, { kind: "openTask", task: { ...task, id: "t2", audienceIds: ["ghost"] } })).ok, false);
});

test("quantities that don't fit the table ask first; a confirmed count goes through", () => {
  let m = run(meal(), { kind: "party", total: 4, source: guest });
  const r = reduce(m, op(m, stage("r1", [{ dishId: "plain-naan", qty: 40 }])));
  assert.deepEqual(r, { ok: false, problem: "confirm_qty", detail: "Did you mean 4?" });
  m = run(m, stage("r1", [{ dishId: "plain-naan", qty: 40 }], { confirmedQty: true }));
  assert.equal(m.lines[0].qty, 40);
});

test("party: a table total is set on the meal and its root audience; a subset never changes it", () => {
  let m = run(meal(), { kind: "party", total: 6, source: guest });
  m = run(m, aud({ id: "S", count: 2, relation: { kind: "subset", of: ["aud_table"] }, rules: ["jain"] }));
  assert.deepEqual([m.party.total, m.audiences[0].count], [6, 6]);
  assert.ok(rulesFor(m.audiences, m.constraints, "S").has("jain"));
  assert.equal(reduce(m, op(m, aud({ id: "X", relation: { kind: "partition", of: "nowhere" } }))).ok, false);
  assert.equal(reduce(m, op(m, aud({ id: "R2", relation: { kind: "root" } }))).ok, false, "one root only");
  void id;
});
