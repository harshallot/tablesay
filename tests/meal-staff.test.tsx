import "./setup";
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { POST } from "../src/app/api/v4/staff/route";
import { StaffReview } from "../src/app/server/StaffView";
import { addFromMenu, send, staffAction, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal, mealKey } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import { meal, model, run, stage } from "./meal/helpers";

const pin = String(randomInt(10_000_000, 100_000_000));
const wrong = String((Number(pin[0]) + 1) % 10) + pin.slice(1);
const request = (body: unknown) => new Request("https://example.test/api/v4/staff", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

test("The guest tray has no staff link, PIN input or staff action", () => {
  for (const file of ["src/app/v4/_shell/Shell.tsx", "src/lib/meal/openui/OrderTray.tsx"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /server view|staffAction|releaseHold|serverConfirm|\/server\b|staff PIN/i);
  }
});

test("The staff endpoint fails closed, accepts only staff actions and never issues a reusable session", async () => {
  const post = () => POST(request({ kind: "serverConfirm", pin }));
  process.env.NEXT_PUBLIC_TABLESAY_V4 = "0";
  process.env.TABLESAY_STAFF_PIN = pin;
  assert.equal((await post()).status, 404);
  process.env.NEXT_PUBLIC_TABLESAY_V4 = "1";
  delete process.env.TABLESAY_STAFF_PIN;
  assert.equal((await post()).status, 503);
  process.env.TABLESAY_STAFF_PIN = pin.slice(0, 4);
  assert.equal((await post()).status, 503);
  process.env.TABLESAY_STAFF_PIN = pin;
  const crossSite = request({ kind: "serverConfirm", pin });
  crossSite.headers.set("sec-fetch-site", "cross-site");
  assert.equal((await POST(crossSite)).status, 403);
  assert.equal((await POST(request({ kind: "stage", pin }))).status, 400);
  assert.equal((await POST(request({ kind: "releaseHold" }))).status, 403);
  const ok = await post();
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal(ok.headers.has("set-cookie"), false);
  assert.equal(await ok.text(), "");
});

function heldMeal() {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  const held = run(meal(), stage("r1", [{ dishId: "chapati", qty: 1 }]), ...["mustard", "peanuts"].map((value) => ({
    kind: "constraint" as const, constraint: { id: value, subject: "meal" as const, type: "allergy" as const, value,
      strength: "restriction" as const, confirmed: true, source: model },
  })));
  assert.ok(adoptMeal(held));
  welcome();
  return getMeal();
}

test("A saved guest tap, Undo, a bad PIN and unavailable verification cannot release a hold", async (t) => {
  const m = heldMeal();
  const target = { kind: "releaseHold", holdId: m.holds[0].id } as const;
  activeTurn(m)!.actionMap.fake = { kind: "op", op: { ...target, by: "server-view" as never, reviewedStamp: m.stamp, at: 1 } };
  assert.equal(tap("fake").problem, "not_server_view");
  assert.equal(undo().problem, "held");
  process.env.TABLESAY_STAFF_PIN = pin;
  process.env.NEXT_PUBLIC_TABLESAY_V4 = "1";
  const post = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.equal(_url, "/api/v4/staff");
    const body = JSON.parse(String(init.body));
    assert.deepEqual(Object.keys(body).sort(), ["kind", "pin"]);
    return POST(request(body));
  });
  assert.equal((await staffAction(target, m, wrong)).problem, "not_server_view");
  const render = () => renderToStaticMarkup(<StaffReview meal={getMeal()} onMessage={() => {}} />);
  assert.equal(render().match(/Release hold/g)?.length, 2);
  assert.match(render(), /mustard/);
  assert.match(render(), /peanuts/);
  assert.ok((await staffAction(target, m, pin)).ok);
  assert.equal(render().match(/Release hold/g)?.length, 1);
  assert.match(render(), /Hold released/);
  assert.ok(!localStorage.getItem(mealKey(m.mealId))!.includes(pin));
  assert.deepEqual(getMeal().holds.map((h) => !!h.releasedAt), [true, false]);
  assert.equal(send("r1").ok, false);
  const second = { ...target, holdId: m.holds[1].id };
  assert.equal((await staffAction(second, getMeal(), "")).ok, false, "a second action needs its own PIN");
  post.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal((await staffAction(second, getMeal(), pin)).problem, "network");
  assert.equal(getMeal().holds[1].releasedAt, undefined);
});

test("A late approval cannot change a newer meal or run after the staff prompt closes", async (t) => {
  const m = heldMeal();
  const target = { kind: "releaseHold", holdId: m.holds[0].id } as const;
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
  const late = staffAction(target, m, pin);
  assert.ok(addFromMenu("chapati").ok);
  assert.equal((await late).problem, "stale");
  const ctrl = new AbortController();
  const pending = staffAction(target, getMeal(), pin, ctrl.signal);
  ctrl.abort();
  assert.equal((await pending).problem, "stale");
  assert.ok(getMeal().holds.every((h) => !h.releasedAt));
});

test("The staff endpoint limits repeated PIN guesses on this instance", async () => {
  process.env.TABLESAY_STAFF_PIN = pin;
  process.env.NEXT_PUBLIC_TABLESAY_V4 = "1";
  let status = 0;
  for (let i = 0; i < 6; i++) status = (await POST(request({ kind: "releaseHold", pin: wrong }))).status;
  assert.equal(status, 429);
});
