// Phase 4: stage B and the single arm on the phone. A model's program is spliced with the host's sections,
// validated whole against the brief, and shown only when every rule holds; otherwise the composer's program is.
import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { __setPost, __setPostB, __timings, confirmHeard, sendTurn, setComposeMode, tap, type PostB } from "../src/lib/meal/dispatch";
import { compose } from "../src/lib/meal/openui/compose";
import { programVisible, spliceHost } from "../src/lib/meal/openui/modelbrief";
import { validateProgram } from "../src/lib/meal/openui/validate";
import { __resetMealStore, getMeal, hydrateMeal, startNewMeal } from "../src/lib/meal/store";
import { cardName, chooseId } from "../src/lib/meal/openui/brief";
import { expandReply } from "../src/lib/meal/turn/eval/record";
import { needsStageB, serveTurn } from "../src/lib/meal/turn/serve";
import { rewriteRefs, stageBCompletion, STAGE_B_BUDGET_MS, STAGE_B_RULES, STAGE_B_SYSTEM } from "../src/lib/meal/turn/stageb";
import { activeTurn } from "../src/lib/meal/turnlog";
import { eligible } from "../src/lib/meal/policy";
import { DISH_BY_ID } from "../src/data/menu";

const typed = JSON.parse(readFileSync("tests/fixtures/v4/replies/typed.json", "utf8"));
const voice = JSON.parse(readFileSync("tests/fixtures/v4/replies/voice.json", "utf8"));
const TEXT1 = "We're six. Two plates of chicken lollipop to start. Two of us are Jain and two of us are vegan. Ideas for the Jain pair and something crispy for the vegans.";

let reply: { r: Record<string, unknown>; text: string | null; program?: string } | null = null;
__setPost(async ({ json }) => {
  const n = reply!;
  const raw = JSON.stringify({ ...expandReply(n.r, n.text), ...(n.program !== undefined ? { program: n.program } : {}) });
  const served = await serveTurn(json, n.text ? null : new Uint8Array(64), { model: "recorded", callA: async () => ({ ok: true, raw, ms: 5, tokens: { in: 100, out: 50 } }), compose: n.program !== undefined ? "single" : undefined });
  if ("error" in served) return { error: served.error };
  return served.body;
});

/** A stand-in for stage B that writes from the brief it is sent: the second and third dishes of each offer. */
const writer =
  (pick: (offer: string[], task: { taskId: string; section: string }) => string[], delay = 5): PostB =>
  async (brief) => {
    await new Promise((r) => setTimeout(r, delay));
    const lines: string[] = [];
    const sections: string[] = [];
    for (const t of brief.tasks) {
      const ids = pick(t.offer.map((o) => o.dishId), t);
      const cards = ids.map((d) => t.offer.find((o) => o.dishId === d)?.card ?? cardName(t.taskId, d));
      ids.forEach((d, i) => lines.push(`${cards[i]} = DishCard("${t.taskId}", "${d}", "${ids.length > 2 ? "compact" : "full"}", @Do("${t.offer.find((o) => o.dishId === d)?.choose ?? chooseId(t.taskId, d)}"))`));
      lines.push(`${t.section} = DietMix("${t.taskId}", [${cards.join(", ")}], ["${t.options.at(-1)!}"])`);
      sections.push(t.section);
    }
    // A host section the model has no business writing is dropped by the splice.
    return { program: [`root = Turn("Here are a few ideas for each of you.", [${sections.join(", ")}, w_extra])`, ...lines, `w_extra = WaiterVoice("n_made_up", "added")`].join("\n"), ms: delay, tokens: { in: 900, out: 120 } };
  };

function fresh() {
  __resetMealStore();
  hydrateMeal("7");
  startNewMeal();
}

test("stage B: runs for a turn that opens tasks, and its program shows once spliced and valid", async () => {
  fresh();
  setComposeMode("a+b");
  __setPostB(writer((offer) => offer.slice(1, 3)));
  reply = { r: typed["six-turn-1"].reply, text: TEXT1 };
  const { timing } = await sendTurn({ text: TEXT1 });
  const t = activeTurn(getMeal())!;
  assert.equal(t.generated, "model", `fell back: ${timing.fallback}`);
  assert.equal(timing.source, "model");
  assert.equal(t.composer, "b");
  assert.ok(timing.tokens.a && timing.tokens.b);
  // The question about the lollipop and the host's own sections are there; the model's made-up note is not.
  assert.ok(/ChoiceChips\("q_/.test(t.program!), "the pending question is on screen");
  assert.ok(!/n_made_up/.test(t.program!));
  // What the program shows is what the tasks record as shown.
  for (const [taskId, ids] of programVisible(t.program!)) {
    const task = getMeal().tasks.find((x) => x.id === taskId)!;
    assert.deepEqual(task.visible!.ids, ids);
    assert.ok(ids.every((d) => task.shown.includes(d)));
    for (const d of ids) assert.ok(eligible(DISH_BY_ID[d], task.audienceIds, getMeal(), { purpose: "suggest" }).ok, `${d} suits its group`);
  }
  const focus = Object.keys(t.actionMap).find((id) => id.startsWith("f_"))!;
  assert.ok(tap(focus).ok);
  assert.equal(activeTurn(getMeal())!.composer, "b", "local navigation preserves the original outcome");
  setComposeMode("a+composer");
});

test("stage B: a wrong-audience dish, a made-up action or a missed budget falls back to the composer", async () => {
  for (const [name, post, reason] of [
    // An ineligible dish has no choose option in the brief at all, so its card can't name one.
    ["wrong audience", writer(() => ["chicken-lollipop"]), "option"],
    ["made-up action", (async (b) => ({ program: `root = Turn("Hi there.", [${b.tasks.map((t) => t.section).join(", ")}])\n${b.tasks.map((t) => `${t.section} = DietMix("${t.taskId}", [], ["order_now"])`).join("\n")}`, ms: 5 })) as PostB, "dish"],
    ["server timeout", (async () => ({ program: null, reason: "timeout", ms: STAGE_B_BUDGET_MS })) as PostB, "timeout"],
  ] as const) {
    fresh();
    setComposeMode("a+b");
    __setPostB(post);
    reply = { r: typed["six-turn-1"].reply, text: TEXT1 };
    const { timing } = await sendTurn({ text: TEXT1 });
    const t = activeTurn(getMeal())!;
    assert.equal(t.generated, "composer", name);
    assert.equal(timing.fallback, reason, name);
    assert.equal(t.composer, reason === "timeout" ? "b_timeout" : "b_rejected", name);
  }
  setComposeMode("a+composer");
});

test("stage B: never for a turn that only changes state", () => {
  const base = { status: "ok" as const, questions: [], intents: [] };
  const op = (kind: string, extra: Record<string, unknown> = {}) => ({ id: kind, op: { kind, ...extra }, refs: [], dependsOn: [], evidence: "" }) as never;
  assert.equal(needsStageB({ ...base, changes: [op("setQty", { lineId: "l", qty: 3 })] }, 2), false);
  assert.equal(needsStageB({ ...base, changes: [op("party", { total: 4 })] }, 0), false);
  assert.equal(needsStageB({ ...base, changes: [op("openTask", { task: {} })] }, 0), true);
  assert.equal(needsStageB({ ...base, changes: [op("audience", { audience: {} })] }, 1), true);
  assert.equal(needsStageB({ ...base, changes: [op("browse", { taskId: "t", reject: [] })] }, 1), true);
  assert.equal(needsStageB({ ...base, intents: ["explain"], changes: [] }, 0), true);
});

test("the stage B prompt is the generated library prompt with the plan's rules, and no state, queries or tools", () => {
  for (const r of STAGE_B_RULES) assert.ok(STAGE_B_SYSTEM.includes(r), r);
  assert.ok(!/\$[a-z]+ =|Query\(|Mutation\(|@Run/.test(STAGE_B_SYSTEM));
});

test("the single arm: task refs become the minted ids, and the program is checked on the phone", async () => {
  assert.equal(rewriteRefs(`t_c2 = DietMix("c2", [d_c2_veg_crispy], ["x_c2"])\nd_c2_veg_crispy = DishCard("c2", "veg-crispy", "full", @Do("c_c2_veg_crispy"))\nt_c20 = X`, { c2: "task_ab12" }),
    `t_task_ab12 = DietMix("task_ab12", [d_task_ab12_veg_crispy], ["x_task_ab12"])\nd_task_ab12_veg_crispy = DishCard("task_ab12", "veg-crispy", "full", @Do("c_task_ab12_veg_crispy"))\nt_c20 = X`);
  fresh();
  setComposeMode("single");
  const r1 = typed["six-turn-1"].reply as { changes: { ref: string; op: string; for: string[] }[] };
  const refs = r1.changes.filter((c) => c.op === "suggest").map((c) => c.ref).slice(0, 1);
  // Only the first suggestion is expanded. The host supplies the remaining task as a chip.
  const program = [`root = Turn("A few ideas to start.", [${refs.map((r) => `t_${r}`).join(", ")}])`, ...refs.flatMap((r) => [`t_${r} = DietMix("${r}", [d_${r}_jain_kothimbir_vadi], ["x_${r}"])`, `d_${r}_jain_kothimbir_vadi = DishCard("${r}", "jain-kothimbir-vadi", "full", @Do("c_${r}_jain_kothimbir_vadi"))`])].join("\n");
  reply = { r: r1 as unknown as Record<string, unknown>, text: TEXT1, program };
  const { timing, response } = await sendTurn({ text: TEXT1 });
  const t = activeTurn(getMeal())!;
  assert.equal(t.generated, "model", `fell back: ${timing.fallback}\n${response?.program}\n${JSON.stringify(response?.idMap)}`);
  assert.deepEqual(getMeal().tasks[0].visible!.ids, ["jain-kothimbir-vadi"]);
  assert.deepEqual(getMeal().tasks[1].shown, []);
  assert.match(t.program!, /OpenTasks\(/);
  reply = null;
  setComposeMode("a+composer");
});

test("spoken: the model composes only after Looks right", async () => {
  fresh();
  setComposeMode("a+b");
  __setPostB(writer((o) => o.slice(0, 1)));
  reply = { r: voice["six-turn-1"].reply, text: null };
  await sendTurn({ audio: new Blob([new Uint8Array(64)]) });
  assert.equal(getMeal().tasks.length, 0, "nothing applied before the table says so");
  assert.equal(activeTurn(getMeal())!.generated, "composer");
  assert.deepEqual(getMeal().pending, []);
  const o = await confirmHeard();
  assert.equal(o.ok, true);
  assert.ok(getMeal().tasks.length >= 1);
  assert.equal(activeTurn(getMeal())!.generated, "model");
  assert.deepEqual(getMeal().pending.map((q) => q.kind), ["which_audience"]);
  assert.match(activeTurn(getMeal())!.program!, /ChoiceChips/);
  assert.ok(typeof __timings().at(-1)!.afterConfirmMs === "number");
  setComposeMode("a+composer");
});

test("splice: the composer's own program passes through unchanged in meaning", () => {
  fresh();
  setComposeMode("a+composer");
  // Any composer program spliced again still validates against its brief.
  const brief = { turnId: "t", registry: "tablesay@2", focus: null, openTasks: [], line: "Hi.", holds: ["hold_1"], notes: [], questions: [{ id: "q1", options: ["q1_a"] }], tasks: [], compare: null, notOnMenu: null, explain: [], dietMix: null, roundId: null, options: ["q1_a"] };
  const prog = compose(brief);
  const spliced = spliceHost(prog, brief)!;
  assert.ok(validateProgram(spliced, brief).ok, validateProgram(spliced, brief).ok ? "" : JSON.stringify(validateProgram(spliced, brief)));
  assert.ok(!validateProgram(`root = Turn("Hi.", [])`, brief).ok, "a program that drops the question and the hold is rejected");
});

test("D9: the planning wait covers a 1.7 s reply and ends at the shared deadline for a late one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(STAGE_B_BUDGET_MS, Number(process.env.TABLESAY_STAGE_B_MS ?? 2500));
  setComposeMode("a+b");
  try {
    for (const late of [false, true]) {
      fresh();
      reply = { r: typed["six-turn-1"].reply, text: TEXT1 };
      let started!: () => void;
      const fetching = new Promise<void>((resolve) => { started = resolve; });
      const delay = late ? STAGE_B_BUDGET_MS + 100 : Math.min(1700, STAGE_B_BUDGET_MS - 1);
      __setPostB((brief, signal) => {
        started();
        return writer((o) => o.slice(0, 2), delay)(brief, signal);
      });
      let ack = false, settled = false;
      const result = sendTurn({ text: TEXT1 }, { onAck: () => { ack = true; } }).finally(() => { settled = true; });
      await fetching;
      assert.ok(ack);
      t.mock.timers.tick(Math.min(delay, STAGE_B_BUDGET_MS) - 1);
      await Promise.resolve();
      assert.equal(settled, false);
      assert.equal(activeTurn(getMeal()), null, "no new screen before the reply or timeout");
      t.mock.timers.tick(1);
      const { timing } = await result;
      assert.equal(timing.fallback, late ? "timeout" : undefined);
      const turn = activeTurn(getMeal())!;
      assert.equal(turn.composer, late ? "b_timeout" : "b");
      t.mock.timers.tick(101);
      await timing.settled;
      assert.equal(activeTurn(getMeal()), turn, "a late program never replaces the fallback");
    }
  } finally {
    setComposeMode("a+composer");
    __setPostB(null);
  }
});

test("D9: Stage B caps output at 700 tokens and only its user message changes", () => {
  const a = stageBCompletion({ tasks: [], question: { id: "q_first", options: ["q_first_0"] }, compare: null, notOnMenu: null, explain: [], dietMix: null });
  const b = stageBCompletion({ tasks: [], question: null, compare: null, notOnMenu: null, explain: ["paneer-tikka"], dietMix: null });
  assert.equal(a.max_tokens, 700);
  assert.deepEqual(a.messages[0], { role: "system", content: STAGE_B_SYSTEM });
  assert.deepEqual(a.messages[0], b.messages[0]);
  assert.doesNotMatch(a.messages[0].content, /q_first/);
  assert.match(a.messages[1].content, /q_first/);
  assert.notEqual(a.messages[1].content, b.messages[1].content);
});
