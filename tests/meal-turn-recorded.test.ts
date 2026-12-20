// Phase 2 evidence: every understanding case in the acceptance suite, run on Gemini's recorded replies
// (tests/fixtures/v4/replies/). Typed and recorded voice are reported separately. CI never calls Gemini.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { CASES } from "../src/lib/meal/turn/eval/corpus";
import { evaluate, type Recordings } from "../src/lib/meal/turn/eval/run";

const load = (mode: "typed" | "voice") => {
  const f = `tests/fixtures/v4/replies/${mode}.json`;
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
};
const recordings: Recordings = { typed: load("typed"), voice: load("voice") };

test("recorded replies: every typed and spoken understanding case is recorded", () => {
  const missing = [
    ...CASES.filter((c) => c.typed !== false && !recordings.typed[c.key]).map((c) => `typed ${c.key}`),
    ...CASES.filter((c) => c.voice && !recordings.voice[c.key]).map((c) => `voice ${c.key}`),
  ];
  assert.deepEqual(missing, []);
});

for (const mode of ["typed", "voice"] as const)
  test(`recorded replies (${mode}): every understanding case holds`, async () => {
    const out = (await evaluate(recordings)).filter((o) => o.mode === mode);
    const failed = out.filter((o) => !o.pass).map((o) => `${o.key}: ${o.why}`);
    assert.deepEqual(failed, [], `${failed.length} of ${out.length} failed`);
  });
