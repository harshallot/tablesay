import { test } from "node:test";
import assert from "node:assert/strict";
import { DISH_BY_ID, MENU, SECTIONS } from "../src/data/menu";
import { PHOTOS } from "../src/data/photos.generated";
import { LEGACY_ID, migrateLines } from "../src/data/legacy";

test("catalogue: 118 source dishes, 5 test-only and 10 new listed Jain versions, unique ids in 21 sections", () => {
  assert.equal(MENU.length, 133);
  assert.equal(new Set(MENU.map((d) => d.id)).size, 133);
  assert.equal(SECTIONS.length, 21);
  assert.ok(MENU.every((d) => SECTIONS.includes(d.category as (typeof SECTIONS)[number])));
});

test("catalogue: diet counts read literally", () => {
  const c = (f: (d: (typeof MENU)[number]) => boolean) => MENU.filter(f).length;
  assert.equal(c((d) => d.veg === "yes"), 100);
  assert.equal(c((d) => d.veg === "no"), 28);
  assert.equal(c((d) => d.veg === "unknown"), 5);
  assert.equal(c((d) => d.jain === "yes"), 45); // 29 Jain-safe as served + 16 listed "Jain …" dishes
  assert.equal(c((d) => d.id.startsWith("jain-")), 16); // the listed Jain menu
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

test("macros: every order has estimated energy that agrees with its protein, carbs and fat", () => {
  for (const d of MENU) {
    const m = d.macros;
    assert.ok(m && m.status === "estimated", d.id);
    for (const v of [m.kcal, m.protein, m.carbs, m.fat]) assert.ok(Number.isFinite(v) && v >= 0, d.id);
    const fromMacros = 4 * m.protein + 4 * m.carbs + 9 * m.fat;
    if (d.alcohol) assert.ok(m.kcal >= fromMacros, d.id);
    else assert.ok(Math.abs(m.kcal - fromMacros) <= Math.max(15, 0.08 * m.kcal), `${d.id}: ${m.kcal} vs ${fromMacros}`);
  }
  // A listed Jain version is the same plate without onion, garlic and roots: its protein stays close to the regular dish.
  for (const d of MENU.filter((x) => x.familyId && x.id !== x.familyId)) {
    const base = DISH_BY_ID[d.familyId!];
    assert.ok(Math.abs(d.macros.protein - base.macros.protein) <= 3, d.id);
  }
});

test("photos: Wikimedia only, credits kept as data, kept out of the menu data", () => {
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

test("photos: one photoFor helper gives the url only, and no screen renders a credit line", async () => {
  const { photoFor } = await import("../src/lib/photo");
  const id = Object.keys(PHOTOS)[0];
  assert.deepEqual(Object.keys(photoFor(id)!), ["url"]);
  assert.equal(photoFor("not-a-dish"), null);
  const { readFileSync, readdirSync } = await import("node:fs");
  for (const f of readdirSync("src/components").filter((x) => x.endsWith(".tsx"))) {
    const src = readFileSync(`src/components/${f}`, "utf8");
    assert.doesNotMatch(src, /className="credit"|\.author\b|licenseUrl|credited/, f);
  }
});
