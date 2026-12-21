// Phase 2: the stage A turn service, on replies written here by hand. These test the deterministic code around the
// model (schema, coverage, projection, envelope checks). The model's own understanding is tested on recordings in
// meal-turn-recorded.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { __setPost, __setPostB, sendTurn, setComposeMode, tap, undo } from "../src/lib/meal/dispatch";
import { DISH_BY_ID } from "../src/data/menu";
import { buildView } from "../src/lib/meal/openui/brief";
import { activeTurn } from "../src/lib/meal/turnlog";
import { wavProblem } from "../src/lib/meal/turn/audio";
import { coverage, normalizeAllergen } from "../src/lib/meal/turn/coverage";
import { CONTEXTS } from "../src/lib/meal/turn/eval/corpus";
import { STAGE_A_INSTRUCTION, stageAMessage } from "../src/lib/meal/turn/prompt";
import { STAGE_A_JSON_SCHEMA, StageAReply, changeProblem, providerSchema, readStageA, type StageAChange } from "../src/lib/meal/turn/schema";
import { serveTurn, type ServeDeps, type TurnResponse } from "../src/lib/meal/turn/serve";
import { compactContext, type CompactContext } from "../src/lib/meal/project";
import { rebase } from "../src/lib/meal/rebase";
import { __resetMealStore, getMeal, hydrateMeal, startNewMeal, MENU_VERSION, REGISTRY_VERSION } from "../src/lib/meal/store";
import { aud, guest, meal, run, sixPartition, stage } from "./meal/helpers";

type Partial2<T> = { [K in keyof T]?: T[K] };
const change = (c: Partial2<StageAChange> & Pick<StageAChange, "op">): StageAChange => ({
  ref: "c1", for: [], phrase: null, qty: null, unit: null, course: null, taste: null, ingredient: null, targetRef: null, constraintType: null, value: null, strength: null, dependsOn: [], evidence: "", ...c,
});
const reply = (r: Partial2<StageAReply> = {}): StageAReply => ({
  status: "ok", transcript: "", ack: null, partyTotal: null, audiences: [], changes: [], intents: [], unresolved: [], conflict: null, next: { focus: null, decision: null }, ...r,
});
const envelope = (text: string, context: CompactContext = CONTEXTS.empty(), extra: Record<string, unknown> = {}) => ({
  contractVersion: 1, eventId: "evt_00000001", mealId: "meal_eval", baseRev: 0, seq: 1, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en", input: { text }, context, ...extra,
});
function deps(r: StageAReply | string, calls: { n: number } = { n: 0 }): ServeDeps {
  return { model: "test", callA: async () => (calls.n++, { ok: true, raw: typeof r === "string" ? r : JSON.stringify(r), ms: 5 }) };
}
async function serve(text: string, r: StageAReply, context?: CompactContext): Promise<TurnResponse> {
  const s = await serveTurn(envelope(text, context), null, deps(r));
  assert.ok(!("error" in s), JSON.stringify(s));
  return (s as { body: TurnResponse }).body;
}

// ---------- schema ----------

test("turn schema: the provider schema and Zod agree on every field, and every field is required", () => {
  assert.deepEqual([...STAGE_A_JSON_SCHEMA.required].sort(), Object.keys(StageAReply.shape).sort());
  const changeSchema = STAGE_A_JSON_SCHEMA.properties.changes.items;
  assert.deepEqual([...changeSchema.required].sort(), Object.keys(change({ op: "order" })).sort());
  assert.deepEqual([...STAGE_A_JSON_SCHEMA.properties.audiences.items.required].sort(), ["evidence", "count", "of", "ref", "relation", "rules"].sort());
});

test("turn schema: a partial or invalid reply is refused whole", () => {
  assert.equal(readStageA("not json"), null);
  assert.equal(readStageA(JSON.stringify({ ...reply(), status: "maybe" })), null);
  const { changes: _drop, ...partial } = reply();
  assert.equal(readStageA(JSON.stringify(partial)), null);
  assert.ok(readStageA("```json\n" + JSON.stringify(reply()) + "\n```"));
});

test("turn schema: per-op rules", () => {
  assert.match(changeProblem(change({ op: "order" }))!, /phrase/);
  assert.equal(changeProblem(change({ op: "order", phrase: "naan", qty: 2 })), null);
  assert.match(changeProblem(change({ op: "set_qty" }))!, /count/);
  assert.match(changeProblem(change({ op: "step", qty: 0 }))!, /non-zero/);
  assert.match(changeProblem(change({ op: "replace", phrase: "mushroom tikka" }))!, /line/);
  assert.match(changeProblem(change({ op: "restrict", constraintType: "budget", value: "about fifteen hundred" }))!, /rupees/);
  assert.equal(changeProblem(change({ op: "restrict", constraintType: "budget", value: "1,500" })), null);
  assert.equal(changeProblem(change({ op: "suggest" })), null);
});

test("turn prompt: the instruction is the plan's, and the message carries context and dish names, never guest names", () => {
  assert.match(STAGE_A_INSTRUCTION, /^You interpret one diner turn at a restaurant table, in English\./);
  assert.match(STAGE_A_INSTRUCTION, /Respond only with the JSON schema provided\.$/);
  const msg = stageAMessage(CONTEXTS.sixWithTasks(), "Neither of those");
  assert.match(msg, /veg-crispy = Veg Crispy/);
  assert.match(msg, /"task_vegan"/);
  assert.match(msg, /"""Neither of those"""/);
  assert.match(stageAMessage(CONTEXTS.empty(), null), /audio clip/);
});

// ---------- coverage ----------

test("coverage: numbers, vegan, Jain and allergens the evidence misses are reported; dish words are not allergies", () => {
  assert.deepEqual(coverage("Two plates of prawns koliwada", ["two plates of prawns koliwada"], []).uncovered, []);
  assert.deepEqual(coverage("2 plates of paneer tikka", ["Two plates of paneer tikka"], []).uncovered, []);
  assert.deepEqual(coverage("Two of us are vegan", ["two of us"], []).uncovered, ["vegan"]);
  assert.deepEqual(coverage("We're six, one Jain", ["we're six"], []).uncovered, ["one", "jain"]);
  const nuts = coverage("No nuts please, she has an allergy", ["no nuts please"], []);
  assert.deepEqual(nuts.uncovered, ["nuts", "allergy"]);
  assert.deepEqual(nuts.allergens.sort(), ["peanut", "tree_nut"]);
  assert.deepEqual(coverage("One of us is allergic", [], []).allergens, ["unspecified"]);
  assert.deepEqual(coverage("allergic to peanuts", ["allergic to peanuts"], ["allergic to peanuts peanut"]).uncovered, []);
  assert.deepEqual(coverage("budget under 1,500", ["under 1,500"], []).uncovered, []);
});

test("coverage: allergen words map to catalogue allergens", () => {
  assert.deepEqual(normalizeAllergen("cashews"), ["tree_nut"]);
  assert.deepEqual(normalizeAllergen("Peanuts"), ["peanut"]);
  assert.deepEqual(normalizeAllergen("gluten"), ["wheat"]);
  assert.deepEqual(normalizeAllergen("kiwi"), ["kiwi"]);
});

// ---------- envelope ----------

test("serve: the envelope and versions are checked before any model call", async () => {
  const calls = { n: 0 };
  const d = deps(reply(), calls);
  assert.deepEqual(await serveTurn({ nope: 1 }, null, d), { http: 400, error: "envelope" });
  assert.deepEqual(await serveTurn(envelope("hi", undefined, { menuVersion: "old" }), null, d), { http: 409, error: "menu_version" });
  assert.deepEqual(await serveTurn(envelope("hi", undefined, { registryVersion: "tablesay@0" }), null, d), { http: 409, error: "registry_version" });
  assert.deepEqual(await serveTurn({ ...envelope("x"), input: { action: { actionId: "a1" } } }, null, d), { http: 400, error: "unsupported_input" });
  assert.deepEqual(await serveTurn({ ...envelope("x"), input: { audio: true } }, null, d), { http: 400, error: "audio_missing" });
  assert.deepEqual(await serveTurn({ ...envelope("x"), locale: "hi" }, null, d), { http: 400, error: "envelope" });
  assert.equal(calls.n, 0);
});

test("serve: plainly non-English typed text is unclear without a model call", async () => {
  const calls = { n: 0 };
  const s = await serveTurn(envelope("Quiero dos tacos y una cerveza por favor"), null, deps(reply(), calls));
  assert.equal(calls.n, 0);
  assert.equal(("body" in s && s.body.status) || null, "unclear");
});

test("serve: provider errors and unreadable replies give status error and no changes, with no fallback", async () => {
  for (const reason of ["timeout", "provider", "quota"] as const) {
    const s = await serveTurn(envelope("two naan"), null, { model: "m", callA: async () => ({ ok: false, reason, ms: 10_000 }) });
    assert.ok("body" in s);
    assert.equal(s.body.status, "error");
    assert.equal(s.body.reason, reason);
    assert.deepEqual(s.body.changes, []);
  }
  const bad = await serveTurn(envelope("two naan"), null, deps("{\"status\":\"ok\"}"));
  assert.ok("body" in bad && bad.body.status === "error" && bad.body.reason === "unreadable" && bad.body.changes.length === 0);
  const quiet = await serve("…", reply({ status: "no_speech", changes: [change({ op: "order", phrase: "naan" })] }));
  assert.equal(quiet.status, "no_speech");
  assert.deepEqual(quiet.changes, []);
});

// ---------- projection ----------

test("serve: groups, a line for the right group and two tasks; everything rebases onto the meal", async () => {
  const text = "We're six. Two plates of chicken lollipop to start. Two of us are Jain and two of us are vegan. Ideas for the Jain pair and something crispy for the vegans.";
  const r = await serve(
    text,
    reply({
      partyTotal: 6,
      ack: "Lollipops first, and ideas for the Jain and vegan guests",
      audiences: [
        { ref: "new_jain", count: 2, rules: ["veg", "jain"], relation: "partition", of: ["aud_table"], evidence: "Two of us are Jain" },
        { ref: "new_vegan", count: 2, rules: ["veg", "vegan"], relation: "partition", of: ["aud_table"], evidence: "two of us are vegan" },
        { ref: "new_rest", count: 2, rules: ["nonveg_ok"], relation: "partition", of: ["aud_table"], evidence: "We're six" },
      ],
      changes: [
        change({ ref: "c1", op: "order", phrase: "chicken lollipop", qty: 2, unit: "plates", for: ["new_rest"], evidence: "Two plates of chicken lollipop" }),
        change({ ref: "c2", op: "suggest", for: ["new_jain"], evidence: "Ideas for the Jain pair" }),
        change({ ref: "c3", op: "suggest", for: ["new_vegan"], taste: "crispy", evidence: "something crispy for the vegans" }),
      ],
    }),
  );
  assert.equal(r.status, "ok");
  assert.equal(r.ack, "Lollipops first, and ideas for the Jain and vegan guests");
  assert.equal(r.hold, undefined);
  const kinds = r.changes.map((c) => c.op.kind);
  assert.deepEqual(kinds, ["party", "audience", "audience", "audience", "stage", "openTask", "openTask"]);
  const rest = r.idMap.new_rest;
  const line = r.changes.find((c) => c.op.kind === "stage")!;
  assert.ok(line.op.kind === "stage" && line.op.lines[0].dishId === "chicken-lollipop" && line.op.lines[0].qty === 2 && line.op.lines[0].audienceIds[0] === rest);
  assert.deepEqual(line.dependsOn, ["aud:new_rest"]);
  // The phone re-checks every change against its own meal; here all of them go in.
  const m = meal();
  const rb = rebase(r.changes, m);
  assert.equal(rb.conflicts.length, 0, JSON.stringify(rb.conflicts.map((c) => [c.change.id, c.problem])));
  assert.equal(rb.preview.party.total, 6);
  assert.equal(rb.preview.tasks.length, 2);
});

test("serve: a dish with nobody named that doesn't suit everyone asks who it's for, offering the others", async () => {
  const m = run(meal(), { kind: "party", total: 6, source: guest }, aud({ id: "J", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["jain"] }), aud({ id: "V", count: 2, relation: { kind: "partition", of: "aud_table" }, rules: ["vegan"] }));
  const r = await serve("Two plates of chicken lollipop", reply({ changes: [change({ op: "order", phrase: "chicken lollipop", qty: 2, evidence: "Two plates of chicken lollipop" })] }), compactContext(m));
  assert.equal(r.changes.length, 0);
  const qn = r.questions.find((x) => x.kind === "which_audience");
  assert.ok(qn && qn.kind === "which_audience" && qn.qty === 2 && qn.dishId === "chicken-lollipop");
  assert.ok(qn.rest && qn.rest.op.kind === "audience" && qn.rest.op.audience.count === 2);
});

test("serve: a named dish that breaks a group's rule is refused with the reason, never staged", async () => {
  const r = await serve("Chicken tikka for the vegans", reply({ changes: [change({ op: "order", phrase: "chicken tikka", for: ["V"], evidence: "Chicken tikka for the vegans" })] }), compactContext(sixPartition()));
  assert.equal(r.changes.length, 0);
  assert.deepEqual(r.questions.map((x) => [x.kind, "problem" in x ? x.problem : null]), [["refused", "diet"]]);
});

test("serve: all veg is a rule on the whole table; 40 naan for four asks first; pieces aren't plates", async () => {
  const s5 = await serve("We're 8, all veg. Half of us are Jain.", reply({ partyTotal: 8, audiences: [{ ref: "aud_table", count: 8, rules: ["veg"], relation: "root", of: [], evidence: "all veg" }, { ref: "new_jain", count: 4, rules: ["jain"], relation: "subset", of: ["aud_table"], evidence: "Half of us are Jain" }] }));
  assert.deepEqual(s5.changes.map((c) => c.id), ["party", "aud:root", "aud:new_jain"]);
  assert.ok(s5.changes[1].op.kind === "audience" && s5.changes[1].op.audience.rules.includes("veg"));
  assert.equal(s5.hold, undefined, "Half is covered by the count of four");

  const naan = await serve("40 butter naan", reply({ changes: [change({ op: "order", phrase: "butter naan", qty: 40, evidence: "40 butter naan" })] }), CONTEXTS.partyOf4());
  assert.equal(naan.changes.length, 0);
  const cq = naan.questions[0];
  assert.ok(cq.kind === "confirm_qty" && cq.said === 40 && cq.suggest >= 1 && cq.suggest <= 4 && cq.change.op.kind === "stage");

  const pcs = await serve("Chicken seekh kebab, just two pieces", reply({ changes: [change({ op: "order", phrase: "chicken seekh kebab", qty: 2, unit: "pieces", evidence: "Chicken seekh kebab, just two pieces" })] }));
  assert.ok(pcs.changes[0].op.kind === "stage" && pcs.changes[0].op.lines[0].qty === 1);
});

test("serve: 'make it three' with two lines asks which; with one line it targets that line at its version", async () => {
  const two = await serve("Make it three", reply({ changes: [change({ op: "set_qty", qty: 3, evidence: "Make it three" })] }), CONTEXTS.twoLines());
  assert.equal(two.changes.length, 0);
  assert.ok(two.questions[0].kind === "which_line" && two.questions[0].options.length === 2);
  const one = await serve("Make it three", reply({ changes: [change({ op: "set_qty", qty: 3, evidence: "Make it three" })] }), CONTEXTS.oneLine());
  assert.deepEqual(one.changes[0].target, { id: "ln_paneer", ver: 1 });
  assert.ok(one.changes[0].op.kind === "setQty" && one.changes[0].op.qty === 3);
});

test("serve: relaxing a restriction is only ever proposed, for the guest to confirm with a tap", async () => {
  const m = run(meal(), { kind: "constraint", constraint: { id: "con_v", subject: "meal", type: "diet", value: "veg", strength: "restriction", confirmed: true, source: guest } });
  const r = await serve("Actually we can have chicken now", reply({ changes: [change({ op: "relax", constraintType: "diet", value: "veg", evidence: "we can have chicken now" })] }), compactContext(m));
  assert.equal(r.changes.length, 0);
  const qn = r.questions[0];
  assert.ok(qn.kind === "confirm_relax" && qn.change.op.kind === "constraint" && qn.change.op.remove === true && qn.change.op.constraint.confirmed === false);
  // Applied as it stands, the phone's reducer refuses it: only a guest tap marks it confirmed.
  assert.equal(rebase([qn.change], m).conflicts[0].problem, "needs_confirmation");
});

test("serve: an allergy the reply missed holds the whole table and asks; an ack with numbers is dropped", async () => {
  const r = await serve("Two veg biryani, and no nuts, my wife has an allergy", reply({ ack: "Got 2 biryani", changes: [change({ op: "order", phrase: "veg biryani", qty: 2, evidence: "Two veg biryani" })] }));
  assert.equal(r.ack, undefined);
  assert.deepEqual(r.hold?.terms, ["nuts", "allergy"]);
  const cons = r.changes.filter((c) => c.op.kind === "constraint").map((c) => (c.op.kind === "constraint" ? [c.op.constraint.value, c.op.constraint.subject, c.op.constraint.source.kind] : null));
  assert.deepEqual(cons.sort(), [["peanut", "meal", "host"], ["tree_nut", "meal", "host"]]);
  assert.ok(r.intents.includes("clarify"));
  // On the meal, the table is held until the server view releases it.
  const rb = rebase(r.changes, meal());
  assert.ok(rb.preview.holds.some((h) => h.scope === "table" && !h.releasedAt));
});

test("serve: 'neither' turns down only what's showing; 'different' turns down nothing; both keep the order", async () => {
  const ctx = CONTEXTS.sixWithTasks();
  const neither = await serve("Neither of those for the vegans", reply({ changes: [change({ op: "neither", targetRef: "task_vegan", evidence: "Neither of those" })] }), ctx);
  assert.deepEqual(neither.changes.map((c) => c.op), [{ kind: "browse", taskId: "task_vegan", reject: ["veg-crispy", "french-fries"] }]);
  const diff = await serve("Something different", reply({ changes: [change({ op: "more", for: ["aud_vegan"], evidence: "Something different" })] }), { ...ctx, pendingQuestion: { taskId: "task_vegan", questionId: "q1" } });
  assert.deepEqual(diff.changes.map((c) => c.op), [{ kind: "browse", taskId: "task_vegan", reject: [] }]);
  const vague = await serve("No thanks", reply({ changes: [change({ op: "decline", evidence: "No thanks" })] }), ctx);
  assert.equal(vague.changes.length, 0);
  assert.ok(vague.questions[0].kind === "which_task" && vague.questions[0].options.length === 2);
});

test("serve: a change that breaks its op's rules is dropped and the turn asks", async () => {
  const r = await serve("hmm", reply({ changes: [change({ op: "order", phrase: null }), change({ ref: "c2", op: "step", qty: 0 })] }));
  assert.equal(r.changes.length, 0);
  assert.equal(r.dropped, 2);
  assert.ok(r.intents.includes("clarify"));
});

test("serve: the parsed reply is only included for evaluation builds", async () => {
  const off = await serveTurn(envelope("two naan"), null, deps(reply()));
  assert.ok("body" in off && off.body.stageA === undefined);
  const on = await serveTurn(envelope("two naan"), null, { ...deps(reply({ transcript: "two naan" })), debug: true });
  assert.ok("body" in on && on.body.stageA?.transcript === "two naan");
});

// ---------- context, browse, audio ----------

test("compact context: names the draft round and the dishes on the last view", () => {
  const m = run(meal(), stage("round_a", [{ dishId: "paneer-tikka", qty: 1 }]));
  const c = compactContext({ ...m, turns: [{ turnId: "t1", input: { kind: "text" }, program: "x", status: "active", generated: "composer", actionMap: { a1: { kind: "intent", intent: "compare", dishIds: ["veg-crispy", "french-fries"] } } }] });
  assert.equal(c.draftRoundId, "round_a");
  assert.deepEqual(c.lastView, ["veg-crispy", "french-fries"]);
});

test("browse: next page, the named dishes turned down, task kept open, undoable", () => {
  const m = run(meal(), { kind: "openTask", task: { id: "t", audienceIds: ["aud_table"], purpose: "suggest", course: null, prefs: {}, status: "open", shown: ["a", "b"], rejected: [], page: 0 } });
  const n = run(m, { kind: "browse", taskId: "t", reject: ["a", "b"] });
  assert.deepEqual(n.tasks[0].rejected, ["a", "b"]);
  assert.equal(n.tasks[0].page, 1);
  assert.equal(n.tasks[0].status, "open");
  const u = run(n, { kind: "undo" });
  assert.deepEqual(u.tasks[0], m.tasks[0]);
});

test("audio: a PCM WAV of 30 seconds or less", () => {
  const wav = (seconds: number) => {
    const rate = 8000;
    const b = new Uint8Array(44 + seconds * rate * 2);
    const v = new DataView(b.buffer);
    b.set([82, 73, 70, 70], 0);
    b.set([87, 65, 86, 69], 8);
    v.setUint32(28, rate * 2, true);
    return b;
  };
  assert.equal(wavProblem(wav(3)), null);
  assert.equal(wavProblem(wav(31)), "too_long");
  assert.equal(wavProblem(new Uint8Array(100)), "format");
});

test("prep: the server-safe resolvePrep agrees with table.ts on every dish", async () => {
  const { MENU } = await import("../src/data/menu");
  const table = await import("../src/lib/table");
  const meal = await import("../src/lib/meal/prep");
  for (const d of MENU) for (const p of [null, "jain", "vegan"] as const) assert.equal(meal.resolvePrep(d, p), table.resolvePrep(d, p), `${d.id} ${p}`);
});

test("turn schema: the provider form has one type per field, nullable flags and no nulls in enums", () => {
  const s = JSON.stringify(providerSchema());
  assert.ok(!s.includes('"null"') && !s.includes("null]") && !s.includes("additionalProperties") && !s.includes("maxItems") && !s.includes("minimum"));
  const p = providerSchema() as { properties: { ack: { type: string; nullable: boolean; description: string }; changes: { items: { properties: { constraintType: { enum: string[]; nullable: boolean } } } } } };
  assert.deepEqual(p.properties.ack, { type: "string", nullable: true, description: p.properties.ack.description });
  assert.equal(p.properties.changes.items.properties.constraintType.nullable, true);
  assert.ok(!JSON.stringify(providerSchema(undefined, true)).includes("description"));
});

test("recordings: a minified reply expands back to the same reply", async () => {
  const { minifyReply, expandReply } = await import("../src/lib/meal/turn/eval/record");
  const r = reply({ transcript: "two naan", partyTotal: 2, changes: [change({ op: "order", phrase: "naan", qty: 2, evidence: "two naan" })], next: { focus: "breads", decision: null } });
  assert.deepEqual(expandReply(JSON.parse(JSON.stringify(minifyReply(r, "two naan"))), "two naan"), r);
  const v = reply({ status: "unclear", transcript: "…" });
  assert.deepEqual(expandReply(minifyReply(v, null), null), v);
});

test("serve: an ack with number words is dropped too", async () => {
  const r = await serve("Two plates of paneer tikka", reply({ ack: "Got it, two plates of paneer tikka", changes: [change({ op: "order", phrase: "paneer tikka", qty: 2, unit: "plates", evidence: "Two plates of paneer tikka" })] }));
  assert.equal(r.ack, undefined);
  const ok = await serve("Paneer tikka please", reply({ ack: "Paneer tikka for the table, coming up", changes: [change({ op: "order", phrase: "paneer tikka", evidence: "Paneer tikka please" })] }));
  assert.equal(ok.ack, "Paneer tikka for the table, coming up");
});

test("serve: 'two Jain masala papad' with the Jain word moved to a diet note still orders the Jain version", async () => {
  const r = await serve("Two Jain Masala Papad", reply({ changes: [change({ op: "order", phrase: "Masala Papad", qty: 2, constraintType: "diet", value: "jain", evidence: "Two Jain Masala Papad" })] }));
  assert.ok(r.changes[0].op.kind === "stage" && r.changes[0].op.lines[0].dishId === "jain-masala-papad");
  const plain = await serve("Two Masala Papad", reply({ changes: [change({ op: "order", phrase: "Masala Papad", qty: 2, evidence: "Two Masala Papad" })] }));
  assert.ok(plain.changes[0].op.kind === "stage" && plain.changes[0].op.lines[0].dishId === "masala-papad");
});

test("serve: the model's pick of a line is only taken when the words name it", async () => {
  const guess = await serve("Make it three", reply({ changes: [change({ op: "set_qty", qty: 3, targetRef: "ln_paneer", evidence: "Make it three" })] }), CONTEXTS.twoLines());
  assert.equal(guess.changes.length, 0);
  assert.equal(guess.questions[0].kind, "which_line");
  const named = await serve("Make the paneer three", reply({ changes: [change({ op: "set_qty", qty: 3, targetRef: "ln_paneer", evidence: "Make the paneer three" })] }), CONTEXTS.twoLines());
  assert.ok(named.changes[0].op.kind === "setQty" && named.changes[0].op.lineId === "ln_paneer");
});

test("serve: a dish put on the whole table that doesn't suit everyone asks who it's for", async () => {
  const m = run(meal(), { kind: "party", total: 6, source: guest }, aud({ id: "J", count: 2, relation: { kind: "subset", of: ["aud_table"] }, rules: ["jain"] }));
  const r = await serve("Two plates of chicken lollipop", reply({ changes: [change({ op: "order", phrase: "chicken lollipop", qty: 2, for: ["aud_table"], evidence: "Two plates of chicken lollipop" })] }), compactContext(m));
  assert.equal(r.changes.length, 0);
  const qn = r.questions[0];
  // The Jain pair is a subset of the table, so "the other four" is offered as a group the guest can confirm.
  assert.ok(qn.kind === "which_audience" && qn.qty === 2 && qn.rest?.op.kind === "audience" && qn.rest.op.audience.count === 4);
});

test("serve: a limit that rides on a suggestion becomes its own restriction; a budget is always the meal's", async () => {
  const r = await serve("Spicy starters under 1,500", reply({ changes: [change({ op: "suggest", for: ["aud_table"], course: "starter", taste: "spicy", constraintType: "budget", value: "1500", strength: "restriction", evidence: "Spicy starters under 1,500" })] }));
  // Vague spice asks the level first; the suggestion opens once it is picked.
  assert.deepEqual(r.changes.map((c) => c.op.kind), ["constraint"]);
  assert.deepEqual(r.questions.map((q) => q.kind), ["spice_level"]);
  const c = r.changes[0].op;
  assert.ok(c.kind === "constraint" && c.constraint.type === "budget" && c.constraint.value === 150000 && c.constraint.subject === "meal");
});

test("serve: the 'veg' in a dish's name is not a diet rule for the table", async () => {
  const r = await serve("Two veg spring roll", reply({ changes: [change({ op: "order", phrase: "spring roll", qty: 2, evidence: "Two veg spring roll" }), change({ ref: "c2", op: "restrict", for: ["aud_table"], constraintType: "diet", value: "veg", evidence: "veg spring roll" })] }));
  assert.deepEqual(r.changes.map((c) => c.op.kind), ["stage"]);
});

// Task 1 acceptance script. The server, dispatcher, store, validator and brief all run for real.
const turn1 = "We're four. Two of us are vegan. Get two masala chaas, and suggest a smoky starter for the vegans and something with paneer for the others.";
const turn2 = "Neither of those for the vegans, anything else? And add one paneer tikka for the others.";
const firstReply = () => reply({
  partyTotal: 4,
  audiences: [
    { ref: "vegans", relation: "subset", of: ["aud_table"], count: 2, rules: ["vegan"], evidence: "Two of us are vegan" },
    { ref: "others", relation: "partition", of: ["aud_table"], count: 2, rules: [], evidence: "for the others" },
  ],
  changes: [
    change({ ref: "drinks", op: "order", phrase: "masala chaas", qty: 2, evidence: "Get two masala chaas" }),
    change({ ref: "veganIdeas", op: "suggest", for: ["vegans"], course: "starter", taste: "smoky", evidence: "suggest a smoky starter for the vegans" }),
    change({ ref: "otherIdeas", op: "suggest", for: ["others"], ingredient: "paneer", evidence: "something with paneer for the others" }),
  ],
});
const secondReply = (ids: TurnResponse["idMap"], op: "suggest" | "neither") => reply({
  changes: [
    change({ ref: "ideas", op, for: [ids.vegans], targetRef: op === "neither" ? ids.veganIdeas : null, evidence: "Neither of those for the vegans, anything else?" }),
    change({ ref: "add", op: "order", for: [ids.others], phrase: "paneer tikka", qty: 1, evidence: "add one paneer tikka for the others" }),
  ],
});

async function say(text: string, answer: StageAReply) {
  __setPost(async ({ json }) => {
    const result = await serveTurn(json, null, deps(answer));
    return "body" in result ? result.body : { error: result.error };
  });
  try {
    const { response, held } = await sendTurn({ text });
    assert.equal(held, 0);
    assert.ok(response && response.status === "ok", JSON.stringify(response));
    assert.ok(activeTurn(getMeal())?.program);
    return response;
  } finally {
    __setPost(null);
  }
}

function freshTable() {
  __resetMealStore();
  hydrateMeal("7");
  startNewMeal();
}

async function speakTurn(answer: StageAReply) {
  freshTable();
  __setPost(async ({ json }) => {
    const result = await serveTurn(json, new Uint8Array(64), deps(answer));
    return "body" in result ? result.body : { error: result.error };
  });
  try {
    await sendTurn({ audio: new Blob(["voice"]) });
    return activeTurn(getMeal())!;
  } finally {
    __setPost(null);
  }
}

const spokenOrder = (unclear = false) => reply({ unclear, transcript: "One pav bhaji",
  changes: [change({ op: "order", phrase: "pav bhaji", qty: 1, evidence: "One pav bhaji" })] });

test("clear spoken order goes straight into the tray with its transcript and Undo", async () => {
  const turn = await speakTurn(spokenOrder());
  assert.equal(turn.input.text, "One pav bhaji");
  assert.equal(turn.facts?.h_heard, undefined);
  assert.equal(getMeal().lines[0].dishId, "pav-bhaji");
  assert.ok(undo().ok);
  assert.equal(getMeal().lines.length, 0);
});

test("a spoken allergy waits for confirmation, a typed allergy never does", async () => {
  const transcript = "I am allergic to peanuts";
  const allergy = reply({ transcript, changes: [change({ op: "restrict", constraintType: "allergy", value: "peanut", evidence: transcript })] });
  assert.equal((await speakTurn(allergy)).facts?.h_heard?.kind, "heard");
  assert.equal(getMeal().constraints.length, 0);
  assert.ok(tap("q_heard_yes").ok);
  assert.equal(getMeal().constraints[0].type, "allergy");
  freshTable();
  await say(transcript, allergy);
  assert.equal(activeTurn(getMeal())?.facts?.h_heard, undefined);
  assert.equal(getMeal().constraints[0].type, "allergy");
});

test("unclear speech requires confirmation even for one resolved dish", async () => {
  const turn = await speakTurn(spokenOrder(true));
  assert.equal(turn.facts?.h_heard?.kind, "heard");
  assert.equal(getMeal().lines.length, 0);
  assert.ok(tap("q_heard_yes").ok);
  assert.equal(getMeal().lines[0].dishId, "pav-bhaji");
});

const currentView = () => buildView({ meal: getMeal(), turnId: activeTurn(getMeal())!.turnId, newLineId: (id) => id });
const othersChips = () => {
  const { brief, actionMap } = currentView();
  return brief.questions.flatMap((q) => q.options.filter((id) => {
    const a = actionMap[id];
    return "label" in a && a.label === "For the other two";
  }));
};

// Show exactly two cards from each offer, so the test can distinguish what was seen from the full action map.
async function firstTurn() {
  freshTable();
  setComposeMode("a+b");
  __setPostB(async ({ tasks }) => {
    const lines = [`root = Turn("Here are some ideas.", [${tasks.map((t) => t.section).join(", ")}])`];
    for (const task of tasks) {
      const cards = task.offer.slice(0, 2);
      lines.push(`${task.section} = DietMix("${task.taskId}", [${cards.map((c) => c.card).join(", ")}], ["${task.options.at(-1)!}"])`);
      for (const c of cards) lines.push(`${c.card} = DishCard("${task.taskId}", "${c.dishId}", "full", @Do("${c.choose}"))`);
    }
    return { program: lines.join("\n"), ms: 1 };
  });
  try {
    const r = await say(turn1, firstReply());
    assert.equal(activeTurn(getMeal())?.generated, "model");
    return r.idMap;
  } finally {
    setComposeMode("a+composer");
    __setPostB(null);
  }
}

test("D8: the two acceptance turns show one request, keep chaas visible and retire the fulfilled summary", async () => {
  const ids = await firstTurn();
  const first = activeTurn(getMeal())!;
  assert.equal(first.focus, ids.veganIdeas);
  assert.equal(first.program!.match(/DietMix\(/g)?.length, 1);
  assert.match(first.program!, /ChoiceChips\(/);
  assert.equal(first.actionMap[`f_${ids.otherIdeas}`]?.kind, "intent");
  assert.match(first.program!, /The other two · 3 ideas/);
  assert.deepEqual(getMeal().tasks.find((t) => t.id === ids.otherIdeas)?.shown, []);
  assert.equal(othersChips().length, 1);

  await say(turn2, secondReply(ids, "neither"));
  const second = activeTurn(getMeal())!;
  assert.equal(second.focus, ids.veganIdeas);
  assert.equal(second.program!.match(/DietMix\(/g)?.length, 1);
  assert.doesNotMatch(second.program!, /OpenTasks/);
  assert.match(second.program!, /ChoiceChips\(/);
  assert.equal(othersChips().length, 1);
});

test("D2: stage A retains paneer and smoky on their own tasks", async () => {
  const ids = await firstTurn();
  const tasks = getMeal().tasks;
  assert.deepEqual(tasks.find((t) => t.id === ids.otherIdeas)?.prefs, { ingredient: "paneer" });
  assert.deepEqual(tasks.find((t) => t.id === ids.veganIdeas)?.prefs, { taste: "smoky" });
  assert.match(stageAMessage(compactContext(getMeal()), turn2), /ingredient "paneer"/);
});

for (const op of ["suggest", "neither"] as const) {
  test(`D5/D6: ${op} rejects the visible vegan pair and a named order fulfils only the others' task`, async () => {
    const ids = await firstTurn();
    const seen = getMeal().tasks.find((t) => t.id === ids.veganIdeas)!.visible!.ids;
    assert.equal(seen.length, 2);
    await say(turn2, secondReply(ids, op));
    const m = getMeal();
    assert.equal(m.tasks.length, 2);
    assert.equal(m.tasks.find((t) => t.id === ids.otherIdeas)?.status, "fulfilled");
    assert.deepEqual(m.lines.map((l) => [l.dishId, l.qty, l.audienceIds]), [["paneer-tikka", 1, [ids.others]]]);
    const vegan = m.tasks.find((t) => t.id === ids.veganIdeas)!;
    assert.equal(vegan.page, 1);
    assert.deepEqual(vegan.rejected, seen);
    const tasks = currentView().brief.tasks;
    assert.deepEqual(tasks.map((t) => t.taskId), [vegan.id]);
    assert.ok(tasks[0].visible.length);
    for (const id of seen) assert.ok(!tasks[0].eligible.includes(id) && !tasks[0].offer.includes(id) && !tasks[0].visible.includes(id));
  });
}

test("D5: a refinement merges prefs without rejecting previous cards, and neither rejects only the new page", async () => {
  const ids = await firstTurn();
  const more = change({ op: "suggest", for: [ids.vegans], ingredient: "corn", evidence: "Something with corn for the vegans" });
  await say(more.evidence, reply({ changes: [more] }));
  const task = getMeal().tasks.find((t) => t.id === ids.veganIdeas)!;
  assert.deepEqual(task.prefs, { taste: "smoky", ingredient: "corn" });
  assert.deepEqual(task.rejected, []);
  assert.ok(task.shown.length > task.visible!.ids.length);
  await say(turn2, secondReply(ids, "neither"));
  assert.deepEqual(getMeal().tasks.find((t) => t.id === ids.veganIdeas)?.rejected, task.visible!.ids);
});

test("D6: ingredient or taste breaks a tie between compatible requests, including nested audience sets", async () => {
  const ctx = CONTEXTS.sixWithTasks();
  const order = reply({ changes: [change({ op: "order", phrase: "paneer tikka", for: ["aud_rest"], evidence: "paneer tikka for the others" })] });
  for (const prefs of [{ ingredient: "Paneer" }, { taste: "smoky" }]) {
    const base = { ...ctx.tasks[0], audienceIds: ["aud_rest"], course: null };
    const match = { ...base, id: "match", audienceIds: ["aud_rest", "aud_jain"], course: "starter", prefs };
    const r = await serve("Paneer tikka for the others", order, { ...ctx, tasks: [base, match] });
    const op = r.changes[0].op;
    assert.ok(op.kind === "stage" && op.fulfils === match.id);
  }
});

test("Stage A: the remaining group is explicit even if its suggestion lost the ref", async () => {
  const prompt = stageAMessage(CONTEXTS.empty(), null);
  for (const words of ["for the others", "the rest", "everyone else"]) {
    assert.ok(prompt.includes(words));
    const a = firstReply();
    a.audiences[1].evidence = words;
    a.changes[2].evidence = "something with paneer " + words;
    a.changes[2].for = [];
    const r = await serve(turn1.replace("for the others", words), a);
    const task = r.changes.find((c) => c.id === "c:otherIdeas")?.op;
    assert.ok(task?.kind === "openTask");
    assert.deepEqual(task.task.audienceIds, [r.idMap.others]);
    assert.ok(r.questions.some((q) => q.kind === "which_audience" && q.dishId === "chaas"));
  }
  assert.match(prompt, /Set changes\.for .*never leave it empty/);
});

test("D6: a matching preference can fulfil a different course for the same group or the whole table", async () => {
  const ctx = CONTEXTS.sixWithTasks();
  const unrestricted = { ...ctx, audiences: ctx.audiences.map((a) => ({ ...a, rules: [] })) };
  const task = { ...ctx.tasks[0], audienceIds: ["aud_rest"], course: "main" };
  for (const prefs of [{ ingredient: "paneer" }, { taste: "smoky" }]) {
    for (const target of [["aud_rest"], ["aud_table"], [], ["aud_vegan"]]) {
      const order = change({ op: "order", phrase: "paneer tikka", evidence: "Paneer tikka", for: target });
      const r = await serve(order.evidence, reply({ changes: [order] }), { ...unrestricted, tasks: [{ ...task, prefs }] });
      const op = r.changes[0].op;
      assert.ok(op.kind === "stage");
      assert.equal(op.fulfils, target[0] === "aud_vegan" ? undefined : task.id);
    }
  }
  const all = change({ op: "order", phrase: "paneer tikka", evidence: "Paneer tikka" });
  const match = { ...task, prefs: { ingredient: "paneer" } };
  for (const tasks of [[{ ...task, prefs: { taste: "crispy" } }], [match, { ...match, id: "tie" }]]) {
    const r = await serve(all.evidence, reply({ changes: [all] }), { ...unrestricted, tasks });
    assert.ok(r.changes[0].op.kind === "stage" && !r.changes[0].op.fulfils);
  }
  const blocked = await serve(all.evidence, reply({ changes: [all] }), { ...ctx, tasks: [{ ...match, audienceIds: ["aud_vegan"] }] });
  assert.ok(!blocked.changes.some((c) => c.op.kind === "stage"));
});

test("D4: the chaas chip survives turn two and reload, and Undo restores an answerable chip", async () => {
  const ids = await firstTurn();
  const [pending] = getMeal().pending;
  assert.equal(pending.kind, "which_audience");
  assert.equal(pending.askedTurnId, activeTurn(getMeal())!.turnId);
  assert.equal(othersChips().length, 1);
  await say(turn2, secondReply(ids, "suggest"));
  __resetMealStore();
  hydrateMeal("7");
  assert.deepEqual(getMeal().pending, [pending]);
  const chips = othersChips();
  assert.equal(chips.length, 1);
  assert.ok(activeTurn(getMeal())?.program?.includes(chips[0]));
  assert.ok(tap(chips[0]).ok);
  const m = getMeal();
  assert.deepEqual(m.pending, []);
  assert.deepEqual(m.lines.map((l) => [l.dishId, l.qty, l.audienceIds]), [["paneer-tikka", 1, [ids.others]], ["chaas", 2, [ids.others]]]);
  assert.equal(m.rounds.length, 1);
  assert.deepEqual(othersChips(), []);
  assert.ok(undo().ok);
  assert.deepEqual(getMeal().pending, [pending]);
  assert.deepEqual(getMeal().lines.map((l) => l.dishId), ["paneer-tikka"]);
  assert.ok(tap(othersChips()[0]).ok);
  assert.equal(getMeal().lines.filter((l) => l.dishId === "chaas").length, 1);
});

test("D4: only a successful named order for the same dish supersedes the question", async () => {
  const ids = await firstTurn();
  const named = (id: string) => reply({ changes: [change({ op: "order", phrase: "masala chaas", qty: 2, for: [id], evidence: "two masala chaas" })] });
  await say("Two masala chaas for the vegans", named(ids.vegans));
  assert.equal(othersChips().length, 1);
  await say("Two masala chaas for the others", named(ids.others));
  assert.deepEqual(getMeal().pending, []);
  assert.deepEqual(getMeal().lines.map((l) => [l.dishId, l.qty]), [["chaas", 2]]);
  assert.ok(undo().ok);
  assert.equal(othersChips().length, 1);
  assert.equal(getMeal().lines.length, 0);
});

test("D1: each dish gets one independent chip for the same existing group", async () => {
  freshTable();
  const r = firstReply();
  r.changes.push(change({ ref: "extra", op: "order", phrase: "paneer tikka", qty: 1, evidence: "and one paneer tikka" }));
  const { questions, idMap } = await say(`${turn1} And one paneer tikka.`, r);
  assert.equal(questions.length, 2);
  for (const q of questions) {
    assert.ok(q.kind === "which_audience");
    assert.equal(q.rest, undefined);
    assert.deepEqual(q.options, [idMap.others]);
  }
  assert.equal(getMeal().audiences.filter((a) => a.relation.kind === "partition" && !a.rules.length).length, 1);
  const [first] = othersChips();
  assert.equal(othersChips().length, 1);
  assert.ok(tap(`fq_q_${questions[1].id}`).ok);
  assert.ok(!activeTurn(getMeal())!.actionMap[first], "hidden question cannot be answered");
  const second = Object.entries(activeTurn(getMeal())!.actionMap).filter(([, a]) => "label" in a && a.label === "For the other two");
  assert.equal(second.length, 1);
  assert.ok(tap(second[0][0]).ok);
  assert.deepEqual(othersChips(), [first]);
  assert.equal(getMeal().lines.length, 1);
  assert.ok(tap(first).ok);
  assert.deepEqual(getMeal().lines.map((l) => l.audienceIds), [[idMap.others], [idMap.others]]);
  assert.deepEqual(getMeal().pending, []);
});

test("D1: either question can create the proposed remainder and the other reuses it", async () => {
  freshTable();
  const r = firstReply();
  r.audiences.pop();
  r.changes = [r.changes[0], change({ ref: "extra", op: "order", phrase: "paneer tikka", qty: 1, evidence: "one paneer tikka" })];
  const { questions } = await say("We're four. Two of us are vegan. Get two masala chaas and one paneer tikka.", r);
  const [a, b] = questions;
  assert.ok(a.kind === "which_audience" && b.kind === "which_audience" && a.rest && b.rest);
  assert.deepEqual(a.options, b.options);
  assert.equal(a.options.length, 1);
  const [first] = othersChips();
  assert.equal(othersChips().length, 1);
  assert.ok(tap(`fq_q_${b.id}`).ok);
  assert.ok(tap(`q_${b.id}_0`).ok);
  assert.equal(activeTurn(getMeal())!.actionMap[first].kind, "op", "no second audience write");
  assert.ok(tap(first).ok);
  assert.equal(getMeal().audiences.filter((x) => x.relation.kind === "partition").length, 1);
  assert.deepEqual(getMeal().lines.map((l) => l.audienceIds), [a.options, a.options]);
});

test("D4: leave it out resolves a question, Undo restores it, and notices stay on their original turn", async () => {
  const ids = await firstTurn();
  const skip = currentView().brief.questions[0].options.find((id) => id.endsWith("_skip"))!;
  assert.ok(tap(skip).ok);
  assert.deepEqual(getMeal().pending, []);
  assert.ok(undo().ok);
  assert.equal(othersChips().length, 1);
  const refused = change({ op: "order", phrase: "paneer tikka", for: [ids.vegans], evidence: "paneer tikka for the vegans" });
  await say(refused.evidence, reply({ changes: [refused] }));
  assert.match(activeTurn(getMeal())!.program!, /WaiterVoice/);
  assert.deepEqual(getMeal().pending.map((p) => p.kind), ["which_audience"]);
  await say(turn2, secondReply(ids, "neither"));
  assert.doesNotMatch(activeTurn(getMeal())!.program!, /"refused"/);
  assert.equal(othersChips().length, 1);
});

test("D1/D4: a fresh ref for the others reuses the group, and two named lines resolve chaas once", async () => {
  const ids = await firstTurn();
  const r = reply({
    audiences: [{ ref: "again", relation: "partition", of: ["aud_table"], count: 2, rules: [], evidence: "for the others" }],
    changes: ["first", "second"].map((ref) => change({ ref, op: "order", phrase: "masala chaas", qty: 1, for: ["again"], evidence: "one masala chaas" })),
  });
  await say("One masala chaas and one more masala chaas for the others", r);
  assert.deepEqual(getMeal().lines.map((l) => l.audienceIds), [[ids.others], [ids.others]]);
  assert.deepEqual(getMeal().pending, []);
});

test("D4: a quantity correction question stays answerable on the existing line", async () => {
  freshTable();
  await say("One masala chaas", reply({ changes: [change({ op: "order", phrase: "masala chaas", qty: 1, evidence: "One masala chaas" })] }));
  await say("Make it 40", reply({ changes: [change({ op: "set_qty", qty: 40, evidence: "Make it 40" })] }));
  await say("We're four", reply({ partyTotal: 4 }));
  const [q] = currentView().brief.questions;
  assert.equal(getMeal().pending[0].kind, "confirm_qty");
  assert.ok(tap(q.options[0]).ok);
  assert.deepEqual(getMeal().lines.map((l) => l.qty), [4]);
  assert.deepEqual(getMeal().pending, []);
});

test("D1: live reply describes both pairs as subsets and the chaas shares the Paneer Tikka group", async () => {
  freshTable();
  const r = firstReply();
  r.audiences[1].relation = "subset";
  const { idMap, questions } = await say(turn1, r);
  const [q] = questions;
  assert.ok(q.kind === "which_audience");
  assert.deepEqual(q.options, [idMap.others]);
  assert.equal(q.rest, undefined);
  assert.equal(othersChips().length, 1);

  await say(turn2, secondReply(idMap, "neither"));
  const chips = othersChips();
  assert.equal(chips.length, 1);
  assert.ok(tap(chips[0]).ok);
  assert.equal(getMeal().audiences.length, 3, "the table and two pairs");
  assert.deepEqual(getMeal().lines.map((l) => [l.dishId, l.qty, l.audienceIds]), [
    ["paneer-tikka", 1, [idMap.others]], ["chaas", 2, [idMap.others]],
  ]);
  assert.deepEqual(getMeal().pending, []);
  assert.ok(undo().ok);
  __resetMealStore();
  hydrateMeal("7");
  assert.deepEqual(othersChips(), chips);
  assert.deepEqual(getMeal().lines.map((l) => l.dishId), ["paneer-tikka"]);
});

test("D1: a later subset for the others replaces an unconfirmed group on an older question", async () => {
  freshTable();
  const r = firstReply();
  const others = r.audiences.pop()!;
  r.changes = r.changes.slice(0, 1);
  await say("We're four. Two of us are vegan. Get two masala chaas.", r);
  const [q] = getMeal().pending;
  assert.ok(q.payload.kind === "which_audience" && q.payload.rest);
  const { idMap } = await say("Paneer tikka for the others", reply({
    audiences: [{ ...others, relation: "subset" }],
    changes: [change({ op: "order", phrase: "paneer tikka", for: [others.ref], evidence: "Paneer tikka for the others" })],
  }));
  assert.ok(tap(othersChips()[0]).ok);
  assert.deepEqual(getMeal().lines.map((l) => l.audienceIds), [[idMap.others], [idMap.others]]);
});

test("Task 3: both turns explain the smoky fallback, rank paneer, then offer fresh vegan starters warmly", async () => {
  const ids = await firstTurn();
  const before = getMeal().tasks.find((t) => t.id === ids.veganIdeas)!.visible!.ids;
  assert.deepEqual(activeTurn(getMeal())?.facts?.n_waiter, { kind: "note", text: "No smoky starter suits the two vegans. Here are the closest. I've noted a table of 4, noted 2 vegan guests, noted 2 other guests, looked for smoky starters for the two vegans, and looked for paneer ideas for the other two." });
  assert.ok(tap(`f_${ids.otherIdeas}`).ok);
  const paneer = getMeal().tasks.find((t) => t.id === ids.otherIdeas)!.visible!.ids;
  assert.ok(paneer.length && paneer.every((id) => DISH_BY_ID[id].ingredient === "paneer" && !id.startsWith("jain-")));
  assert.ok(tap(`f_${ids.veganIdeas}`).ok);
  const r = await say(turn2, { ...secondReply(ids, "neither"), ack: "Got it, rejecting those suggestions." });
  assert.equal(r.ack, "Sure, let me find some other ideas.");
  const after = getMeal().tasks.find((t) => t.id === ids.veganIdeas)!.visible!.ids;
  assert.ok(after.length && after.every((id) => !before.includes(id) && DISH_BY_ID[id].vegan === "yes"));
  assert.ok([...before, ...after].every((id) => !id.startsWith("jain-")));
  assert.deepEqual(activeTurn(getMeal())?.facts?.n_waiter, { kind: "note", text: "Sure, here are other vegan starters. I've looked for different starters for the two vegans and added the Paneer Tikka for the other two." });
  assert.equal(othersChips().length, 1);
  assert.equal(getMeal().lines[0].dishId, "paneer-tikka");
});

test("the interim acknowledgement drops the forbidden word even outside a browse", async () => {
  const r = await serve("Paneer tikka please", reply({ ack: "REJECTING those.", changes: [change({ op: "order", phrase: "paneer tikka", qty: 1, evidence: "Paneer tikka" })] }));
  assert.equal(r.ack, undefined);
});

test("DishCard: sending another turn opens the next request and clears the stepper", async () => {
  const ids = await firstTurn();
  const choice = Object.keys(activeTurn(getMeal())!.actionMap).find((key) => key.startsWith(`c_${ids.veganIdeas}_`))!;
  assert.ok(tap(choice).ok);
  assert.equal(activeTurn(getMeal())!.facts?.added?.kind, "added");
  assert.equal(getMeal().tasks.find((t) => t.id === ids.otherIdeas)?.shown.length, 0);
  await say("What else?", reply({ transcript: "What else?", intents: ["review"] }));
  const turn = activeTurn(getMeal())!;
  assert.equal(turn.facts?.added, undefined);
  assert.equal(turn.focus, ids.otherIdeas);
  assert.match(turn.program!, /DietMix/);
  assert.ok(getMeal().tasks.find((t) => t.id === ids.otherIdeas)!.shown.length);
});
