import "./setup";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import profiles from "../data/taste-profiles.json";
import { MENU, DISH_BY_ID } from "../src/data/menu";
import { TasteEstimate, TasteFile } from "../src/data/taste-schema";
import { DishCompareFace, DishExplainerFace, tasteBars } from "../src/lib/meal/openui/CompareExplainer";

test("every dish has one stored estimate, with bounded scores and only approved sensory words", () => {
  const file = TasteFile.parse(profiles);
  assert.equal(Object.keys(file).length, MENU.length);
  const { status, ...p } = file["paneer-tikka"];
  assert.equal(status, "estimated");
  for (const invalid of [{ sweet: 4 }, { rich: -1 }, { smoky: 0.5 }, { spice: "hot" },
    { allergens: [] }, { ingredients: [] }, { protein: 25 }, { words: ["milk"] },
    { words: ["sweet", "fresh", "rich", "smoky"] }, { words: ["sweet", "sweet"] }]) {
    assert.equal(TasteEstimate.safeParse({ ...p, ...invalid }).success, false);
  }
  assert.ok(!TasteFile.safeParse({ ...file, extra: file["paneer-tikka"] }).success);
  assert.ok(!TasteFile.safeParse({ ...file, "paneer-tikka": undefined }).success);
});

test("explainer and comparison share the stored scores and leave spice to the catalogue", () => {
  const a = DISH_BY_ID["paneer-tikka"], b = DISH_BY_ID["hara-bhara-kabab"];
  const p = profiles["paneer-tikka"];
  const levels = [p.tangy, p.sweet, p.smoky, p.rich, p.fresh];
  assert.deepEqual(tasteBars(a).map((t) => t.level), levels);
  const pair = renderToStaticMarkup(<DishCompareFace dishes={[a, b]} chosen={-1} onChoose={[() => {}, () => {}]} />);
  const single = renderToStaticMarkup(<DishExplainerFace dish={a} />);
  for (const html of [pair, single]) {
    assert.match(html, /Estimated taste/);
    assert.ok(html.includes(p.words.join(", ")));
    assert.match(html, /Medium/);
    for (const bar of tasteBars(a)) assert.ok(html.includes("width:" + bar.pct + "%"));
  }
  assert.match(pair, /Mild/);
  assert.match(renderToStaticMarkup(<DishExplainerFace dish={{ ...a, spice: "hot" }} />), />Hot</);
});
