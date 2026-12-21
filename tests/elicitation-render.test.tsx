// Rendered elicitation faces: ChoiceChips, PartySize, SpiceLevel, BudgetPicker (QuestionFace in
// src/lib/meal/openui/Elicitation.tsx, wired by the registry) and the menu home. Static markup
// only — this suite has no DOM/interaction harness — so taps are checked by invoking the face's
// button handlers directly and by dispatching the same data-action ids in elicitation.test.ts.
import "./setup";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Renderer } from "@openuidev/react-lang";
import { QuestionFace, type QuestionName, type QuestionOption } from "../src/lib/meal/openui/Elicitation";
import { picker } from "../src/lib/meal/elicitation";
import { buildView } from "../src/lib/meal/openui/brief";
import { tablesayLibrary, TurnContext } from "../src/lib/meal/openui/registry";
import { turnFor } from "../src/lib/meal/turnlog";
import { freshMeal } from "../src/lib/meal/fresh";
import { reduce } from "../src/lib/meal/reduce";
import { __resetMealStore, adoptMeal, hydrateMeal } from "../src/lib/meal/store";
import { MenuHome } from "../src/app/v4/_shell/MenuHome";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import type { Meal, OpBody } from "../src/lib/meal/types";

const g = { kind: "guest" } as const;
const noop = () => {};
const voice = { onMic: noop, onSuggestion: noop };

function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_elicitation_render");
  bodies.forEach((b, i) => {
    const r = reduce(m, { ...b, opId: `o${i}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`${b.kind}: ${r.problem}`);
    m = r.next;
  });
  return m;
}
const ask = (payload: Extract<OpBody, { kind: "askPending" }>["question"]["payload"]): OpBody => ({
  kind: "askPending",
  question: { id: payload.id, kind: payload.kind, payload, askedTurnId: "t1", createdAt: 1 },
});

/** Options exactly as the registry builds them from a picker fact. */
function faceOptions(name: QuestionName, meal: Meal, payload: Parameters<typeof picker>[1]) {
  const { fact, options } = picker(meal, payload, `q_${payload.id}`, g);
  const mapped: QuestionOption[] = options.map(([id, a]) => ({
    id,
    label: fact.confirm === id && name === "ChoiceChips" ? "Done" : ("label" in a && a.label) || "Choose",
    state: fact.confirm === id ? "confirm" : fact.selected?.includes(id) ? "selected" : "available",
    pressed: a.kind === "op" && a.op.kind === "editQuestion" && name !== "PartySize"
      ? fact.selected?.includes(id) : undefined,
  }));
  return { fact, options: mapped };
}
const classFor: Record<QuestionName, string> = {
  ChoiceChips: "choice-chips", PartySize: "party-size", SpiceLevel: "spice-level", BudgetPicker: "budget-picker",
};
function renderFace(name: QuestionName, meal: Meal, payload: Parameters<typeof picker>[1]) {
  const { fact, options } = faceOptions(name, meal, payload);
  const picked: string[] = [];
  const html = renderToStaticMarkup(
    <QuestionFace name={name} className={classFor[name]} fact={fact} options={options} onPick={(id) => picked.push(id)} />,
  );
  return { html, fact, options, picked };
}
const dataActions = (html: string) => [...html.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1]);
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0]);

/** Invoke every rendered button's onClick in the element tree; returns the ids onPick received. */
function clickAll(name: QuestionName, meal: Meal, payload: Parameters<typeof picker>[1]) {
  const { fact, options } = faceOptions(name, meal, payload);
  const picked: string[] = [];
  const tree = QuestionFace({ name, className: classFor[name], fact, options, onPick: (id) => picked.push(id) });
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const el = node as { props?: Record<string, unknown> };
    if (el.props?.["data-action"] && typeof el.props.onClick === "function") (el.props.onClick as () => void)();
    walk(el.props?.children);
  };
  walk(tree);
  return { picked, options };
}

test("ChoiceChips single: prompt, one button per issued option, tap fires that exact action id", () => {
  const options: QuestionOption[] = ["Paneer Tikka", "Mushroom Tikka"].map((label, i) => ({
    id: `q_q1_${i}`, label, state: "available" as const,
  }));
  const picked: string[] = [];
  const html = renderToStaticMarkup(
    <QuestionFace name="ChoiceChips" className="choice-chips"
      fact={{ prompt: "Which tikka did you mean?" }} options={options} onPick={(id) => picked.push(id)} />,
  );
  assert.match(html, /class="choice-chips" data-state="single" aria-label="Which tikka did you mean\?"/);
  assert.match(html, /<p class="question-prompt">Which tikka did you mean\?<\/p>/);
  assert.deepEqual(dataActions(html), ["q_q1_0", "q_q1_1"]);
  assert.ok(buttons(html).every((b) => b.includes('data-state="available"')));
  assert.match(html, /Paneer Tikka/);
  assert.match(html, /Mushroom Tikka/);
  assert.doesNotMatch(html, /aria-pressed/, "single choice is not a toggle");
  void picked;
});

test("ChoiceChips multi: selected chips are pressed, Done is the confirm, Skip stays available", () => {
  const options: QuestionOption[] = [
    { id: "edit_q_q1_0", label: "starters for the table", state: "selected", pressed: true },
    { id: "edit_q_q1_1", label: "mains for the table", state: "available", pressed: false },
    { id: "q_q1_confirm", label: "Done", state: "confirm" },
    { id: "q_q1_skip", label: "Skip", state: "available" },
  ];
  const html = renderToStaticMarkup(
    <QuestionFace name="ChoiceChips" className="choice-chips"
      fact={{ prompt: "Which ideas do you mean?", state: "multi", selected: ["edit_q_q1_0"], confirm: "q_q1_confirm" }}
      options={options} onPick={noop} />,
  );
  assert.match(html, /class="choice-chips" data-state="multi" aria-label="Which ideas do you mean\?"/);
  assert.deepEqual(dataActions(html), options.map((o) => o.id));
  const [first, second, done] = buttons(html);
  assert.match(first, /data-state="selected" aria-pressed="true"/);
  assert.match(second, /data-state="available" aria-pressed="false"/);
  assert.match(done, /data-state="confirm"[^>]*>Done<\/button>/);
});

test("confirmed questions fold to the answer with a single Change button", () => {
  for (const name of ["ChoiceChips", "PartySize", "SpiceLevel", "BudgetPicker"] as const) {
    const html = renderToStaticMarkup(
      <QuestionFace name={name} className={classFor[name]}
        fact={{ prompt: "Table of 5 including 1 kid", state: "confirmed" }}
        options={[{ id: "change_answer", label: "Change", state: "change" }]} onPick={noop} />,
    );
    assert.match(html, new RegExp(`class="${classFor[name]}" data-state="confirmed"`), name);
    assert.match(html, /<p class="question-prompt">Table of 5 including 1 kid<\/p>/, name);
    assert.deepEqual(dataActions(html), ["change_answer"], name);
    assert.equal(buttons(html).length, 1, name);
    assert.match(buttons(html)[0], /data-state="change"[^>]*>Change<\/button>/, name);
  }
});

test("PartySize states: default, table-for-two, big-group, with adults/kids hooks and named steppers", () => {
  const meal = freshMeal("7", "meal_x");
  const cases = [
    { adults: 4, kids: 0, state: "default" },
    { adults: 2, kids: 0, state: "table-for-two" },
    { adults: 9, kids: 1, state: "big-group" },
  ] as const;
  for (const c of cases) {
    const { html, options } = renderFace("PartySize", meal, { id: "q1", kind: "party_size", adults: c.adults, kids: c.kids });
    assert.match(html, new RegExp(`class="party-size" data-state="${c.state}"`), c.state);
    assert.match(html, new RegExp(`data-adults="${c.adults}" data-kids="${c.kids}"`), c.state);
    assert.match(html, new RegExp(`aria-label="How many at the table\\? Adults ${c.adults}, kids ${c.kids}\\."`), c.state);
    assert.deepEqual(dataActions(html), options.map((o) => o.id), "every button is its issued action id");
    assert.ok(!html.includes("aria-pressed"), "steppers are not toggles");
  }
  const { html } = renderFace("PartySize", meal, { id: "q1", kind: "party_size", adults: 4, kids: 1 });
  for (const label of ["Fewer adults", "More adults", "Fewer kids", "More kids", "Table of 5 including 1 kid"]) {
    assert.ok(html.includes(label), label);
  }
  const { picked, options } = clickAll("PartySize", meal, { id: "q1", kind: "party_size", adults: 4, kids: 1 });
  assert.deepEqual(picked, options.map((o) => o.id), "each tap fires its own action id, in order");
});

test("SpiceLevel: each of the four levels renders selected with its catalogue label; no fifth level", () => {
  const meal = freshMeal("7", "meal_x");
  const labels = { none: "Not spicy", mild: "Mild", medium: "Medium", hot: "Spicy" } as const;
  for (const level of ["none", "mild", "medium", "hot"] as const) {
    const { html, options } = renderFace("SpiceLevel", meal, { id: "q1", kind: "spice_level", level });
    assert.match(html, new RegExp(`class="spice-level" data-state="${level}" aria-label="How spicy for the table\\?"`), level);
    assert.deepEqual(dataActions(html), options.map((o) => o.id), level);
    const selected = buttons(html).filter((b) => b.includes('data-state="selected"'));
    assert.equal(selected.length, 1, level);
    assert.ok(selected[0].includes(`data-action="edit_q_q1_${level}"`), level);
    assert.match(selected[0], /aria-pressed="true"/, level);
    assert.ok(html.includes(labels[level]), level);
    assert.ok(buttons(html).at(-1)!.includes('data-state="confirm"'), level);
  }
  const { html } = renderFace("SpiceLevel", meal, { id: "q1", kind: "spice_level", level: "hot" });
  assert.doesNotMatch(html, /Extreme|extra hot/i);
  const { picked, options } = clickAll("SpiceLevel", meal, { id: "q1", kind: "spice_level", level: "mild" });
  assert.deepEqual(picked, options.map((o) => o.id));
});

test("BudgetPicker: tier states, head/table modes, selected mode and tier, confirm label", () => {
  const meal = build({ kind: "party", total: 4, source: g });
  const median = (course: string) => {
    const prices = MENU.filter((d) => d.available && d.course === course).map((d) => d.price).sort((a, b) => a - b);
    return prices[Math.floor(prices.length / 2)];
  };
  const light = median("snack");
  const proper = light + median("main");
  const feast = proper + median("starter") + median("dessert");
  for (const mode of ["head", "table"] as const) {
    const scale = mode === "head" ? 1 : 4;
    const { html, options } = renderFace("BudgetPicker", meal, { id: "q1", kind: "budget_picker", mode, tier: 1 });
    assert.match(html, new RegExp(`class="budget-picker" data-state="proper-meal" aria-label="What should we keep it under\\?" data-mode="${mode}"`), mode);
    assert.deepEqual(dataActions(html), options.map((o) => o.id), mode);
    assert.ok(html.includes(`Light ₹0–₹${light * scale}`), mode);
    assert.ok(html.includes(`Proper meal ₹${light * scale + 1}–₹${proper * scale}`), mode);
    assert.ok(html.includes(`Feast ₹${proper * scale + 1}–₹${feast * scale}`), mode);
    assert.ok(html.includes(`Proper meal · up to ₹${proper * 4} total`), "confirm names the table total in both modes");
    const selected = buttons(html).filter((b) => b.includes('data-state="selected"'));
    assert.deepEqual(selected.map((b) => /data-action="([^"]+)"/.exec(b)![1]),
      [`edit_q_q1_${mode}`, "edit_q_q1_tier_1"], mode);
    assert.ok(selected.every((b) => b.includes('aria-pressed="true"')), mode);
  }
  for (const [tier, state] of [[0, "light"], [2, "feast"]] as const) {
    const { html } = renderFace("BudgetPicker", meal, { id: "q1", kind: "budget_picker", mode: "table", tier });
    assert.match(html, new RegExp(`data-state="${state}"`), state);
  }
  const { picked, options } = clickAll("BudgetPicker", meal, { id: "q1", kind: "budget_picker", mode: "head", tier: 0 });
  assert.deepEqual(picked, options.map((o) => o.id));
});

test("registry renders the issued question through the real program: ids, labels and states survive", () => {
  const meal = build(
    { kind: "party", total: 3, source: g },
    ask({ id: "q_b1", kind: "budget_picker", mode: "head", tier: 0 }),
  );
  localStorage.clear();
  __resetMealStore();
  hydrateMeal("7");
  assert.ok(adoptMeal(meal));
  const view = buildView({ meal, turnId: "t1", newLineId: (k) => `ln_${k}` });
  const { turn } = turnFor(view, "t1", { kind: "tap" });
  assert.ok(turn.program);
  const html = renderToStaticMarkup(
    <TurnContext.Provider value={{ turn, voice, firstTurn: false, glow: null }}>
      <Renderer response={turn.program} library={tablesayLibrary} isStreaming={false} />
    </TurnContext.Provider>,
  );
  assert.match(html, /class="budget-picker" data-state="light"/);
  assert.match(html, /data-mode="head"/);
  assert.match(html, /What should we keep it under\?/);
  const question = view.brief.questions[0];
  assert.deepEqual(dataActions(html), question.options, "rendered buttons are exactly the host-issued options");
  for (const id of question.options) {
    const action = view.actionMap[id];
    assert.ok("label" in action && action.label && html.includes(action.label), id);
  }
});

// ---------- menu home ----------

const home = (meal: Meal, state: "idle" | "listening" | "thinking") => renderToStaticMarkup(
  <MenuHome meal={meal} voice={voice} state={state} focusInput={noop} after={noop} onPlan={noop} />,
);

test("MenuHome idle/listening/thinking: state hook, talk/type/plan actions, greeting", () => {
  const meal = freshMeal("7", "meal_home");
  for (const state of ["idle", "listening", "thinking"] as const) {
    const html = home(meal, state);
    assert.match(html, new RegExp(`class="menu-home" data-state="${state}" aria-label="Menu home"`), state);
    assert.match(html, /data-action="home_talk" aria-label="Start talking"/, state);
    assert.match(html, /data-action="home_type"/, state);
    assert.match(html, /Not sure what to order\?/, state);
    assert.match(html, /data-action="home_plan"[^>]*>Plan a round<\/button>/, state);
    assert.match(html, /Hello! I&#x27;m Tablesay\. Tell me who is eating/, state);
    if (state === "idle") assert.doesNotMatch(html, /data-action="home_talk"[^>]*disabled/);
    else assert.match(html, /data-action="home_talk"[^>]*disabled/, `${state} disables the pad`);
  }
});

test("MenuHome filters start available and unpressed; browse starts closed", () => {
  const html = home(freshMeal("7", "meal_home"), "idle");
  for (const [id, label] of [["veg", "Veg"], ["jain", "Jain"], ["mild", "Mild"], ["under_200", "Under ₹200"]] as const) {
    assert.match(html, new RegExp(`data-action="home_filter_${id}" data-state="available" aria-pressed="false"[^>]*>${label}</button>`), id);
  }
  assert.match(html, /data-action="home_browse" aria-expanded="false"[^>]*>Browse menu<\/button>/);
  assert.doesNotMatch(html, /home-browse" data-state=/, "no results list until browse opens");
  assert.doesNotMatch(html, /data-action="home_add_/, "no catalogue rows until browse opens");
});

test("MenuHome favourites: catalogue names/prices, dahi-batata-puri key, idle and added steppers", () => {
  const idle = home(freshMeal("7", "meal_home"), "idle");
  assert.match(idle, /<ul class="home-favourites" aria-label="Favourites">/);
  for (const dishId of ["vada-pav", "sev-puri", "dahi-puri", "pav-bhaji"]) {
    const d = DISH_BY_ID[dishId];
    assert.ok(idle.includes(`${d.name} · ₹${d.price}`), dishId);
    assert.match(idle, new RegExp(`aria-label="Add one ${d.name}"`), dishId);
    assert.match(idle, new RegExp(`aria-label="Remove one ${d.name}"[^>]*disabled|disabled[^>]*aria-label="Remove one ${d.name}"`), dishId);
  }
  assert.match(idle, /data-action="home_dahi-batata-puri_inc"/, "the home key keeps the long name");
  assert.match(idle, /data-action="home_dahi-batata-puri_dec"/);
  assert.equal(idle.match(/class="home-favourite" data-state="idle"/g)?.length, 4);

  const added = home(build({
    kind: "stage", roundId: "r1", source: g,
    lines: [{ lineId: "L1", dishId: "dahi-puri", qty: 2, audienceIds: ["aud_table"], prep: null }],
  }), "idle");
  assert.match(added, /class="home-favourite" data-state="added"/);
  assert.match(added, /<output[^>]*>2<\/output>/);
  const dec = buttons(added).find((b) => b.includes('data-action="home_dahi-batata-puri_dec"'))!;
  assert.doesNotMatch(dec, /disabled/, "dec is live once a quantity is staged");
});

test("MenuHome hides favourites the table cannot have", () => {
  const jainTable = build(
    { kind: "party", total: 2, source: g },
    { kind: "audience", audience: { id: "aud_table", count: 2, relation: { kind: "root" }, rules: ["veg", "jain"], source: g } },
  );
  const html = home(jainTable, "idle");
  assert.doesNotMatch(html, /home_sev-puri_inc/, "sev-puri is Jain on request only, so it is not offered");
  assert.doesNotMatch(html, /home_vada-pav_inc/);
  assert.doesNotMatch(html, /class="home-favourite"/, "no favourite suits a Jain table");
});
