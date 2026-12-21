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
import { WaiterVoiceFace, type VoiceState } from "../src/lib/meal/openui/WaiterVoice";
import { buildView, type ViewInput } from "../src/lib/meal/openui/brief";
import { turnFor } from "../src/lib/meal/turnlog";
import { cardActions, trayAction, tablesayLibrary, TurnContext } from "../src/lib/meal/openui/registry";
import type { Line, Meal, Task, Turn } from "../src/lib/meal/types";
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
  assert.equal(mini(empty), "");
  const first = round();
  first.lines.pop();
  assert.match(mini(first), /1 item · ₹420.*View round/);
  first.lines[0].status = "held";
  assert.match(mini(first), /₹420 on hold, not counted/);
  assert.doesNotMatch(mini(first), /0 items|₹0/);
  first.lines.pop();
  assert.equal(mini(first), "");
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

import { bestCompareIndex, chosenCompareIndex, compareChoose, DishCompareFace, DishExplainerFace, tasteBars } from "../src/lib/meal/openui/CompareExplainer";

const sev = DISH_BY_ID["sev-puri"];
const dahi = DISH_BY_ID["dahi-puri"];
const compareTask = (prefs: Task["prefs"] = {}, status: Task["status"] = "open"): Task => ({
  id: "t", audienceIds: ["aud_table"], purpose: "compare", status, page: 0, shown: [sev.id, dahi.id], rejected: [],
  course: "starter", visible: { page: 0, ids: [sev.id, dahi.id] }, prefs,
});
const buttonNames = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);

test("DishCompare: canvas layout, Best match only on the strictly higher score, named buttons, original @Do ids", () => {
  const task = compareTask({ ingredient: "potato" });
  assert.equal(bestCompareIndex([sev, dahi], task), 1);
  assert.equal(bestCompareIndex([sev, dahi], compareTask()), -1);
  assert.equal(bestCompareIndex([sev, dahi], compareTask({ taste: "crunchy" })), -1);
  const chooseA = { steps: [{ type: "custom_action", name: "Do", params: { actionId: "c_t_sev_puri" } }] };
  const chooseB = { steps: [{ type: "custom_action", name: "Do", params: { actionId: "c_t_dahi_puri" } }] };
  const fired: unknown[] = [];
  const trigger = (_: string, __: undefined, action: never) => { fired.push(action); };
  const onChoose: [() => void, () => void] = [compareChoose(sev, chooseA, trigger), compareChoose(dahi, chooseB, trigger)];
  onChoose[1]();
  assert.deepEqual(fired, [chooseB]);
  const html = renderToStaticMarkup(<DishCompareFace dishes={[sev, dahi]} task={task} chosen={-1} onChoose={onChoose} />);
  assert.match(html, /<h2[^>]*>Sev Puri or Dahi Batata Puri\?<\/h2>/);
  assert.equal(html.match(/Best match/g)?.length, 2); // badge plus verdict, both for the same dish
  assert.match(html, /cp-badge cp-nudge">Best match/);
  assert.match(html, /₹125/);
  assert.match(html, /₹155/);
  assert.match(html, /Spice/);
  assert.match(html, /Medium/);
  assert.match(html, /Mild/);
  assert.match(html, /About 8 g/);
  assert.match(html, /About 9 g/);
  assert.match(html, /Jain option/);
  assert.match(html, /Not on the Jain menu/);
  assert.doesNotMatch(html, /My pick|Chosen|cp-stamp/);
  const buttons = buttonNames(html);
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /aria-label="Add Sev Puri, ₹125"/);
  assert.match(buttons[1], /aria-label="Add Dahi Batata Puri, ₹155"/);
  assert.match(html, />Go with Sev</);
  assert.match(html, />Go with Dahi</);
  const noBadge = renderToStaticMarkup(<DishCompareFace dishes={[sev, dahi]} task={compareTask()} chosen={-1} onChoose={onChoose} />);
  assert.doesNotMatch(noBadge, /Best match|cp-badge/);
});

test("DishCompare: chosen stamp, other card steps back, Added and Swap keep the same actions", () => {
  const task = compareTask({ ingredient: "potato" }, "fulfilled");
  const line: Line = { lineId: "l", roundId: "r", audienceIds: ["aud_table"], dishId: dahi.id, prep: null, qty: 1, pricePaise: dahi.price * 100, note: null, status: "proposed", ver: 1, source: { kind: "guest" } };
  assert.equal(chosenCompareIndex([sev, dahi], task, [line]), 1);
  assert.equal(chosenCompareIndex([sev, dahi], compareTask(), [line]), -1);
  assert.equal(chosenCompareIndex([sev, dahi], task, [{ ...line, status: "held" }]), -1);
  const html = renderToStaticMarkup(<DishCompareFace dishes={[sev, dahi]} task={task} chosen={1} onChoose={[noop, noop]} />);
  assert.match(html, /<h2[^>]*>Settled!<\/h2>/);
  assert.match(html, /cp-stamp">Chosen</);
  assert.match(html, /cp-col cp-back" aria-label="Sev Puri"/);
  assert.match(html, /Dahi Batata Puri is in your round/);
  assert.doesNotMatch(html, /Best match/);
  const buttons = buttonNames(html);
  assert.equal(buttons.length, 2);
  assert.match(buttons[0], /aria-label="Add Sev Puri, ₹125" aria-pressed="false"/);
  assert.match(buttons[1], /aria-label="Dahi Batata Puri added" aria-pressed="true"/);
  assert.match(html, />Swap to Sev</);
  assert.match(html, />Added</);
});

test("DishExplainer: real ingredient chip, derived taste bars, portion and protein; no invented steps or buttons", () => {
  const html = renderToStaticMarkup(<DishExplainerFace dish={dahi} />);
  assert.match(html, /New to this\?/);
  assert.match(html, /class="de-photo"><div class="photo"><img[^>]*alt="Reference photo of Dahi Batata Puri"/);
  assert.match(html, /de-diet diet-veg" role="img" aria-label="Veg"/);
  assert.match(html, /<h2[^>]*>Dahi Batata Puri<\/h2>/);
  assert.match(html, /₹155/);
  assert.match(html, /aria-label="What is in it"/);
  assert.match(html, /de-chip[^>]*>.*Potato/);
  assert.match(html, /Hollow puris filled with potato/);
  assert.match(html, /aria-label="How it tastes"/);
  assert.match(html, /Tangy/);
  assert.match(html, /Sweet/);
  assert.match(html, /Spice/);
  assert.match(html, />Mild</);
  assert.match(html, /Estimated taste/);
  assert.match(html, /de-grow" style="width:40%/);
  assert.match(html, /6 pieces a plate/);
  assert.match(html, /About 9 g protein per order\. Serves 1 to 2\./);
  assert.match(html, /Allergens: please ask your server/);
  assert.doesNotMatch(html, /How to eat it|Eat it quickly|one bite|Sweet curd|Tamarind chutney|Mint chutney|<button/);
  const spicy = DISH_BY_ID["paneer-chilli"];
  const hot = renderToStaticMarkup(<DishExplainerFace dish={spicy} inRound />);
  assert.match(hot, /<h2[^>]*>Paneer Chilli Dry<\/h2>/);
  assert.match(hot, />Hot</);
  assert.match(hot, /de-grow" style="width:80%/);
  assert.match(hot, /8 pieces a plate/);
  assert.match(hot, /About 38 g protein per order/);
  assert.match(hot, /role="status" class="de-added ms-pop">In your round</);
  const noPhoto = renderToStaticMarkup(<DishExplainerFace dish={DISH_BY_ID["mutton-rassa"]} />);
  assert.match(noPhoto, /class="de-photo"><svg class="de-plate"/);
  assert.match(noPhoto, /de-diet diet-non-veg" role="img" aria-label="Non-veg"/);
  assert.doesNotMatch(noPhoto, /<img/);
  assert.deepEqual(tasteBars(dahi).map((t) => t.label), ["Tangy", "Sweet", "Smoky", "Rich", "Fresh"]);
  assert.deepEqual(tasteBars({ ...dahi, desc: "tangy", spice: "hot", textures: [] }), tasteBars(dahi));
});

test("DishCompare and DishExplainer: canvas keyframes are copied and stop under reduced motion", () => {
  const css = readFileSync("src/app/v4/_shell/compare-explainer.css", "utf8");
  for (const name of ["cp-nudge", "cp-stamp", "de-photo", "de-chip", "de-grow", "de-step", "de-chomp", "ms-pop"]) {
    assert.match(css, new RegExp(`@keyframes ${name}\\b`));
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.cp-stamp, \.cp-nudge, \.de-photo, \.de-grow, \.de-chip, \.de-chomp, \.de-step, \.de-explain \.ms-pop \{ animation: none !important; \}/);
  assert.match(css, /\.de-photo \{[^}]*height: 140px;[^}]*animation: de-photo \.45s ease-out both;/);
  const shell = readFileSync("src/app/v4/_shell/Shell.tsx", "utf8");
  assert.match(shell, /import "\.\/compare-explainer\.css";/);
});

test("protein line hides under 2 g on cards, compare and explainer; compact alternative shows its why line", async () => {
  const { DishCompareFace, DishExplainerFace } = await import("../src/lib/meal/openui/CompareExplainer");
  const aam = DISH_BY_ID["aam-panna"];
  assert.equal(aam.macros.protein, 0);
  for (const variant of ["full", "compact"] as const) {
    const html = renderToStaticMarkup(<DishCardFace dish={aam} variant={variant} onAdd={noop} />);
    assert.doesNotMatch(html, /g protein/, variant);
  }
  const sweet = DISH_BY_ID["sweet-lassi"];
  assert.match(renderToStaticMarkup(<DishCardFace dish={sweet} variant="full" onAdd={noop} />), /About 10 g protein/);
  const why = "Closest to a mango lassi: sweet-sour and fruity.";
  const compact = renderToStaticMarkup(<DishCardFace dish={aam} variant="compact" why={why} onAdd={noop} />);
  assert.match(compact, /Why I would pick it/);
  assert.match(compact, /Closest to a mango lassi: sweet-sour and fruity\./);
  assert.match(compact, /aria-label="Add Aam Panna, ₹135"/);
  assert.doesNotMatch(compact, /g protein|Jain|Vegan/i);
  const withRule = renderToStaticMarkup(<DishCardFace dish={aam} variant="compact" why={why + " Vegan too."} onAdd={noop} />);
  assert.match(withRule, /Vegan too/);
  assert.doesNotMatch(withRule, /Jain/);
  const compare = renderToStaticMarkup(<DishCompareFace dishes={[aam, DISH_BY_ID["nimbu-soda"]]} chosen={-1} onChoose={[noop, noop]} />);
  assert.doesNotMatch(compare, /Protein|g protein/);
  const mixed = renderToStaticMarkup(<DishCompareFace dishes={[aam, sweet]} chosen={-1} onChoose={[noop, noop]} />);
  assert.match(mixed, /About 10 g/);
  assert.doesNotMatch(mixed, /About 0 g/);
  const explainer = renderToStaticMarkup(<DishExplainerFace dish={aam} />);
  assert.doesNotMatch(explainer, /g protein/);
  assert.match(explainer, /Serves 1\./);
});

import { DietEditorFace, DietMixFace, StatusNoticeFace, dietLineFor, dietMarksFor } from "../src/lib/meal/openui/StatusDietMix";
import type { Hold } from "../src/lib/meal/types";

test("StatusNotice: canvas allergy and conflict looks, same copy meaning, no buttons, released renders nothing", () => {
  const allergy: Hold = { id: "h1", scope: "table", reason: "allergy", constraintId: "c1" };
  const html = renderToStaticMarkup(
    <StatusNoticeFace hold={allergy} who="the table" allergen="peanut" heldDishes={["Sev Puri"]} />,
  );
  assert.match(html, /class="sn-notice sn-in sn-allergy" role="status"/);
  assert.match(html, /sn-icon sn-pulse/);
  assert.match(html, /<h3[^>]*>Peanut check before we cook<\/h3>/);
  assert.match(html, /Dishes for the table are on hold until your server checks the allergy with you\. Nothing on hold is counted or sent\./);
  assert.match(html, /On hold: Sev Puri/);
  assert.doesNotMatch(html, /<button|Okay, thanks|Swap the dish/);
  const noAllergen = renderToStaticMarkup(<StatusNoticeFace hold={allergy} who="the Jain pair" />);
  assert.match(noAllergen, /Allergy check before we cook/);
  assert.match(noAllergen, /Dishes for the Jain pair are on hold/);
  const conflict: Hold = { id: "h2", scope: { audienceIds: ["a1"] }, reason: "conflict" };
  const cHtml = renderToStaticMarkup(<StatusNoticeFace hold={conflict} who="the vegans" />);
  assert.match(cHtml, /sn-notice sn-in sn-conflict" role="status"/);
  assert.match(cHtml, /sn-icon sn-pop/);
  assert.match(cHtml, /<h3[^>]*>Some dishes are on hold<\/h3>/);
  assert.match(cHtml, /Some dishes for the vegans no longer fit what you told me\. They&#x27;re on hold, not removed\./);
  assert.doesNotMatch(cHtml, /<button/);
  assert.equal(renderToStaticMarkup(<StatusNoticeFace hold={{ ...allergy, releasedAt: 1 }} who="the table" />), "");
});

test("DietMix: canvas heading, diet marks and allergy line; task-less alternatives keep compact cards", () => {
  assert.deepEqual(dietMarksFor(["jain", "veg"]), ["jain"]);
  assert.deepEqual(dietMarksFor(["veg", "nonveg_ok"]), ["veg", "nonveg"]);
  assert.equal(dietLineFor(["jain", "veg"]), "Jain · no onion, garlic or root veg");
  assert.equal(dietLineFor([]), "");
  const fired: string[] = [];
  const html = renderToStaticMarkup(
    <DietMixFace
      heading="Starters for the Jain pair"
      ariaLabel="starters for the Jain pair"
      marks={dietMarksFor(["jain", "veg"])}
      dietLine={dietLineFor(["jain", "veg"])}
      allergyLine="Allergy: peanut"
      cards={<DishCardFace dish={DISH_BY_ID["jain-kothimbir-vadi"]} variant="full" onAdd={() => fired.push("add")} />}
      options={<div className="v4-chips"><button type="button" className="v4-chip" onClick={() => fired.push("x_t")}>More ideas</button></div>}
    />,
  );
  assert.match(html, /class="dm-mix ms-rise" aria-label="starters for the Jain pair"/);
  assert.match(html, /dm-mark dm-mark-jain" role="img" aria-label="Jain"/);
  assert.match(html, /<h3 class="dm-heading">.*Starters for the Jain pair<\/h3>/);
  assert.match(html, /Jain · no onion, garlic or root veg/);
  assert.match(html, /class="dm-allergy">Allergy: peanut/);
  assert.match(html, /Jain Kothimbir Vadi/);
  for (const b of buttonNames(html)) assert.match(b, /aria-label="[^"]+"|class="v4-chip"/); // chip text is its accessible name
  assert.match(html, /<button type="button" class="v4-chip">More ideas<\/button>/);
  const missing = renderToStaticMarkup(
    <DietMixFace
      ariaLabel="Closest on the menu"
      cards={<DishCardFace dish={DISH_BY_ID["aam-panna"]} variant="compact" why="Closest to a mango lassi: sweet-sour and fruity." onAdd={noop} />}
    />,
  );
  assert.match(missing, /aria-label="Closest on the menu"/);
  assert.doesNotMatch(missing, /dm-heading|g protein/);
  assert.match(missing, /aria-label="Add Aam Panna, ₹135"/);
  assert.match(missing, /Closest to a mango lassi: sweet-sour and fruity\./);
});

test("StatusNotice and DietMix: canvas keyframes copied, reduced motion stops them, css imported", () => {
  const css = readFileSync("src/app/v4/_shell/status-dietmix.css", "utf8");
  for (const name of ["sn-in", "sn-pulse", "sn-pop", "dm-leaf", "dm-sub", "ms-rise", "dm-popA", "dm-popB", "dm-cheer", "ms-pop", "ms-draw"]) {
    assert.match(css, new RegExp(`@keyframes ${name}\\b`));
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.sn-in, \.sn-pulse, \.sn-pop, \.dm-leaf, \.dm-sub, \.ms-rise \{ animation: none !important; \}/);
  assert.match(css, /\.dm-popA, \.dm-popB, \.dm-cheer, \.ms-pop, \.ms-draw \{ animation: none !important; \}/);
  const shell = readFileSync("src/app/v4/_shell/Shell.tsx", "utf8");
  assert.match(shell, /import "\.\/status-dietmix\.css";/);
});

test("DietMix editor: canvas rows, Jain subset, too-many status, allergy chips, confirmed summary", () => {
  const ids = Object.fromEntries(
    ["veg_dec", "veg_inc", "jain_dec", "jain_inc", "nonveg_dec", "nonveg_inc", "allergy_peanut", "avoid_mushroom", "avoid_paneer", "skip", "done", "change"].map((k) => [k, `dm_q_${k}`]),
  );
  const allergy = [{ id: "con_allergy_peanut", subject: "meal", type: "allergy", value: "peanut", strength: "restriction", confirmed: true, source: { kind: "guest" } }] as never;
  const editor = renderToStaticMarkup(
    <DietEditorFace counts={{ veg: 3, jain: 1, vegan: 0, nonveg: 1 }} total={4} rows={["jain"]}
      constraints={allergy} actionIds={ids} onAction={noop} />,
  );
  assert.match(editor, /Who eats what\?/);
  assert.match(editor, /Everyone is sorted/);
  assert.match(editor, /of the veg/);
  assert.match(editor, /No onion, garlic or root veg/);
  assert.match(editor, /aria-label="One more Jain"/);
  assert.match(editor, />Skip, just show me ideas<\/button>/);
  assert.match(editor, /Anything to avoid\?/);
  assert.match(editor, />No mushroom<\/button>/);
  assert.match(editor, />No paneer<\/button>/);
  assert.match(editor, /Any allergies\?/);
  assert.match(editor, /aria-pressed="true"[^>]*>.*Peanut/s);
  assert.match(editor, /class="dm-done">Done<\/button>/);
  const over = renderToStaticMarkup(
    <DietEditorFace counts={{ veg: 6, jain: 0, vegan: 0, nonveg: 3 }} total={8} rows={[]}
      constraints={[]} actionIds={ids} onAction={noop} />,
  );
  assert.match(over, /dm-status-over[^>]*>9 set, but the table is 8/);
  assert.match(over, /class="dm-done" disabled="">Done<\/button>/);
  assert.doesNotMatch(over, /of the veg/, "default state is veg and non-veg only");
  const confirmed = renderToStaticMarkup(
    <DietEditorFace counts={{ veg: 3, jain: 1, vegan: 0, nonveg: 1 }} total={4} rows={["jain"]}
      constraints={allergy} confirmed actionIds={ids} onAction={noop} />,
  );
  assert.match(confirmed, /Who eats what/);
  assert.match(confirmed, /3 veg \(1 Jain\) · 1 non-veg/);
  assert.match(confirmed, /class="dm-allergy">Allergy: Peanut/);
  assert.match(confirmed, />Change<\/button>/);
  const locked = renderToStaticMarkup(
    <DietEditorFace counts={{ veg: 3, jain: 1, vegan: 0, nonveg: 1 }} total={4} rows={["jain"]}
      constraints={allergy} lockedAllergies={["peanut"]} actionIds={ids} onAction={noop} />,
  );
  assert.match(locked, /disabled="" aria-label="Peanut allergy, on hold until your server checks"/);
  assert.match(locked, /dm-allergy-locked-note[^>]*>Peanut is on hold until your server checks the allergy/);
  assert.match(locked, /Tapped by mistake\? Ask your server to remove it/);
  assert.doesNotMatch(editor, /Tapped by mistake/);
  assert.doesNotMatch(editor, /dm-allergy-locked/, "unlocked chips show no lock note");
});

const voice = { onMic: noop, onSuggestion: noop };
const waiter = (state: VoiceState, transcript?: string) => renderToStaticMarkup(
  <WaiterVoiceFace {...voice} state={state} message="A reply." transcript={transcript} />,
);

test("WaiterVoice: speaking has a transcript, rocking bell, 14 resting bars and one mic", () => {
  const html = waiter("speaking", "A starter, please.");
  assert.match(html, /You said.*A starter, please\./);
  assert.match(html, /wv-lid.*Tablesay, your waiter.*wv-in.*A reply\./);
  assert.equal(html.match(/class="wv-rest"/g)?.length, 14);
  assert.doesNotMatch(html, /wv-bar/);
  assert.equal(html.match(/<button/g)?.length, 1);
  assert.match(html, /role="status">Tap to talk.*aria-label="Speak"/);
  assert.doesNotMatch(html, /wv-ring|wv-tilt|wv-steam/);
});

test("WaiterVoice: listening can stop, thinking disables the mic and switches to three dots", () => {
  const listen = waiter("listening");
  assert.match(listen, /role="status">Listening….*wv-ring.*aria-label="Stop listening"/);
  assert.doesNotMatch(listen, /disabled|You said|wv-lid/);
  assert.equal(listen.match(/class="wv-bar"/g)?.length, 14);
  const thinking = waiter("thinking");
  assert.match(thinking, /role="status">Thinking….*aria-label="Speak" disabled/);
  for (const cls of ["wv-dot", "wv-steam"]) assert.equal(thinking.split('class="' + cls + '"').length - 1, 3);
  assert.doesNotMatch(thinking, /wv-ring|wv-bar|wv-lid/);
});

test("WaiterVoice: idle and missed have named example buttons, a retry and no invented transcript", () => {
  const idle = waiter("idle");
  const missed = waiter("missed", "…mild?");
  assert.match(idle, /You can say things like.*Tap to talk/);
  assert.doesNotMatch(idle, /You said|wv-tilt/);
  assert.match(missed, /…mild\?.*wv-tilt.*Tablesay, leaning in.*Or tap one of these.*Try again/);
  for (const html of [idle, missed]) {
    assert.equal(html.match(/<button/g)?.length, 4);
    assert.match(html, /aria-label="Speak"/);
    assert.match(html, /“Two of us, mild please”.*“What is good here\?”.*“Something under ₹300”/);
    assert.equal(html.match(/class="wv-rest"/g)?.length, 14);
  }
});

function voiceTurn(input: Turn["input"], extra: Partial<ViewInput>, firstTurn = false) {
  const view = buildView({ meal: freshMeal(), turnId: "t", newLineId: (k) => k, ...extra });
  const { turn } = turnFor(view, "t", input);
  assert.ok(turn.program);
  const html = renderToStaticMarkup(
    <TurnContext.Provider value={{ turn, voice, firstTurn, glow: null }}>
      <Renderer response={turn.program} library={tablesayLibrary} isStreaming={false} />
    </TurnContext.Provider>,
  );
  assert.equal(html.match(/class="wv-panel"/g)?.length, 1);
  assert.equal(html.match(/class="wv-mic/g)?.length, 1);
  return { html, turn };
}

test("WaiterVoice: the renderer shows one host note or one turn line, never two replies", () => {
  assert.match(voiceTurn({ kind: "tap" }, {}, true).html, /data-state="idle".*Tell me who is eating/);
  const input = { kind: "text", text: "Some starters" } as const;
  const response = { changes: [], questions: [], intents: [] };
  const { html } = voiceTurn(input, { response: { ...response, status: "ok", ack: "Sure, here are other vegan starters." } });
  assert.match(html, /Some starters.*Sure, here are other vegan starters\./);
  assert.doesNotMatch(html, /What would you like/);
  for (const status of ["unclear", "no_speech", "error"] as const) {
    assert.match(voiceTurn(input, { response: { ...response, status } }).html, /data-state="missed"/);
  }
});

test("WaiterVoice: a spoken proposal keeps one transcript and the original voice confirmation actions", () => {
  const transcript = "We are four.";
  const { html, turn } = voiceTurn({ kind: "voice", text: transcript }, { heard: { transcript, source: "voice", changes: [{
    id: "p", op: { kind: "party", total: 4, source: { kind: "guest" } }, refs: [], dependsOn: [], evidence: transcript,
  }] } });
  assert.equal(html.split(transcript).length - 1, 1);
  assert.match(html, /What I heard.*Looks right.*Edit.*Not that/);
  assert.deepEqual(Object.keys(turn.actionMap), ["q_heard_yes", "q_heard_edit", "q_heard_no"]);
});

test("WaiterVoice: every canvas keyframe has a binding and is disabled for reduced motion", () => {
  const css = readFileSync("src/app/v4/_shell/shell.css", "utf8");
  for (const name of ["bar", "dot", "lid", "steam", "b1", "b2", "b3", "b4", "ring", "in", "tilt"]) {
    assert.ok(css.includes("@keyframes wv-" + name + " "));
    assert.match(css, new RegExp("\\.wv-" + name + "\\s*\\{[^}]*animation:\\s*wv-" + name + "\\s"));
    assert.match(css, new RegExp("@media\\s*\\(prefers-reduced-motion:\\s*reduce\\)\\s*\\{[^{]*\\.wv-" + name + "\\b[^{]*\\{[^}]*animation:\\s*none"));
  }
});

test("WaiterVoice: one continuous glow, compact at rest and static for reduced motion", () => {
  const css = readFileSync("src/app/v4/_shell/shell.css", "utf8");
  for (const state of ["idle", "speaking", "listening", "thinking", "missed"] as const) {
    const view = waiter(state);
    assert.ok(view.includes('data-voice="' + state + '"'));
    assert.equal(view.match(/class="wv-embers"/g)?.length, 1);
    assert.equal(view.match(/class="wv-b wv-b/g)?.length, 4);
  }
  assert.match(css, /\.wv-edge\s*\{[^}]*height: 48px;[^}]*transition:[^}]*--wv-energy/);
  assert.match(css, /\.wv-edge:has\(\[data-voice="listening"\], \[data-voice="thinking"\]\) \{\s*height: 96px; --wv-energy: 1/);
  assert.equal(css.match(/, wv-sweep /g)?.length, 4);
  assert.match(css, /@keyframes wv-sweep \{[^}]*var\(--wv-energy\)/);
  const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /transition: none/);
  assert.match(reduced, /height: 48px; --wv-energy: 0/);
  assert.match(css, /\.ot-dock \{[^}]*grid-template-rows: 0fr;[^}]*transition: grid-template-rows/);
  assert.match(css, /\.ot-dock\[data-open="true"\] \{ grid-template-rows: 1fr/);
});
