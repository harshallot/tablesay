// The experiment's runner on recorded replies: the six-person session typed, as the composer arm, ends in the
// labelled meal state, with no wrong-audience dish on any screen and no dietary escape.
import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { __setPost } from "../src/lib/meal/dispatch";
import { hydrateMeal, __resetMealStore, getMeal } from "../src/lib/meal/store";
import { runSession, stageBMetrics, type StepRecord } from "../src/lib/meal/turn/eval/arms";
import { CASES } from "../src/lib/meal/turn/eval/corpus";
import { expandReply } from "../src/lib/meal/turn/eval/record";
import { checkFacts, SESSION_BY_KEY, SESSIONS } from "../src/lib/meal/turn/eval/sessions";
import { serveTurn } from "../src/lib/meal/turn/serve";

const typed = JSON.parse(readFileSync("tests/fixtures/v4/replies/typed.json", "utf8"));

test("forty sessions, fifteen of them also spoken, each with a hand-labelled end state", () => {
  assert.equal(SESSIONS.length, 40);
  assert.equal(SESSIONS.filter((s) => s.voice).length, 15);
  assert.equal(new Set(SESSIONS.map((s) => s.key)).size, 40);
  assert.equal(SESSIONS.filter((s) => s.group === "paraphrase").length, 20);
  for (const s of SESSIONS) assert.ok(Object.keys(s.expect).length, s.key);
});

test("the six-person session, typed, composer arm, on the phase 2 recordings", async () => {
  __resetMealStore();
  hydrateMeal("7");
  // The recorded replies were made in contexts with fixed ids; map them onto this run's ids.
  const byText = Object.fromEntries(CASES.filter((c) => c.group === "six").map((c) => [c.text, c.key]));
  __setPost(async ({ json }) => {
    const text = (json as { input: { text: string } }).input.text;
    const m = getMeal();
    const jain = m.audiences.find((a) => a.rules.includes("jain") && a.count === 2);
    const vegan = m.audiences.find((a) => a.rules.includes("vegan") && !a.rules.includes("jain"));
    const map: Record<string, string> = {};
    if (jain) map.aud_jain = jain.id;
    if (vegan) map.aud_vegan = vegan.id;
    const tv = m.tasks.find((t) => vegan && t.audienceIds.includes(vegan.id));
    if (tv) map.task_vegan = tv.id;
    const lolli = m.lines.find((l) => l.dishId === "chicken-lollipop");
    if (lolli) map.ln_lolli = lolli.lineId;
    const swap = (v: unknown): unknown => (typeof v === "string" ? map[v] ?? v : Array.isArray(v) ? v.map(swap) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
    const raw = JSON.stringify(expandReply(swap(typed[byText[text]].reply) as Record<string, unknown>, text));
    const served = await serveTurn(json, null, { model: "recorded", callA: async () => ({ ok: true, raw, ms: 1 }) });
    return "error" in served ? { error: served.error } : served.body;
  });
  const rec = await runSession(SESSION_BY_KEY.six, "a+composer", "typed", () => null);
  assert.match(rec.steps.at(-2)?.prog ?? "", /OpenTasks.*@Do\("f_/);
  assert.match(rec.steps.at(-1)?.prog ?? "", /OpenTasks.*Next: The two vegans →/);
  assert.doesNotMatch(rec.steps.at(-1)?.prog ?? "", /DietMix/);
  const facts = checkFacts(SESSION_BY_KEY.six.expect, rec.facts);
  assert.deepEqual(facts.filter((f) => !f.ok), [], JSON.stringify(rec.facts));
  assert.equal(rec.escapes, 0);
  assert.ok(rec.steps.filter((s) => s.kind === "say").every((s) => s.composer === "composer"));
  assert.ok(rec.steps.every((s) => s.ok), JSON.stringify(rec.steps.map((s) => s.why)));
  assert.ok(rec.steps.every((s) => s.wrongShown === 0));
  __setPost(null);
});

test("D9: typed eval counts all turns, separates Stage B attempts and measures send-to-usable including fallback", () => {
  const step = (composer: StepRecord["composer"], usable: number): StepRecord =>
    ({ i: 0, kind: "say", ok: true, ack: 100, usable, composer, wrongShown: 0, wrongTried: 0 });
  const result = stageBMetrics([
    step("b_timeout", 4200), { ...step("b", 2000), b: 1100 }, step("b_rejected", 2400), step("composer", 900),
    { ...step("composer", 1), kind: "tap" },
  ]);
  assert.deepEqual(result.counts, { b: 1, b_timeout: 1, b_rejected: 1, composer: 1 });
  assert.deepEqual(result.stageBServerMs, { n: 1, p50: 1100, p95: 1100 });
  assert.equal(result.shareOfTurns, 1 / 4);
  assert.equal(result.shareOfAttempts, 1 / 3);
  assert.deepEqual(result.usableMs, { n: 4, p50: 2000, p95: 4200 });
  assert.deepEqual(result.ackMs, { n: 4, p50: 100, p95: 100 });
  assert.equal(stageBMetrics([step("composer", 500)]).shareOfAttempts, null);
  assert.equal(stageBMetrics([]).usableMs.p95, null);
});
