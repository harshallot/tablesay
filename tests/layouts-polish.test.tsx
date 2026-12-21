import "./setup";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { sheetKeyDown } from "../src/app/v4/_shell/BottomSheet";
import { dockHeightPx, dockHeightStyle, observeDockHeight } from "../src/app/v4/_shell/dockHeight";
import { foldedRows, FoldedRow, TurnStack } from "../src/app/v4/_shell/TurnStack";
import { Renderer } from "@openuidev/react-lang";
import { tablesayLibrary, TurnContext } from "../src/lib/meal/openui/registry";
import { __setPost, __setPostB, setComposeMode, sendTurn, tap, undo, welcome } from "../src/lib/meal/dispatch";
import { freshMeal } from "../src/lib/meal/fresh";
import { buildView } from "../src/lib/meal/openui/brief";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn, pinnedSummary, turnFor } from "../src/lib/meal/turnlog";
import type { Meal, Task } from "../src/lib/meal/types";

const css = readFileSync(new URL("../src/app/v4/_shell/layouts.css", import.meta.url), "utf8");

test("layouts CSS: green folded row, pinned bar, sheet handle, resume chip, 44px, reduced motion", () => {
  assert.match(css, /\.v4-folded\[data-state="folded"\][^}]*background: #e3f1e6/);
  assert.match(css, /\.v4-pinned\[data-state="pinned"\]/);
  assert.match(css, /Earlier|text-transform: uppercase/);
  assert.match(css, /\.v4-bottom-sheet \.sheet\.v4-sheet::before[^}]*width: 40px[^}]*height: 5px[^}]*background: #dcc4aa/);
  assert.match(css, /@keyframes ly-sheet-up/);
  assert.match(css, /@keyframes ly-fold/);
  assert.match(css, /@keyframes ly-rise/);
  assert.match(css, /\.v4-chip\[data-state="resume"\][^}]*min-height: 48px/);
  assert.match(css, /\.v4-folded\[data-state="folded"\] \.link[^}]*min-height: 44px[^}]*min-width: 44px/);
  const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
  assert.match(reduced, /animation: none/);
  assert.match(reduced, /ly-sheet|sheet\.v4-sheet/);
  assert.match(reduced, /data-state="resume"/);
});

function mealWithTurns(count: number, input: Meal["turns"][number]["input"] = { kind: "text", text: "We're four" }) {
  let meal = freshMeal("7", "long");
  for (let i = 0; i < count; i++) {
    const turnId = `t${i}`;
    const view = buildView({ meal, turnId, newLineId: (key) => key });
    const turn = turnFor(view, turnId, input, [`Table of ${i + 2}`]);
    const r = reduce(meal, { ...turn, mealId: meal.mealId, baseRev: meal.rev, opId: turnId });
    assert.ok(r.ok);
    meal = r.next;
  }
  return meal;
}

test("D1 Menu home and the turn stack use distinct keys when the saved meal replaces the server meal", () => {
  const shell = readFileSync("src/app/v4/_shell/Shell.tsx", "utf8");
  const keys = [...shell.matchAll(/<(?:MenuHome|TurnStack)\s+key=\{(.+?)\}\s/g)].map((match) => match[1]);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1], "A shared key leaves a duplicate Menu home after hydration");
});

test("D1 long history: every answered turn folds, only the latest stays active", () => {
  const meal = mealWithTurns(12);
  const rows = foldedRows(meal);
  assert.equal(rows.length, 11);
  assert.equal(activeTurn(meal)?.turnId, "t11");
  const html = renderToStaticMarkup(<TurnStack rows={rows} disabled={false} onSend={() => {}} />);
  assert.equal((html.match(/v4-folded" data-state="folded"/g) ?? []).length, 11);
  assert.equal((html.match(/>Edit</g) ?? []).length, 11);
  assert.match(html, /aria-label="Answered requests"/);
});

test("D1 tap answers fold to the host summary and Edit drafts that summary", () => {
  const meal = mealWithTurns(2, { kind: "tap", text: "" });
  const rows = foldedRows(meal);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].summary, "Table of 2");
  assert.equal(rows[0].draft, "Table of 2");
});

test("D1 Edit cancel and unchanged submit never send; a changed submit corrects that turn", () => {
  const row = { id: "t0", summary: "Table of 4", draft: "We're four" };
  const sent: [string, string][] = [];
  let editing: string | null = "t0";
  const render = () => FoldedRow({ row, editing: editing === "t0", disabled: false,
    onEdit: (id) => { editing = id; }, onSend: (text, id) => sent.push([text, id]) });
  const form = render().props.children;
  // Cancel button is the form's third child.
  form.props.children[2].props.onClick();
  assert.equal(editing, null);
  assert.deepEqual(sent, []);
  editing = "t0";
  const submit = (value: string) => render().props.children.props.onSubmit({
    preventDefault: () => {}, currentTarget: {},
  });
  // FormData is not available for a fake form in node; exercise the handler guard via a real FormData shim.
  const realFormData = globalThis.FormData;
  try {
    let value = "We're four";
    globalThis.FormData = class { get() { return value; } } as never;
    submit(value);
    assert.deepEqual(sent, [], "unchanged words do not replay the turn");
    editing = "t0";
    value = "We're six";
    submit(value);
    assert.deepEqual(sent, [["We're six", "t0"]]);
  } finally {
    globalThis.FormData = realFormData;
  }
});

test("D1 pinned summary names saved rounds and stays empty before anything is earlier", () => {
  const meal = freshMeal("7", "pinned");
  assert.equal(pinnedSummary(meal), null);
  meal.rounds.push({ roundId: "r1", title: "Starters", channel: "shown" } as Meal["rounds"][number]);
  meal.lines.push({ lineId: "l1", roundId: "r1", audienceIds: ["aud_table"], dishId: "pav-bhaji",
    prep: null, qty: 2, pricePaise: 22000, status: "saved", ver: 1 } as Meal["lines"][number]);
  assert.match(pinnedSummary(meal)!, /Starters \(with your server\): 2 × Pav Bhaji/);
});

test("D2 dock height: padding basis is whole, never negative, and follows resizes", () => {
  assert.equal(dockHeightPx(191.2), 192);
  assert.equal(dockHeightPx(-4), 0);
  assert.equal(dockHeightPx(Number.NaN), 0);
  assert.deepEqual(dockHeightStyle(207), { "--v4-dock-height": "207px" });
  let height = 120;
  const seen: number[] = [];
  let notify = () => {};
  class FakeRO { constructor(cb: () => void) { notify = cb; } observe() {} disconnect() {} }
  const stop = observeDockHeight({ getBoundingClientRect: () => ({ height }) },
    (px) => seen.push(px), { ResizeObserver: FakeRO });
  height = 191.1;
  notify();
  notify();
  stop();
  assert.deepEqual(seen, [120, 192]);
});

test("D3 sheet Tab wraps both ways and leaves ordinary Tab alone", () => {
  const stops = [0, 1, 2].map((i) => ({ tabIndex: 0, getClientRects: () => [1], focused: false,
    focus() { this.focused = true; }, i }));
  const dialog = { querySelectorAll: () => stops, ownerDocument: { activeElement: stops[2] } };
  let prevented = 0;
  const ev = (shiftKey: boolean) => ({ key: "Tab", shiftKey, currentTarget: dialog as never,
    preventDefault: () => { prevented++; } });
  sheetKeyDown(ev(false), () => assert.fail("Tab must not close"));
  assert.ok(stops[0].focused, "Tab at the last control wraps to the first");
  dialog.ownerDocument.activeElement = stops[0];
  sheetKeyDown(ev(true), () => assert.fail("Tab must not close"));
  assert.ok(stops[2].focused, "Shift+Tab at the first control wraps to the last");
  dialog.ownerDocument.activeElement = stops[1];
  const before = prevented;
  sheetKeyDown(ev(false), () => assert.fail("Tab must not close"));
  assert.equal(prevented, before, "mid-list Tab is the browser's");
});

const task = (id: string, course: Task["course"], status: Task["status"] = "open"): Task =>
  ({ id, audienceIds: ["aud_table"], purpose: "suggest", course, prefs: {}, status, page: 0, shown: [], rejected: [] });

function seed(tasks: Task[]) {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  const m = freshMeal("7", "layouts");
  m.tasks.push(...tasks);
  assert.ok(adoptMeal(m));
  welcome();
  return getMeal();
}

const reply = (eventId: string, extra: object) => (async () => ({
  seq: 1, eventId, status: "ok" as const, changes: [], questions: [], idMap: {},
  provenance: { a: { model: "test", ms: 0 } }, intents: [], ...extra,
})) as never;

test("D4 renders the dish answer above Back even if Stage B omits it", async () => {
  setComposeMode("a+b");
  __setPostB(async () => ({ program: 'root = Turn("What would you like?", [])', ms: 1 }));
  try {
    for (const [intent, focus, question, answer] of [
      ["explain", ["pav-bhaji"], "What is the pav bhaji?", /closer look at Pav Bhaji.*class="de-explain".*class="de-desc".*Back to Starters/s],
      ["compare", ["paneer-tikka", "hara-bhara-kabab"], "Paneer tikka or hara bhara kebab?", /two dishes compare.*class="cp-compare".*Back to Starters/s],
    ] as const) {
      seed([task("starters", "starter")]);
      __setPost(reply(intent, { intents: [intent], focus }));
      await sendTurn({ text: question });
      const turn = activeTurn(getMeal())!;
      assert.ok(turn.program);
      const html = renderToStaticMarkup(
        <TurnContext.Provider value={{ turn, voice: { onMic() {}, onSuggestion() {} }, firstTurn: false, glow: null }}>
          <Renderer response={turn.program} library={tablesayLibrary} isStreaming={false} />
        </TurnContext.Provider>,
      );
      assert.match(html, answer);
      assert.doesNotMatch(html, /What would you like/);
    }
  } finally {
    __setPost(null);
    __setPostB(null);
    setComposeMode("a+composer");
  }
});

test("D4 interrupt by explanation, then resume after reload restores the same task page", async () => {
  seed([task("starters", "starter")]);
  __setPost(reply("explain", { intents: ["explain"], focus: ["pav-bhaji"] }));
  try {
    await sendTurn({ text: "What is the pav bhaji?" });
    let active = activeTurn(getMeal())!;
    assert.equal(active.focus, null);
    assert.match(active.program!, /DishExplainer/);
    assert.match(active.program!, /Back to Starters/);
    // Reload: a fresh store hydrating from localStorage keeps the interrupt and its resume chip.
    __resetMealStore();
    hydrateMeal("7");
    active = activeTurn(getMeal())!;
    assert.match(active.program!, /Back to Starters.*@Do\("f_starters"\)/);
    assert.ok(tap("f_starters").ok);
    active = activeTurn(getMeal())!;
    assert.equal(active.focus, "starters");
    assert.match(active.program!, /DietMix\("starters"/);
    assert.doesNotMatch(active.program!, /Back to|DishExplainer/);
  } finally {
    __setPost(null);
  }
});

test("D4 interrupt by a second task keeps both tasks and resumes the first", async () => {
  seed([task("starters", "starter"), task("mains", "main")]);
  __setPost(reply("mains", { intents: ["suggest"], focus: ["mains"] }));
  try {
    await sendTurn({ text: "And mains for later?" });
    const active = activeTurn(getMeal())!;
    assert.deepEqual(getMeal().tasks.map((t) => [t.id, t.status]),
      [["starters", "open"], ["mains", "open"]]);
    if (/Back to/.test(active.program!)) {
      assert.ok(tap("f_starters").ok);
      assert.equal(activeTurn(getMeal())?.focus, "starters");
    }
  } finally {
    __setPost(null);
  }
});

test("D4 declined or fulfilled tasks never offer a resume chip", () => {
  for (const status of ["declined", "fulfilled"] as const) {
    const meal = freshMeal("7", status);
    meal.tasks.push(task("starters", "starter", status));
    const view = buildView({ meal, turnId: "x", newLineId: (k) => k });
    assert.doesNotMatch(view.brief.focus ?? "", /starters/);
    const program = JSON.stringify(view.brief);
    assert.doesNotMatch(program, /Back to Starters/);
  }
});

test("D4 Undo after adding during an interrupt restores the tray, resume still works", async () => {
  seed([task("starters", "starter")]);
  __setPost(reply("explain2", { intents: ["explain"], focus: ["pav-bhaji"] }));
  try {
    await sendTurn({ text: "What is the pav bhaji?" });
    const add = [...activeTurn(getMeal())!.program!.matchAll(/@Do\("(c_[^"]+)"\)/g)]
      .map((m) => m[1]).find((id) => id.includes("pav"));
    if (add) {
      assert.ok(tap(add).ok);
      assert.ok(getMeal().lines.length > 0);
      assert.ok(undo().ok);
      assert.equal(getMeal().lines.length, 0);
    }
    assert.ok(tap("f_starters").ok);
    assert.equal(activeTurn(getMeal())?.focus, "starters");
  } finally {
    __setPost(null);
  }
});
