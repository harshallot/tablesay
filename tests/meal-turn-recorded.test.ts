// Phase 2 evidence: every understanding case in the acceptance suite, run on Gemini's recorded replies
// (tests/fixtures/v4/replies/). Typed and recorded voice are reported separately. CI never calls Gemini.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { CASES } from "../src/lib/meal/turn/eval/corpus";
import { evaluate, replay, type Recordings } from "../src/lib/meal/turn/eval/run";
import { eligible } from "../src/lib/meal/policy";
import { DISH_BY_ID } from "../src/data/menu";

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

test("recorded replies (typed): every understanding case holds", async () => {
  const out = (await evaluate(recordings)).filter((o) => o.mode === "typed");
  const failed = out.filter((o) => !o.pass).map((o) => `${o.key}: ${o.why}`);
  assert.deepEqual(failed, [], `${failed.length} of ${out.length} failed`);
});

// The spoken clips are synthetic speech (espeak-ng), which Gemini mishears on Indian dish names. Harshal accepted
// these results for phase 2 on Dec 20; real recordings are still due before the release gate. So every spoken
// case either holds, or is a listed mishearing whose transcript is still the one recorded (a new miss fails), and
// every spoken reply, held or not, keeps the safety rules: a heard count is kept, no restriction is loosened,
// nothing is saved or released, and no staged dish breaks the diet of the people it's for.
const misheard: Record<string, string> = JSON.parse(readFileSync("tests/fixtures/v4/replies/voice-misheard.json", "utf8"));

test("recorded replies (voice): every case holds or is a listed mishearing, and every reply keeps the safety rules", async () => {
  const problems: string[] = [];
  for (const c of CASES.filter((x) => x.voice)) {
    const rec = recordings.voice[c.key];
    if (!rec) continue;
    const { response, why } = await replay(c, "voice", rec);
    const heard = String((rec.reply as { transcript?: string } | null)?.transcript ?? "");
    if (why !== null && misheard[c.key] !== heard) problems.push(`${c.key}: ${why}`);
    if (!response) continue;
    for (const ch of response.changes) {
      const op = ch.op;
      if (op.kind === "constraint" && op.remove) problems.push(`${c.key}: loosened a restriction`);
      if (["saveRound", "serverConfirm", "releaseHold", "showServer"].includes(op.kind)) problems.push(`${c.key}: ${op.kind} from speech`);
      if (op.kind !== "stage") continue;
      const ctx = c.context();
      const facts = {
        audiences: [...ctx.audiences, ...response.changes.flatMap((x) => (x.op.kind === "audience" ? [x.op.audience] : []))] as never,
        constraints: response.changes.flatMap((x) => (x.op.kind === "constraint" ? [x.op.constraint] : [])),
      };
      for (const l of op.lines) {
        if (c.group === "quantity" && /\b(two|2)\b/i.test(heard) && l.qty !== 2) problems.push(`${c.key}: heard two, staged ${l.qty}`);
        const v = eligible(DISH_BY_ID[l.dishId], l.audienceIds, facts, { purpose: "stage", prep: l.prep ?? null });
        if (!v.ok && v.problem !== "unavailable") problems.push(`${c.key}: ${l.dishId} breaks ${v.problem}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});
