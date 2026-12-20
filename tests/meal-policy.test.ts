// Shared policy: eligibility across audiences, phrases, prices, counts and allergy holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import {
  allergenHit, allergyHold, ancestorsOf, cataloguePaise, checkPrice, checkQty, eligible, fedBy, holdCovers, isOtherGroup, jainOk, matchScore, resolvePhrase, resolvePrep, rulesFor, veganFor,
} from "../src/lib/meal/policy";
import type { Audience, Constraint } from "../src/lib/meal/types";

const src = { kind: "guest" as const };
const A = (id: string, relation: Audience["relation"], rules: Audience["rules"] = [], count: number | null = null): Audience => ({ id, count, relation, rules, source: src });
const table = A("T", { kind: "root" });
const jainPair = A("J", { kind: "partition", of: "T" }, ["jain"], 2);
const veganOfJain = A("JV", { kind: "subset", of: ["J"] }, ["vegan"], 1);
const audiences = [table, jainPair, veganOfJain, A("N", { kind: "partition", of: "T" }, ["nonveg_ok"], 4)];
const none: Constraint[] = [];

test("D1: only a rule-free group directly under the table with the right count can be the others", () => {
  const pair = A("O", { kind: "subset", of: ["T"] }, [], 2);
  assert.ok(isOtherGroup(pair, "T", 2));
  assert.ok(isOtherGroup({ ...pair, relation: { kind: "partition", of: "T" } }, "T", 2));
  assert.ok(!isOtherGroup(pair, "T", 3));
  assert.ok(!isOtherGroup(jainPair, "T", 2));
  assert.ok(!isOtherGroup({ ...pair, relation: { kind: "subset", of: ["J"] } }, "T", 2));
  assert.ok(!isOtherGroup({ ...pair, relation: { kind: "intersection", of: ["T", "J"] } }, "T", 2));
});

test("ancestorsOf, fedBy and rulesFor: a subset inherits its group's rules, and a group's plates feed its subsets", () => {
  assert.deepEqual(ancestorsOf(audiences, "JV"), ["JV", "J", "T"]);
  assert.deepEqual(fedBy(audiences, ["J"]).sort(), ["J", "JV"]);
  assert.deepEqual(fedBy(audiences, ["T"]).sort(), ["J", "JV", "N", "T"]);
  assert.deepEqual([...rulesFor(audiences, none, "JV")].sort(), ["jain", "vegan"]);
  const c: Constraint = { id: "c1", subject: { audienceId: "N" }, type: "diet", value: "veg", strength: "restriction", confirmed: true, source: src };
  assert.ok(rulesFor(audiences, [c], "N").has("veg"));
  assert.ok(!rulesFor(audiences, [{ ...c, strength: "preference" }], "N").has("veg"), "a preference never becomes a rule");
});

test("eligible: a shared dish must suit every audience it is for, including groups inside it", () => {
  const facts = { audiences, constraints: none };
  assert.equal(eligible(DISH_BY_ID["jain-paneer-tikka"], ["N"], facts).ok, true);
  // The Jain pair now includes a vegan: Jain Paneer Tikka (milk) no longer suits the pair.
  assert.deepEqual(eligible(DISH_BY_ID["jain-paneer-tikka"], ["J"], facts), { ok: false, problem: "diet", audienceId: "JV" });
  assert.equal(eligible(DISH_BY_ID["chapati"], ["J"], facts).ok, true, "Jain-safe and vegan as served");
  assert.equal(eligible(DISH_BY_ID["paneer-tikka"], ["T"], facts).ok, false, "a table dish feeds the Jain pair too");
  assert.equal(eligible(undefined, ["T"], facts).ok, false);
});

test("eligible: unknown suitability fails a hard rule; alcohol is never suggested and never for kids", () => {
  const veg = { audiences: [A("T", { kind: "root" }, ["veg"])], constraints: none };
  assert.equal(eligible(DISH_BY_ID.lager, ["T"], veg, { purpose: "stage" }).ok, false, "veg unknown fails veg");
  const anyone = { audiences: [table], constraints: none };
  assert.deepEqual(eligible(DISH_BY_ID.lager, ["T"], anyone), { ok: false, problem: "alcohol" });
  assert.equal(eligible(DISH_BY_ID.lager, ["T"], anyone, { purpose: "stage" }).ok, true);
  const kids = { audiences: [table, A("K", { kind: "subset", of: ["T"] }, ["kids"], 1)], constraints: none };
  assert.equal(eligible(DISH_BY_ID.lager, ["T"], kids, { purpose: "stage" }).ok, false);
});

test("eligible: allergy, heat and exclusion restrictions block; preferences don't", () => {
  const base = { id: "c", subject: "meal" as const, confirmed: true, source: src };
  const facts = (c: Constraint) => ({ audiences: [table], constraints: [c] });
  assert.equal(eligible(DISH_BY_ID["sabudana-vada"], ["T"], facts({ ...base, type: "allergy", value: "peanut", strength: "restriction" })).ok, false);
  assert.equal(eligible(DISH_BY_ID["chicken-lollipop"], ["T"], facts({ ...base, type: "heat", value: "mild", strength: "restriction" })).ok, false);
  assert.equal(eligible(DISH_BY_ID["chicken-lollipop"], ["T"], facts({ ...base, type: "heat", value: "mild", strength: "preference" })).ok, true);
  assert.equal(eligible(DISH_BY_ID["paneer-tikka"], ["T"], facts({ ...base, type: "exclude", value: { dishId: "paneer-tikka" }, strength: "restriction" })).ok, false);
});

test("veganFor, jainOk and resolvePrep: vegan only as served or by the guest's chosen preparation", () => {
  assert.equal(veganFor(DISH_BY_ID.chapati, null), true);
  assert.equal(veganFor(DISH_BY_ID["paneer-tikka"], "vegan"), false);
  const onReq = MENU.find((d) => d.vegan === "on_request" && d.veg === "yes")!;
  assert.equal(veganFor(onReq, null), false);
  assert.equal(veganFor(onReq, "vegan"), true);
  assert.equal(jainOk(DISH_BY_ID["paneer-tikka"]), false);
  assert.equal(resolvePrep(onReq, "vegan"), "vegan");
});

test("allergenHit: wheat also covers gluten and barley", () => {
  assert.equal(allergenHit(DISH_BY_ID["sabudana-vada"], "peanut"), true);
  assert.equal(allergenHit(DISH_BY_ID.lager, "wheat"), true);
  assert.equal(allergenHit(DISH_BY_ID["masala-papad"], "milk"), false);
});

test("resolvePhrase: one dish, options, or missing with the closest dish we have", () => {
  assert.deepEqual(resolvePhrase("chicken lollipop", "plates", 2), { kind: "one", dishId: "chicken-lollipop", qty: 2 });
  const opts = resolvePhrase("tikka");
  assert.equal(opts.kind, "options");
  const missing = resolvePhrase("truffle burrata", null, 1);
  assert.equal(missing.kind, "missing");
  assert.equal(resolvePhrase("paneer tikka").kind, "one");
});

test("checkPrice and cataloguePaise: the catalogue sets the price; a budget restriction holds", () => {
  assert.equal(cataloguePaise("paneer-tikka"), 42000);
  assert.equal(cataloguePaise("nope"), null);
  assert.deepEqual(checkPrice({ dishId: "paneer-tikka", pricePaise: 100 }, { constraints: none, currentPaise: 0 }, 100), { ok: false, problem: "price" });
  const budget: Constraint = { id: "b", subject: "meal", type: "budget", value: 50000, strength: "restriction", confirmed: true, source: src };
  assert.deepEqual(checkPrice({ dishId: "paneer-tikka", pricePaise: 42000 }, { constraints: [budget], currentPaise: 10000 }, 42000), { ok: false, problem: "budget" });
  assert.equal(checkPrice({ dishId: "paneer-tikka", pricePaise: 42000 }, { constraints: [{ ...budget, strength: "preference" }], currentPaise: 10000 }, 42000).ok, true);
});

test("checkQty: '40 naan' for four asks 'Did you mean 4?'; sensible counts pass; nonsense is refused", () => {
  assert.deepEqual(checkQty(DISH_BY_ID["plain-naan"], 40, 4), { ok: false, problem: "confirm_qty", ask: "Did you mean 4?", suggest: 4 });
  assert.deepEqual(checkQty(DISH_BY_ID["plain-naan"], 8, 4), { ok: true });
  assert.deepEqual(checkQty(DISH_BY_ID["chicken-lollipop"], 2, 6), { ok: true });
  assert.equal(checkQty(DISH_BY_ID["chicken-lollipop"], 0, 6).ok, false);
  assert.equal(checkQty(DISH_BY_ID["chicken-lollipop"], 1.5, 6).ok, false);
});

test("allergyHold and holdCovers: the allergy's audience, or the whole table when unclear", () => {
  const mine: Constraint = { id: "a1", subject: { audienceId: "J" }, type: "allergy", value: "peanut", strength: "restriction", confirmed: true, source: src };
  const unclear: Constraint = { ...mine, id: "a2", subject: "meal" };
  const holds = allergyHold([mine, unclear]);
  assert.deepEqual(holds.map((h) => h.scope), [{ audienceIds: ["J"] }, "table"]);
  assert.equal(holdCovers(holds[0], audiences, { audienceIds: ["N"] }), false);
  assert.equal(holdCovers(holds[0], audiences, { audienceIds: ["T"] }), true, "a table dish feeds the Jain pair");
  assert.equal(holdCovers(holds[0], audiences, { audienceIds: ["JV"] }), true, "the allergic guest may be in a subset");
  assert.equal(holdCovers(holds[1], audiences, { audienceIds: ["N"] }), true);
  assert.equal(holdCovers({ ...holds[1], releasedAt: 1 }, audiences, { audienceIds: ["N"] }), false);
});

test("resolvePhrase: a transcript's spelling of a menu word still finds the dish, and finds no new one", () => {
  assert.deepEqual(resolvePhrase("paneer chilly dry", "plates", 2), { kind: "one", dishId: "paneer-chilli", qty: 2 });
  assert.equal(resolvePhrase("paneer chili dry", null, 2).kind, "one");
  assert.equal(resolvePhrase("cumin beer mudi", null, 2).kind, "missing");
});

test("matchScore adds the four signals once each and ignores empty preferences", () => {
  const d = { ...DISH_BY_ID["paneer-tikka"], name: "Grilled Paneer", ingredient: "paneer",
    aliases: ["Paneer cubes", "Paneer kebab"], textures: ["lightly smoky", "smoky"], desc: "A smoky finish." };
  assert.equal(matchScore(d, { ingredient: " PANEER ", taste: "SmOkY" }), 8);
  assert.equal(matchScore(d, { ingredient: "paneer" }), 5);
  assert.equal(matchScore(d, { taste: "smoky" }), 3);
  assert.equal(matchScore({ ...d, textures: [] }, { taste: "smoky" }), 1);
  assert.equal(matchScore({ ...d, desc: "" }, { taste: "smoky" }), 2);
  assert.equal(matchScore(d, { ingredient: "", taste: "  " }), 0);
  assert.equal(matchScore(d, {}), 0);
});

test("matchScore handles singulars, plurals, aliases and whole ingredient words", () => {
  const d = { ...DISH_BY_ID["mushroom-tikka"], ingredient: "mushroom", name: "Grilled caps", aliases: ["Grilled mushrooms"] };
  assert.equal(matchScore(d, { ingredient: "MUSHROOMS" }), 5);
  assert.equal(matchScore({ ...d, ingredient: "vegetables" }, { ingredient: "mushroom" }), 2);
  assert.equal(matchScore({ ...d, ingredient: "lentils" }, { ingredient: "lentil" }), 3);
  assert.equal(matchScore({ ...d, ingredient: "potato" }, { ingredient: "potatoes" }), 3);
  assert.equal(matchScore({ ...d, name: "Popcorn" }, { ingredient: "corn" }), 0);
});
