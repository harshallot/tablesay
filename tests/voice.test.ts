// Voice notes without a microphone or a real key: mocked intents, the WAV encoder, and the route
// against a stand-in OpenAI-compatible server on this machine. These are simulations, not device passes.
import "./setup";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { EMPTY_PARTY, readyToPlan } from "../src/lib/party";
import { intentToParty, matchItems, readIntent, VoiceIntent } from "../src/lib/voiceIntent";
import { encodeWav, isSilent, peakOf } from "../src/lib/wav";
import { __resetVoiceLimits } from "../src/lib/voiceGate";

const base = {
  status: "ok", transcript: "", intent: "plan", round: null, people: null, veg: null, jain: null, vegan: null, kids: null,
  jainIncludedInVeg: null, remainingPreference: null, remainingCount: null, sharesVeg: null, heat: null, budgetInr: null,
  budgetScope: null, avoid: [], craving: null, riceLater: null, items: [],
};
const intent = (o: Record<string, unknown>) => VoiceIntent.parse({ ...base, ...o });

test("mocked fixture 4 intent: seven, Jain inside veg, chicken eaters, ₹1,500", () => {
  const p = intentToParty(intent({ round: "starters", people: 7, veg: 2, jain: 1, jainIncludedInVeg: true, remainingPreference: "eats_chicken", heat: "mild", budgetInr: 1500 }), EMPTY_PARTY);
  assert.deepEqual([p.total, p.veg, p.jain, p.eatsChicken, p.spice, p.budget], [7, 2, 1, true, "mild", 1500]);
  assert.equal(readyToPlan(p).ask, "sharing");
});

test("no_speech changes nothing", () => {
  const before = { ...EMPTY_PARTY, total: 4 };
  assert.deepEqual(intentToParty(intent({ status: "no_speech", people: 9 }), before), before);
});

test("chicken only and all veg map to the right groups", () => {
  assert.equal(intentToParty(intent({ people: 6, veg: 2, remainingPreference: "chicken_only" }), EMPTY_PARTY).others, "chicken");
  assert.equal(intentToParty(intent({ remainingPreference: "all_veg" }), EMPTY_PARTY).allVeg, true);
});

test("spoken breads resolve to menu items; a bare naan repeats the last naan", () => {
  const m = matchItems([{ phrase: "garlic naan", qty: 1, person: "Harshal", mode: "add" }, { phrase: "do butter roti", qty: 2, person: "Rahul", mode: "add" }]);
  assert.deepEqual(m.map((x) => [x.dishId, x.qty, x.person]), [["garlic-naan", 1, "Harshal"], ["butter-roti", 2, "Rahul"]]);
  assert.equal(matchItems([{ phrase: "naan", qty: 1, person: null, mode: "add" }], ["garlic-naan"])[0].dishId, "garlic-naan");
  const vague = matchItems([{ phrase: "paneer", qty: 1, person: null, mode: "add" }])[0];
  assert.equal(vague.dishId, null); // more than one paneer: asked, never guessed
  assert.ok(vague.options.length > 1);
});

test("malformed model output is refused", () => {
  assert.equal(readIntent("not json"), null);
  assert.equal(readIntent(JSON.stringify({ ...base, people: -3 })), null);
  assert.ok(readIntent("```json\n" + JSON.stringify(base) + "\n```"));
});

test("wav: 16 kHz mono PCM header, and silence is caught before any upload", async () => {
  const tone = new Float32Array(16000).map((_, i) => 0.3 * Math.sin(i / 5));
  const wav = new Uint8Array(await encodeWav(tone, 16000).arrayBuffer());
  const txt = (a: number, b: number) => String.fromCharCode(...wav.slice(a, b));
  assert.deepEqual([txt(0, 4), txt(8, 12)], ["RIFF", "WAVE"]);
  const view = new DataView(wav.buffer);
  assert.deepEqual([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], [1, 16000, 16]);
  assert.equal(wav.byteLength, 44 + 32000);
  assert.equal(isSilent({ peak: peakOf(tone), seconds: 1 }), false);
  assert.equal(isSilent({ peak: peakOf(new Float32Array(16000)), seconds: 1 }), true);
  assert.equal(isSilent({ peak: 0.5, seconds: 0.2 }), true); // too short
});

// ---- the route ----
let reply = "";
let mode: "ok" | "error" | "hang" = "ok";
let calls = 0;
const server = http.createServer((req, res) => {
  calls++;
  req.resume();
  if (mode === "hang") return;
  if (mode === "error") return void res.writeHead(500).end("{}");
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }] }));
});
let route: { GET: () => Promise<Response>; POST: (r: Request) => Promise<Response> };
const wavBody = () => encodeWav(new Float32Array(16000).map((_, i) => 0.3 * Math.sin(i / 5)), 16000);
const post = (body: BodyInit, type = "audio/wav", extra: Record<string, string> = {}) =>
  route.POST(new Request("http://x/api/voice-intent", { method: "POST", body, headers: { "content-type": type, "x-voice-context": "table", ...extra } }));

before(async () => {
  process.env.NO_PROXY = "127.0.0.1,localhost";
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.GEMINI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  route = (await import("../src/app/api/voice-intent/route")) as unknown as typeof route;
});
after(() => server.close());
beforeEach(() => {
  __resetVoiceLimits();
  process.env.MENU_SAGAR_VOICE_ENABLED = "1";
  process.env.GEMINI_API_KEY = "test-only";
  mode = "ok";
  reply = JSON.stringify({ ...base, transcript: "Six of us", people: 6 });
});

test("switch off: GET says disabled and POST is refused before reading audio", async () => {
  process.env.MENU_SAGAR_VOICE_ENABLED = "0";
  assert.equal((await (await route.GET()).json()).enabled, false);
  const before = calls;
  assert.equal((await post(wavBody())).status, 403);
  assert.equal(calls, before);
});

test("switch on without a key stays off", async () => {
  delete process.env.GEMINI_API_KEY;
  const j = await (await route.GET()).json();
  assert.equal(j.enabled, false);
  assert.deepEqual(j.missing, ["GEMINI_API_KEY"]); // names only, never values
});

test("bad uploads are refused without calling the provider", async () => {
  const before = calls;
  assert.equal((await post(wavBody(), "audio/webm")).status, 415);
  assert.equal((await post(new Uint8Array(0))).status, 400);
  assert.equal((await post(new Uint8Array(64).fill(7))).status, 415);
  assert.equal((await post(new Uint8Array(2 * 1024 * 1024 + 10))).status, 413);
  assert.equal(calls, before);
});

test("a good clip returns a checked intent", async () => {
  const r = await post(wavBody());
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.intent.people, 6);
  assert.equal(typeof j.ms, "number");
});

test("unreadable or failing provider answers become clear errors", async () => {
  reply = "sorry, I can't";
  assert.equal((await post(wavBody())).status, 502);
  mode = "error";
  assert.equal((await post(wavBody())).status, 502);
});

test("too many notes in a minute are slowed down, per phone and for the whole site", async () => {
  const one: number[] = [];
  for (let i = 0; i < 8; i++) one.push((await post(wavBody(), "audio/wav", { "x-forwarded-for": "10.0.0.1" })).status);
  assert.deepEqual(one, [200, 200, 200, 200, 200, 200, 429, 429]);
  __resetVoiceLimits();
  const many: number[] = [];
  for (let i = 0; i < 32; i++) many.push((await post(wavBody(), "audio/wav", { "x-forwarded-for": `10.0.1.${i}` })).status);
  assert.equal(many.filter((c) => c === 429).length, 2);
});
