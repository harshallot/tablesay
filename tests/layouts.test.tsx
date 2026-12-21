import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { sheetKeyDown } from "../src/app/v4/_shell/BottomSheet";
import { foldedRows, FoldedRow } from "../src/app/v4/_shell/TurnStack";
import { __setPost, sendTurn, tap, welcome } from "../src/lib/meal/dispatch";
import { freshMeal } from "../src/lib/meal/fresh";
import { buildView } from "../src/lib/meal/openui/brief";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, getMeal, hydrateMeal } from "../src/lib/meal/store";
import { activeTurn, turnFor } from "../src/lib/meal/turnlog";

test("D1 folds a prior answer and Edit reopens the guest's words without replaying the turn", () => {
  let meal = freshMeal("7", "fold");
  for (const turnId of ["first", "next"]) {
    const view = buildView({ meal, turnId, newLineId: (key) => key });
    const turn = turnFor(view, turnId, { kind: "text", text: "We're four" }, ["Table of 4"]);
    const r = reduce(meal, { ...turn, mealId: meal.mealId, baseRev: meal.rev, opId: turnId });
    assert.ok(r.ok);
    meal = r.next;
  }
  const rows = foldedRows(meal);
  assert.equal(rows.length, 1);
  let editing: string | null = null;
  const render = () => FoldedRow({ row: rows[0], editing: editing === "first", disabled: false,
    onEdit: (id) => { editing = id; }, onSend: () => assert.fail("Edit must not submit") });
  const folded = render();
  assert.match(renderToStaticMarkup(folded), /data-state="folded".*Table of 4.*Edit/);
  folded.props.children.props.children[1].props.onClick();
  assert.match(renderToStaticMarkup(render()), /data-state="editing".*value="We&#x27;re four".*Cancel/);
  assert.equal(activeTurn(meal)?.turnId, "next");
});

test("D3 Escape closes the sheet and prevents a second native cancel", () => {
  let closed = 0;
  let prevented = false;
  sheetKeyDown({ key: "Escape", shiftKey: false, currentTarget: {} as HTMLDialogElement,
    preventDefault: () => { prevented = true; } }, () => { closed++; });
  assert.equal(closed, 1);
  assert.ok(prevented);
});

test("D4 a new explanation steps the task back and the original focus chip resumes the same page", async () => {
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  const m = freshMeal("7", "interrupt");
  m.tasks.push({ id: "starters", audienceIds: ["aud_table"], purpose: "suggest", course: "starter",
    prefs: {}, status: "open", page: 0, shown: [], rejected: [] });
  assert.ok(adoptMeal(m));
  welcome();
  const before = getMeal();
  assert.equal(activeTurn(before)?.focus, "starters");
  __setPost(async () => ({ seq: 1, eventId: "explain", status: "ok", intents: ["explain"], focus: ["pav-bhaji"],
    changes: [], questions: [], idMap: {}, provenance: { a: { model: "test", ms: 0 } } }));
  try {
    await sendTurn({ text: "What is pav bhaji?" });
    const interrupted = activeTurn(getMeal())!;
    assert.equal(interrupted.focus, null);
    assert.match(interrupted.program!, /DishExplainer/);
    assert.doesNotMatch(interrupted.program!, /DietMix\("starters"/);
    assert.match(interrupted.program!, /Back to Starters.*@Do\("f_starters"\)/);
    assert.ok(tap("f_starters").ok);
    const resumed = activeTurn(getMeal())!;
    assert.equal(resumed.focus, "starters");
    assert.match(resumed.program!, /DietMix\("starters"/);
    assert.doesNotMatch(resumed.program!, /Back to|DishExplainer/);
    assert.deepEqual(getMeal().tasks, before.tasks);
    assert.deepEqual(getMeal().undo, before.undo);
  } finally {
    __setPost(null);
  }
});
