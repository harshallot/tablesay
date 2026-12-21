// Phase 0 fixes from the V4 review: vegan suggestions, "N plates of" counts and the table total.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU } from "../src/data/menu";
import { readRequest, suggestFor } from "../src/lib/request";
import { decide, readAsk } from "../src/lib/ask/decide";
import { readOrderItems } from "../src/lib/orderText";
import { EMPTY_PARTY, parseNote } from "../src/lib/party";

test("vegan: 'Two chaas. Suggest a smoky vegan starter' offers no chicken and no paneer, only vegan dishes", () => {
  const r = readRequest("Two chaas. Suggest a smoky vegan starter", EMPTY_PARTY);
  assert.deepEqual(r.items.map((i) => [i.dishId, i.qty]), [["chaas", 2]]);
  assert.equal(r.advice?.vegan, true);
  const ids = suggestFor(r, EMPTY_PARTY);
  assert.ok(ids.length > 0, "still suggests something");
  for (const id of ids) {
    const d = DISH_BY_ID[id];
    assert.ok(!/chicken|paneer/i.test(d.name), d.name);
    assert.equal(d.vegan, "yes", `${d.name} is vegan as served`);
  }
});

test("vegan: smoky, light and tandoori vegan requests never offer a non-vegan dish, by suggestion or shortlist", () => {
  for (const said of ["Suggest a smoky vegan starter", "Something light for the vegan", "Any tandoori vegan starters?", "Two of us are vegan, what's good?"]) {
    const r = readRequest(said, EMPTY_PARTY);
    for (const id of suggestFor(r, EMPTY_PARTY)) assert.equal(DISH_BY_ID[id].vegan, "yes", `${said}: ${id}`);
    const d = decide(readAsk(said), { party: EMPTY_PARTY, subtotal: 0 });
    for (const id of d.allowed ?? []) assert.equal(DISH_BY_ID[id].vegan, "yes", `${said}: ${id}`);
  }
});

test("quantity: 'two plates of', '2 plates of' and 'two' keep 2 for every starter; pieces are not plates", () => {
  const starters = MENU.filter((d) => d.course === "starter" && d.available);
  assert.ok(starters.length >= 24, `${starters.length} starters`);
  for (const d of starters) {
    const name = d.name.toLowerCase();
    for (const said of [`two plates of ${name}`, `2 plates of ${name}`, `two ${name}`, `2 plate ${name}`]) {
      const line = readOrderItems(said).find((i) => i.dishId === d.id);
      assert.ok(line, `${said}: read`);
      assert.equal(line!.qty, 2, said);
    }
    const pieces = readOrderItems(`two pieces of ${name}`).find((i) => i.dishId === d.id);
    assert.notEqual(pieces?.explicitQty, true, `two pieces of ${name} is not two plates`);
  }
});

test("party: the six-person request reads six; a later 'two of us' is part of the table, not the total", () => {
  const six = "We're six. Two plates of chicken lollipop to start. Two of us are Jain and two of us are vegan. Ideas for the Jain pair and something crispy for the vegans.";
  const p = parseNote(six);
  assert.equal(p.total, 6);
  assert.equal(p.jain, 2);
  assert.equal(p.vegan, 2);
  assert.equal(readRequest(six, EMPTY_PARTY).people, 6);
  assert.deepEqual(readOrderItems(six).filter((i) => i.dishId).map((i) => [i.dishId, i.qty]), [["chicken-lollipop", 2]]);
  assert.equal(parseNote("Six of us. Two of us want something light.").total, 6);
  assert.equal(parseNote("Table for six. Starters for two of us first.").total, 6);
  // A correction still wins: the later count is larger, or said as people.
  assert.equal(parseNote("Six, sorry, seven people.").total, 7);
  assert.equal(parseNote("Four of us. Actually six of us.").total, 6);
  assert.equal(parseNote("Two of us").total, 2);
});
