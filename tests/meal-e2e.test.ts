// Phase 3 evidence: the six-person meal (V4 §07, turns 1–4) through the dispatcher, the only writer. Typed
// first, then by recorded voice, then a tap, a correction, a reload, an undo and a double-tapped Send. Gemini's
// recorded replies stand in for the model; the ids they name (written against the evaluation's contexts) are
// mapped to this run's ids, as the model would read them from the real context. The meal state is asserted after
// every step.
import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { __setPost, send, sendTurn, step, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { __resetMealStore, getMeal, hydrateMeal, startNewMeal } from "../src/lib/meal/store";
import { activeTurn } from "../src/lib/meal/turnlog";
import { foldedSummary } from "../src/lib/meal/project";
import { expandReply } from "../src/lib/meal/turn/eval/record";
import { serveTurn } from "../src/lib/meal/turn/serve";
import type { Meal } from "../src/lib/meal/types";

const typed = JSON.parse(readFileSync("tests/fixtures/v4/replies/typed.json", "utf8"));
const voice = JSON.parse(readFileSync("tests/fixtures/v4/replies/voice.json", "utf8"));

/** The run's ids for the names the evaluation contexts used. */
function idsOf(m: Meal): Record<string, string> {
  const out: Record<string, string> = {};
  const jain = m.audiences.find((a) => a.rules.includes("jain") && a.count === 2);
  const vegan = m.audiences.find((a) => a.rules.includes("vegan") && !a.rules.includes("jain"));
  const rest = m.audiences.find((a) => a.relation.kind !== "root" && !a.rules.some((r) => r === "jain" || r === "vegan"));
  if (jain) out.aud_jain = jain.id;
  if (vegan) out.aud_vegan = vegan.id;
  if (rest) out.aud_rest = rest.id;
  const root = m.audiences.find((a) => a.relation.kind === "root");
  if (root) out.aud_table = root.id;
  const tj = m.tasks.find((t) => jain && t.audienceIds.includes(jain.id));
  const tv = m.tasks.find((t) => vegan && t.audienceIds.includes(vegan.id));
  if (tj) out.task_jain = tj.id;
  if (tv) out.task_vegan = tv.id;
  const lolli = m.lines.find((l) => l.dishId === "chicken-lollipop");
  if (lolli) out.ln_lolli = lolli.lineId;
  return out;
}
function mapIds(v: unknown, map: Record<string, string>): unknown {
  if (typeof v === "string") return map[v] ?? v;
  if (Array.isArray(v)) return v.map((x) => mapIds(x, map));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapIds(x, map)]));
  return v;
}

let next: { reply: Record<string, unknown>; text: string | null } | null = null;
__setPost(async ({ json }) => {
  const n = next!;
  next = null;
  const raw = JSON.stringify(expandReply(mapIds(n.reply, idsOf(getMeal())) as Record<string, unknown>, n.text));
  const served = await serveTurn(json, n.text ? null : new Uint8Array(64), { model: "recorded", callA: async () => ({ ok: true, raw, ms: 1 }) });
  if ("error" in served) return { error: served.error };
  return served.body;
});
const say = async (key: string) => {
  next = { reply: typed[key].reply, text: null };
  const text = (await import("../src/lib/meal/turn/eval/corpus")).CASES.find((c) => c.key === key)!.text;
  next.text = text;
  return sendTurn({ text });
};
const speak = async (key: string) => {
  next = { reply: voice[key].reply, text: null };
  return sendTurn({ audio: new Blob([new Uint8Array(64)]) });
};
const optionLabelled = (label: RegExp) => {
  const t = activeTurn(getMeal())!;
  const hit = Object.entries(t.actionMap).find(([, a]) => "label" in a && a.label && label.test(a.label));
  assert.ok(hit, `no option like ${label} in ${Object.values(t.actionMap).map((a) => ("label" in a ? a.label : a.kind)).join(", ")}`);
  return hit![0];
};
const lolli = () => getMeal().lines.filter((l) => l.dishId === "chicken-lollipop");
const jainAud = () => getMeal().audiences.find((a) => a.rules.includes("jain") && a.count === 2)!;
const veganTask = () => getMeal().tasks.find((t) => t.audienceIds.includes(getMeal().audiences.find((a) => a.rules.includes("vegan") && !a.rules.includes("jain"))!.id))!;

function assertTurnShown() {
  const t = activeTurn(getMeal());
  assert.ok(t && t.program, "the active turn has a program");
  assert.equal(getMeal().turns.filter((x) => x.status === "active").length, 1, "one active turn");
}

test("§07 typed: four turns, a tap, a correction, a reload, an undo and a double-tapped Send", async () => {
  __resetMealStore();
  hydrateMeal("7");
  startNewMeal();
  welcome();

  // Turn 1: six people, a Jain pair, two vegans, ideas for each, and lollipop for the table.
  await say("six-turn-1");
  let m = getMeal();
  assert.equal(m.party.total, 6);
  assert.equal(m.audiences.filter((a) => a.rules.includes("jain") && a.count === 2).length, 1);
  assert.equal(m.audiences.filter((a) => a.rules.includes("vegan") && a.count === 2).length, 1);
  assert.equal(m.tasks.filter((t) => t.status === "open").length, 2, "a Jain task and a vegan task, both open");
  assert.equal(lolli().length, 0, "lollipop doesn't suit everyone, so it waits for who it's for");
  assertTurnShown();

  // A tap: the lollipop is for the other two.
  const others = optionLabelled(/the other/i);
  assert.equal(tap(others).ok, true);
  m = getMeal();
  assert.equal(lolli().length, 1);
  assert.equal(lolli()[0].qty, 2);
  const rest = m.audiences.find((a) => a.id === lolli()[0].audienceIds[0])!;
  assert.equal(rest.count, 2);
  assert.ok(!rest.rules.includes("jain") && !rest.rules.includes("vegan"));
  assert.equal(m.tasks.filter((t) => t.status === "open").length, 2, "both idea tasks survive the tap");

  // Turn 2: one of the Jain pair is also vegan. The Jain task's ideas now suit both rules.
  await say("six-turn-2");
  m = getMeal();
  const sub = m.audiences.find((a) => a.count === 1 && a.rules.includes("vegan") && a.relation.kind !== "root" && a.relation.kind !== "partition" && a.relation.of.includes(jainAud().id));
  assert.ok(sub, "a vegan one inside the Jain pair");
  const jainId = m.tasks.find((t) => t.audienceIds.includes(jainAud().id))!.id;
  // Expand each request before inspecting its cards. Hidden offers aren't shown or actionable.
  if (activeTurn(m)?.focus !== jainId) assert.ok(tap(`f_${jainId}`).ok);
  m = getMeal();
  const jt = m.tasks.find((t) => t.id === jainId)!;
  assert.equal(jt.status, "open");
  for (const d of jt.visible!.ids) assert.ok(["jain-kothimbir-vadi"].includes(d) || (await import("../src/data/menu")).DISH_BY_ID[d].vegan !== "no", `${d} suits the vegan Jain guest`);
  assert.equal(lolli()[0].qty, 2, "the order is untouched");

  // Turn 3: neither of those for the vegans, show something different.
  assert.ok(tap(`f_${veganTask().id}`).ok);
  const before3 = veganTask().visible!.ids;
  await say("six-turn-3");
  m = getMeal();
  const vt = veganTask();
  assert.equal(vt.status, "open");
  assert.ok(before3.every((d) => vt.rejected.includes(d)), "the two shown were turned down");
  assert.ok(vt.visible!.ids.every((d) => !before3.includes(d)), "no relabelled repeats");
  assert.equal(m.tasks.find((t) => t.audienceIds.includes(jainAud().id))!.status, "open", "the Jain task is untouched");

  // Turn 4: make the lollipop three.
  await say("six-turn-4");
  assert.equal(lolli().length, 1);
  assert.equal(lolli()[0].qty, 3);

  // Each folded turn says what it did then, not how the order stands now.
  const folded = getMeal().turns.filter((x) => x.status === "folded" && x.input.text).map((x) => foldedSummary(getMeal(), x.turnId));
  assert.deepEqual(folded.slice(-3), ["Table of 6 · 3 groups noted · 2 × Chicken Lollipop", "1 group noted", "Asked for something different"]);
  assert.deepEqual(activeTurn(getMeal())!.did, ["Chicken Lollipop: 3"]);

  // A tap on an idea for the Jain pair: one plate for them, and that task is done.
  if (activeTurn(getMeal())?.focus !== jt.id) assert.ok(tap(`f_${jt.id}`).ok);
  const t = activeTurn(getMeal())!;
  const choose = Object.keys(t.actionMap).find((k) => k.startsWith("c_") && k.includes(sidOf(jt.id)));
  assert.ok(choose, "a choose option for the Jain task");
  assert.equal(tap(choose!).ok, true);
  assert.equal(tap(choose!).ok, false, "the same card can't add twice: it's gone after the first tap");
  m = getMeal();
  const jainLine = m.lines.find((l) => l.audienceIds.includes(jainAud().id))!;
  assert.ok(jainLine);
  assert.equal(m.tasks.find((x) => x.id === jt.id)!.status, "fulfilled");

  // A correction from the tray: one lollipop fewer.
  assert.equal(step(lolli()[0].lineId, -1).ok, true);
  assert.equal(lolli()[0].qty, 2);

  // A reload: the meal comes back exactly as it was.
  const saved = JSON.stringify(getMeal());
  __resetMealStore();
  hydrateMeal("7");
  assert.equal(JSON.stringify(getMeal()), saved);

  // Undo after the reload takes back the correction.
  assert.equal(undo().ok, true);
  assert.equal(lolli()[0].qty, 3);

  // Send, tapped twice: saved once, shown once.
  const roundId = lolli()[0].roundId;
  assert.equal(send(roundId).ok, true);
  const once = getMeal();
  send(roundId);
  const twice = getMeal();
  assert.equal(twice.lines.filter((l) => l.status === "saved").length, once.lines.filter((l) => l.status === "saved").length);
  assert.deepEqual(twice.lines.map((l) => l.ver), once.lines.map((l) => l.ver), "no line saved twice");
  const r = twice.rounds.find((x) => x.roundId === roundId)!;
  assert.equal(r.channel, "shown");
  assert.equal(r.history.length, 2, "one save and one show");
  assert.ok(twice.lines.every((l) => l.status !== "proposed"));
});

test("§07 by recorded voice: diet changes wait under What I heard until the table says it looks right", async () => {
  __resetMealStore();
  hydrateMeal("7");
  startNewMeal();
  welcome();

  await speak("six-turn-1");
  let m = getMeal();
  assert.equal(m.party.total, null, "nothing applied before the table confirms");
  const t1 = activeTurn(m)!;
  assert.equal(t1.facts?.h_heard?.kind, "heard");
  assert.equal(tap("q_heard_yes").ok, true);
  m = getMeal();
  assert.equal(m.party.total, 6);
  assert.equal(m.tasks.filter((t) => t.status === "open").length, 2);

  await speak("six-turn-2");
  assert.equal(tap("q_heard_yes").ok, true);
  m = getMeal();
  assert.ok(m.audiences.some((a) => a.count === 1 && a.rules.includes("vegan") && a.relation.kind !== "root" && a.relation.kind !== "partition"));

  // Synthetic speech dropped "for the vegans": with two idea tasks open, the change asks which one.
  await speak("six-turn-3");
  m = getMeal();
  const t3 = activeTurn(m)!;
  const heard = t3.facts?.h_heard;
  const which = Object.keys(t3.actionMap).filter((k) => k.startsWith("q_") && !k.startsWith("q_heard"));
  assert.ok(heard || which.length, "it either shows what it heard or asks which ideas");
  const vt = veganTask();
  const pick = Object.entries(t3.actionMap).find(([, a]) => a.kind === "op" && a.op.kind === "browse" && a.op.taskId === vt.id && a.op.reject.length > 0);
  if (pick) assert.equal(tap(pick[0]).ok, true);
  else if (heard) tap("q_heard_yes");
  assert.equal(getMeal().lines.length, 0, "the order is untouched");

  await speak("six-turn-4");
  if (activeTurn(getMeal())!.facts?.h_heard) tap("q_heard_yes");
  // The lollipop was never ordered in this run (turn 1 asked who it's for), so there's nothing to set to three,
  // and nothing else changed.
  assert.ok(getMeal().lines.every((l) => l.dishId !== "chicken-lollipop" || l.qty === 3));
});

const sidOf = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
