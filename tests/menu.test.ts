import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU, SECTIONS } from "../src/data/menu";
import { PHOTOS } from "../src/data/photos.generated";
import { LEGACY_ID, migrateLines } from "../src/data/legacy";

test("catalogue: 118 source dishes plus 5 test-only Jain versions, unique ids in 21 sections", () => {
  assert.equal(MENU.length, 123);
  assert.equal(new Set(MENU.map((d) => d.id)).size, 123);
  assert.equal(SECTIONS.length, 21);
  assert.ok(MENU.every((d) => SECTIONS.includes(d.category as (typeof SECTIONS)[number])));
});

test("catalogue: diet counts read literally", () => {
  const c = (f: (d: (typeof MENU)[number]) => boolean) => MENU.filter(f).length;
  assert.equal(c((d) => d.veg === "yes"), 90);
  assert.equal(c((d) => d.veg === "no"), 28);
  assert.equal(c((d) => d.veg === "unknown"), 5);
  assert.equal(c((d) => d.jain === "yes"), 33); // 28 listed + 5 test-only Jain versions
  assert.equal(c((d) => d.jain === "on_request"), 24);
});

test("catalogue: no contradictory flags, invented prices or broken pairs", () => {
  for (const d of MENU) {
    assert.ok(Number.isInteger(d.price) && d.price > 0, d.id);
    if (d.jain === "yes" || d.vegan === "yes") assert.equal(d.veg, "yes", d.id);
    if (d.vegan === "yes") assert.ok(!d.allergens.includes("milk") && !d.allergens.includes("egg"), d.id);
    assert.equal(d.alcohol, d.course === "bar", d.id);
    assert.equal(d.alcohol, d.sharing === "drinkers_only", d.id);
    for (const p of d.pairs) assert.ok(DISH_BY_ID[p], `${d.id} pairs with unknown ${p}`);
    assert.ok(d.servesMin >= 1 && d.servesMax >= d.servesMin, d.id);
  }
});

test("photos: Wikimedia only, with full credits, kept out of the menu data", () => {
  for (const [id, p] of Object.entries(PHOTOS)) {
    assert.ok(DISH_BY_ID[id], id);
    assert.match(p.url, /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//, id);
    assert.ok(p.author && p.license && p.licenseUrl && p.source, id);
  }
  assert.ok(!JSON.stringify(MENU).includes("wikimedia"));
});

test("legacy: saved Kesar Lantern ids move to the same dish, others are flagged", () => {
  const { lines, review } = migrateLines([{ dishId: "b3", qty: 2 }, { dishId: "x2", qty: 1 }, { dishId: "paneer-tikka", qty: 1 }], (id) => Boolean(DISH_BY_ID[id]));
  assert.deepEqual(lines, [{ dishId: "garlic-naan", qty: 2 }, { dishId: "paneer-tikka", qty: 1 }]);
  assert.deepEqual(review, ["Kesar Phirni"]);
  for (const id of Object.values(LEGACY_ID)) assert.ok(DISH_BY_ID[id], id);
});
