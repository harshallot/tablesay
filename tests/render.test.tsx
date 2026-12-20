// Server-renders each decision through the real OpenUI Renderer and library, to check what a diner would read.
import "./setup";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Renderer } from "@openuidev/react-lang";
import { decide, readAsk } from "../src/lib/ask/decide";
import { localAsk } from "../src/lib/ask/compose";
import { AskContext, askLibrary, type AskActions } from "../src/lib/ask/library";
import { DISH_BY_ID } from "../src/data/menu";
import { bestMatch, cardReason, DishCardFace } from "../src/lib/meal/openui/DishCard";
import { freshMeal } from "../src/lib/meal/fresh";
import { MiniTray, OrderReceipt, type TrayMode } from "../src/lib/meal/openui/OrderTray";
import { cardActions, trayAction } from "../src/lib/meal/openui/registry";
import type { Meal, Task, Turn } from "../src/lib/meal/types";
import { EMPTY_PARTY, parseNote } from "../src/lib/party";

const noop = () => {};
const act: AskActions = { add: noop, open: noop, refine: noop, choose: noop, setGoal: noop, setCount: noop, askServer: noop, showServer: noop, edit: noop, browse: noop, helpChoose: noop, search: noop, saved: {} };
const render = (t: string, party = EMPTY_PARTY, subtotal = 0) => {
  const d = decide(readAsk(t, party), { party, subtotal });
  const html = renderToStaticMarkup(
    <AskContext.Provider value={{ d, act }}>
      <Renderer response={localAsk(d)} library={askLibrary} isStreaming={false} />
    </AskContext.Provider>,
  );
  return { d, text: html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim() };
};

test("render: each decision shows its own pieces with app-bound prices and counts", () => {
  const crispy = render("Four of us, crispy, not too spicy.");
  console.log("CRISPY:", crispy.text);
  assert.match(crispy.text, /For 4: 2 each/);
  const tikka = render("How many pieces in the tikka?");
  console.log("TIKKA:", tikka.text);
  assert.match(tikka.text, /6 pieces a plate/);
  const party = { ...parseNote("Six of us", EMPTY_PARTY), budget: 3000, budgetScope: "meal" as const };
  const sweet = render("Gulab Jamun or Rasmalai? Just one piece each.", party, 2535);
  console.log("SWEET:", sweet.text);
  assert.match(sweet.text, /₹465/);
  assert.match(sweet.text, /Over your budget by ₹90/);
  const water = render("Can we get water first?");
  console.log("WATER:", water.text);
  assert.match(water.text, /not a dish/);
  const allergy = render("I'm allergic to peanuts. Is this safe?");
  console.log("ALLERGY:", allergy.text);
  assert.doesNotMatch(allergy.text, /is safe|are safe/i);
  const protein = render("I want to complete my protein today");
  console.log("PROTEIN:", protein.text);
  assert.match(protein.text, /don't have protein amounts/);
  const lost = render("asparagus ravioli please");
  console.log("LOST:", lost.text);
  assert.match(lost.text, /asparagus ravioli/);
  const any = render("Surprise me");
  console.log("SURPRISE:", any.text);
  assert.match(any.text, /A crispy bite/);
  const budget = render("Can we do it within ₹500?", EMPTY_PARTY, 0);
  console.log("BUDGET:", budget.text);
});

test("render: a planner note about Jain preparation is never shown, an allergy note still is", async () => {
  const { tableLibrary } = await import("../src/lib/library");
  const src = `root = Note("jain", "Jain preparations made on request. Please confirm with server.")`;
  const html = renderToStaticMarkup(<Renderer response={src} library={tableLibrary} isStreaming={false} />);
  assert.ok(!/Jain preparations/i.test(html), html);
  const ok = renderToStaticMarkup(<Renderer response={`root = Note("allergy", "Ask about nuts")`} library={tableLibrary} isStreaming={false} />);
  assert.match(ok, /kitchen must confirm/);
});

test("planner swaps keep the diets the original dish served", async () => {
  const { keepsDiet } = await import("../src/lib/library");
  const { DISH_BY_ID } = await import("../src/data/menu");
  const jainTable = { jain: 2, veg: 2, vegan: 0 };
  assert.equal(keepsDiet(DISH_BY_ID["jain-paneer-tikka"], DISH_BY_ID["paneer-tikka"], jainTable), false);
  assert.equal(keepsDiet(DISH_BY_ID["jain-paneer-tikka"], DISH_BY_ID["corn-cheese-balls"], jainTable), true);
  assert.equal(keepsDiet(DISH_BY_ID["paneer-tikka"], DISH_BY_ID["chicken-tikka"], { jain: 0, veg: 3, vegan: 0 }), false);
  assert.equal(keepsDiet(DISH_BY_ID["jain-paneer-tikka"], DISH_BY_ID["paneer-tikka"], { jain: 0, veg: 0, vegan: 0 }), true);
});

const paneer = DISH_BY_ID["paneer-tikka"];
const cardTask = (ids: string[], prefs: Task["prefs"] = {}): Task => ({
  id: "t", audienceIds: ["aud_table"], purpose: "suggest", status: "open", page: 0, shown: ids, rejected: [],
  course: "starter", visible: { page: 0, ids }, prefs,
});

test("DishCard: full and compact keep the catalogue photo, price, named buttons and original @Do ids", () => {
  const choose = { steps: [{ type: "custom_action", name: "Do", params: { actionId: "c_t_paneer_tikka" } }] };
  const turn: Turn = { turnId: "t1", input: { kind: "tap" }, generated: "composer", status: "active", program: null,
    actionMap: { e_t_paneer_tikka: { kind: "intent", intent: "explain", dishIds: [paneer.id], label: "What is this?" } } };
  const actions: unknown[] = [];
  const handlers = cardActions(paneer, "t", choose, turn, (_, __, action) => { actions.push(action); });
  handlers.onAdd();
  handlers.onMore!();
  assert.equal(actions[0], choose);
  assert.deepEqual(actions[1], { steps: [{ type: "custom_action", name: "Do", params: { actionId: "e_t_paneer_tikka" } }] });
  for (const variant of ["full", "compact"] as const) {
    const html = renderToStaticMarkup(<DishCardFace dish={paneer} variant={variant} {...handlers} />);
    assert.match(html, /<article.*aria-label="Paneer Tikka"/);
    assert.match(html, /wikimedia.org/);
    assert.match(html, /About 34 g protein/);
    assert.match(html, /6 pieces/);
    assert.match(html, /Medium/);
    assert.match(html, /aria-label="Add Paneer Tikka, ₹420"/);
    assert.match(html, /aria-label="Tell me more about Paneer Tikka"/);
    assert.equal(html.match(/<button/g)?.length, 2);
    assert.doesNotMatch(html, /Served (hot|cold)|Room temperature/);
    if (variant === "full") assert.match(html, /Why I would pick it/);
  }
});

test("DishCard: only a unique, positive match earns a badge, and reasons use catalogue terms", () => {
  const task = cardTask([paneer.id, "veg-crispy"], { ingredient: "paneer" });
  assert.ok(bestMatch(paneer, task));
  assert.ok(!bestMatch(DISH_BY_ID["veg-crispy"], task));
  assert.ok(!bestMatch(paneer, cardTask([paneer.id, "malai-paneer-tikka"], { ingredient: "paneer" })));
  assert.ok(!bestMatch(paneer, cardTask([paneer.id], { taste: "unknown" })));
  assert.match(cardReason(paneer, { taste: "grilled" }), /Grilled/);
  assert.doesNotMatch(cardReason(paneer, { taste: "invented guest text" }), /invented/);
  const html = renderToStaticMarkup(<DishCardFace dish={paneer} task={task} variant="full" onAdd={noop} />);
  assert.match(html, /Best match/);
});

test("DishCard: illustrated fallback, sold out, full and compact steppers have named controls", () => {
  const empty = renderToStaticMarkup(<DishCardFace dish={DISH_BY_ID["mushroom-tikka"]} variant="full" onAdd={noop} />);
  assert.match(empty, /dc-plate/);
  assert.doesNotMatch(empty, /<img/);
  for (const variant of ["full", "compact"] as const) {
    const sold = renderToStaticMarkup(<DishCardFace dish={{ ...paneer, available: false }} variant={variant} onAdd={noop} onSimilar={noop} />);
    assert.doesNotMatch(sold, /Add to order|Best match|aria-label="Add/);
    assert.match(sold, variant === "full" ? /All gone for today.*Find me something like it/ : /Sold out/);
    const added = renderToStaticMarkup(<DishCardFace dish={paneer} variant={variant} qty={2} onQty={noop} />);
    assert.match(added, /aria-label="Remove one Paneer Tikka"/);
    assert.match(added, /aria-label="Add one Paneer Tikka"/);
    assert.match(added, /aria-live="polite".*2/);
    assert.equal(added.match(/<button/g)?.length, 2);
    if (variant === "full") assert.match(added, /Good choice/);
  }
});

const receipt = (meal: Meal, mode: TrayMode = "view") => renderToStaticMarkup(
  <OrderReceipt meal={meal} glow={[]} mode={mode} onMode={noop} onStep={noop} onSend={noop} />,
);
const mini = (meal: Meal) => renderToStaticMarkup(<MiniTray meal={meal} onOpen={noop} />);
function round(): Meal {
  const m = freshMeal("7");
  const source = { kind: "guest" } as const;
  m.party = { total: 4, source };
  m.audiences.push({ id: "other", count: 2, rules: [], relation: { kind: "partition", of: "aud_table" }, source });
  m.rounds = [{ roundId: "r", title: "Round 1", channel: "draft", history: [] }];
  const line = { roundId: "r", status: "proposed", prep: null, ver: 1, source } as const;
  m.lines = [
    { ...line, lineId: "p", dishId: paneer.id, audienceIds: ["other"], qty: 1, pricePaise: paneer.price * 100, note: "Mild" },
    { ...line, lineId: "c", dishId: "chaas", audienceIds: ["other"], qty: 2, pricePaise: DISH_BY_ID.chaas.price * 100, note: null },
  ];
  return m;
}

test("OrderTray: empty plate, no invented party size, and a named mini button with the original @Do", () => {
  const empty = freshMeal("12");
  assert.match(receipt(empty), /<h2>The table is still empty/);
  assert.doesNotMatch(receipt(empty), /Send|stepper/);
  assert.match(mini(empty), /Table 12.*0 items · ₹0/);
  assert.doesNotMatch(mini(empty), /each|For null/);
  const html = mini(round());
  assert.match(html, /<button.*aria-haspopup="dialog".*For 4 · Table 7.*3 items · ₹610 · .*≈₹153 each.*View round/);
  assert.equal(html.match(/<button/g)?.length, 1);
  const turn: Turn = { turnId: "t", input: { kind: "tap" }, generated: "composer", status: "active", program: null,
    actionMap: { tray: { kind: "shell", control: "order", label: "Review the round" } } };
  const actions: unknown[] = [];
  const trigger = (_: unknown, __: unknown, action: unknown) => { actions.push(action); };
  assert.equal(trayAction("unknown", turn, trigger), undefined);
  trayAction("tray", turn, trigger)!();
  assert.deepEqual(actions, [{ steps: [{ type: "custom_action", name: "Do", params: { actionId: "tray" } }] }]);
});

test("OrderTray: opening and confirming show read-only lines with group labels, notes and totals", () => {
  const meal = round();
  const html = receipt(meal);
  assert.equal(html.match(/<h3>For the other two/g)?.length, 1);
  assert.match(html, /For 4 · Table 7.*Not sent yet.*Paneer Tikka.*Mild.*₹420.*Masala Chaas.*₹190/);
  assert.match(html, /Total.*About ₹153 each, before taxes.*₹610/);
  assert.match(html, /1×<\/strong> Paneer Tikka.*2×<\/strong> Masala Chaas/);
  assert.doesNotMatch(html, /ot-stepper|One less|One more|Yes, send/);
  assert.match(html, />Send to your server<.*>Change something</);
  const confirm = receipt(meal, { reviewed: meal });
  assert.match(confirm, /2×<\/strong> Masala Chaas.*>Yes, send Round 1<.*>Not yet</);
  assert.doesNotMatch(confirm, /ot-stepper|Change something/);
  const changed = receipt({ ...meal }, { reviewed: meal });
  assert.doesNotMatch(changed, /Yes, send|ot-stepper/);
  assert.match(changed, />Send to your server<.*>Change something</);
  meal.lines[1].audienceIds = [];
  assert.match(receipt(meal), /For the other two.*Paneer Tikka.*For the table.*Masala Chaas/);
});

test("OrderTray: Change something replaces quantity prefixes with named steppers only while editing", () => {
  const meal = round();
  const html = receipt(meal, "edit");
  assert.match(html, /For the other two.*Paneer Tikka.*Mild.*₹420.*Masala Chaas.*₹190/);
  assert.match(html, /aria-live="polite">1<.*aria-live="polite">2<.*₹610/);
  assert.equal(html.match(/ot-stepper/g)?.length, 2);
  assert.doesNotMatch(html, /×|Change something|Yes, send/);
  for (const name of ["Paneer Tikka", "Masala Chaas"]) {
    for (const action of ["One less", "One more"]) assert.ok(html.includes(`aria-label="${action} ${name}"`));
  }
  assert.match(html, />Send to your server<.*>Done editing</);
  assert.doesNotMatch(receipt(meal, "view"), /ot-stepper|Done editing/);
});

test("OrderTray: held items stay visible, outside the count and split, with no release or quantity controls", () => {
  const meal = round();
  meal.lines[1].status = "held";
  assert.match(mini(meal), /1 item · ₹420 · .*≈₹105 each.*₹190 on hold/);
  const html = receipt(meal);
  assert.match(html, /Masala Chaas.*On hold.*Total.*About ₹105 each.*₹190 on hold, not counted.*₹420/);
  const editing = receipt(meal, "edit");
  assert.match(editing, /One more Paneer Tikka.*2×<\/strong> Masala Chaas.*On hold/);
  assert.doesNotMatch(editing, /One (more|less) Masala Chaas|Release hold/);
  meal.lines[0].status = "held";
  assert.doesNotMatch(receipt(meal), /Send to|ot-stepper|Confirmed/);
});

test("OrderTray: sent lines lock, the fill waits for the server, a new draft is never presented as confirmed", () => {
  const meal = round();
  meal.rounds[0].channel = "shown";
  for (const l of meal.lines) l.status = "saved";
  const waiting = receipt(meal);
  assert.match(waiting, /role="status".*ot-ticket.*Waiting for your server.*ot-fill/);
  assert.doesNotMatch(waiting, /Confirmed|ot-stepper|Send to/);
  meal.rounds[0].channel = "confirmed";
  assert.match(receipt(meal), /role="status".*ot-rise.*ot-spark.*ot-bell.*Confirmed by your server/);
  assert.doesNotMatch(receipt(meal), /ot-ticket/);
  assert.doesNotMatch(receipt(meal), /ot-fill|ot-stepper|Send to|minutes/);
  meal.rounds.push({ roundId: "new", title: "Round 2", channel: "draft", history: [] });
  meal.lines.push({ ...round().lines[0], roundId: "new", lineId: "next" });
  assert.match(receipt(meal, { reviewed: meal }), /Confirmed.*Yes, send Round 2/);
  assert.doesNotMatch(receipt(meal), /ot-stepper/);
  const editing = receipt(meal, "edit");
  assert.equal(editing.match(/ot-stepper/g)?.length, 1);
  assert.equal(editing.match(/×/g)?.length, 2);
  assert.match(editing, /1×<\/strong> Paneer Tikka.*Confirmed.*2×<\/strong> Masala Chaas/);
  assert.doesNotMatch(receipt(meal), /Confirmed by your server/);
});

test("OrderTray: the ticket loops while waiting and stops under reduced motion", () => {
  const css = readFileSync("src/app/v4/_shell/shell.css", "utf8");
  assert.match(css, /\.ot-ticket\s*\{[^}]*animation:\s*ot-ticket\s+\.8s ease-in-out infinite/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^{]*\.ot-ticket\b[^{]*\{[^}]*animation:\s*none/);
});
