// The plan route against no key, and against a stand-in OpenAI-compatible server on this machine
// (no real provider is called and no key is used).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { FALLBACK_MARK } from "../src/lib/planWire";

for (const k of ["THESYS_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENUI_BASE_URL"]) delete process.env[k];
process.env.NO_PROXY = "127.0.0.1,localhost";

const party = { total: 6, veg: 2, others: "both", course: "starters" };
let POST: (req: Request) => Promise<Response>;
const ask = (body: unknown) => POST(new Request("http://x/api/plan", { method: "POST", body: JSON.stringify(body) }));
const picks = (text: string) => [...text.matchAll(/DishPick\("([^"]+)"/g)].map((m) => m[1]);

let mode: "plan" | "error" | "hang" | "break" = "plan";
const server = http.createServer((req, res) => {
  req.resume();
  if (mode === "error") return void res.writeHead(500).end("{}");
  if (mode === "hang") return; // never answers
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (content: string) => res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`);
  chunk('root = MealPlan("Starters", [c1])\n');
  chunk('c1 = Course("To share first", [p1, p2, p3])\np1 = DishPick("paneer-tikka", "veg", "", [])\n');
  if (mode === "break") return void setTimeout(() => res.destroy(), 400); // after the first words arrive
  chunk('p2 = DishPick("chicken-lollipop", "both", "", [])\np3 = DishPick("made-up-dish", "both", "", [])\n');
  res.end("data: [DONE]\n\n");
});
before(async () => {
  POST = (await import("../src/app/api/plan/route")).POST;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
after(() => server.close());
const useStandIn = () => {
  process.env.THESYS_API_KEY = "test-only";
  process.env.OPENUI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
};

test("no key: the built-in planner answers, labelled as built-in, with only allowed ids", async () => {
  const r = await ask({ party, exclude: ["not-a-dish"], liked: ["also-not"] });
  assert.equal(r.headers.get("x-planner"), "built-in");
  const allowed = r.headers.get("x-candidates")!.split(",");
  const text = await r.text();
  assert.deepEqual(picks(text).sort(), ["chicken-lollipop", "paneer-tikka"]);
  for (const id of picks(text)) assert.ok(allowed.includes(id));
  assert.ok(!allowed.some((id) => ["lager", "whisky", "gin"].includes(id)));
});

test("bad input is cleaned, not trusted", async () => {
  const r = await ask({ party: { total: 9999, veg: -3, others: "<script>", allergies: [{ allergen: "nonsense", count: 2 }] }, course: "dessert" });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /MealPlan/);
});

test("a model plan streams, labelled as AI; the unknown id it invents is not allowed", async () => {
  useStandIn();
  mode = "plan";
  const r = await ask({ party });
  assert.equal(r.headers.get("x-planner"), "model");
  const allowed = r.headers.get("x-candidates")!.split(",");
  const text = await r.text();
  assert.ok(picks(text).includes("made-up-dish"));
  assert.ok(!allowed.includes("made-up-dish")); // the browser drops it
});

test("a provider error falls back to the built-in planner and says so", async () => {
  useStandIn();
  mode = "error";
  const r = await ask({ party });
  assert.equal(r.headers.get("x-planner"), "built-in");
  assert.match(await r.text(), /paneer-tikka/);
});

test("a stream that breaks midway ends with the built-in plan after a marker", async () => {
  useStandIn();
  mode = "break";
  const r = await ask({ party });
  assert.equal(r.headers.get("x-planner"), "model");
  const text = await r.text();
  assert.ok(text.includes(FALLBACK_MARK));
  assert.match(text.split(FALLBACK_MARK)[1], /DishPick\("chicken-lollipop"/);
});

test("a provider that never starts times out to the built-in planner", { timeout: 20_000 }, async () => {
  useStandIn();
  mode = "hang";
  const started = Date.now();
  const r = await ask({ party });
  assert.equal(r.headers.get("x-planner"), "built-in");
  assert.ok(Date.now() - started < 14_000);
});
