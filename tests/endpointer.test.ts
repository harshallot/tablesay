// Endpointing from synthetic mic levels on a fake 60 fps clock. No audio, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEndpointer, rmsFromBytes, type EndState } from "../src/lib/voice/endpointer";

const FRAME = 1000 / 60;
/** Feeds [level, ms] segments and returns the first time each state was reached. */
function run(segments: [number, number][], cfg = {}) {
  const e = createEndpointer(cfg);
  const seen: Partial<Record<EndState, number>> = {};
  let t = 0;
  let last = e.feed(0, 0);
  let noisy = false;
  for (const [level, ms] of segments) {
    const end = t + ms;
    while (t < end) {
      t += FRAME;
      last = e.feed(level, t);
      noisy ||= last.noisy;
      seen[last.state] ??= t;
    }
  }
  return { seen, last, noisy };
}

const room = 0.006;
const voice = 0.12;

test("speech then 1,200 ms of quiet ends the request about 1.2 s after the last word", () => {
  const { seen } = run([[room, 400], [voice, 1500], [room, 2000]]);
  assert.ok(seen.speaking! > 400 && seen.speaking! < 700);
  const endAfter = seen.ended! - 1900;
  assert.ok(endAfter >= 1150 && endAfter <= 1300, String(endAfter));
});

for (const quietMs of [900, 1200, 1600]) {
  test(`quietMs ${quietMs} is honoured, and a shorter gap between words doesn't end it`, () => {
    const gap = quietMs - 300;
    const { seen } = run([[room, 400], [voice, 800], [room, gap], [voice, 800], [room, quietMs + 400]], { quietMs });
    const lastWord = 400 + 800 + gap + 800;
    assert.ok(seen.ended! > lastWord, "ended inside the mid-sentence pause");
    assert.ok(Math.abs(seen.ended! - lastWord - quietMs) < 100, String(seen.ended! - lastWord));
  });
}

test("no clear start in 6 s ends with nothing to send", () => {
  const { seen } = run([[room, 7000]]);
  assert.equal(seen.speaking, undefined);
  assert.ok(seen["no-speech"]! >= 6000 && seen["no-speech"]! < 6100);
});

test("a short clatter is not speech", () => {
  const { seen } = run([[room, 400], [0.3, 80], [room, 2000]]);
  assert.equal(seen.speaking, undefined);
});

test("a loud room never ends on its own: Done stays manual", () => {
  const { seen, noisy } = run([[0.12, 400], [0.4, 1500], [0.12, 9000]]);
  assert.ok(noisy);
  assert.equal(seen.ended, undefined);
  assert.equal(seen["no-speech"], undefined);
});

test("the floor adapts to a room that gets louder while waiting", () => {
  const ramp: [number, number][] = [[room, 400]];
  for (let l = 0.008; l <= 0.04; l += 0.002) ramp.push([l, 300]);
  const { seen } = run(ramp);
  assert.equal(seen.speaking, undefined); // a steady hum is not speech
});

test("rms of silence is zero and of a full-scale square wave is about one", () => {
  assert.equal(rmsFromBytes(new Uint8Array(64).fill(128)), 0);
  const sq = new Uint8Array(64).map((_, i) => (i % 2 ? 255 : 1));
  assert.ok(rmsFromBytes(sq) > 0.98);
});
