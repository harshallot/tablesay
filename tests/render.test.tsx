// Server-renders each decision through the real OpenUI Renderer and library, to check what a diner would read.
import "./setup";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Renderer } from "@openuidev/react-lang";
import { decide, readAsk } from "../src/lib/ask/decide";
import { localAsk } from "../src/lib/ask/compose";
import { AskContext, askLibrary, type AskActions } from "../src/lib/ask/library";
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
