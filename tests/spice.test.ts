import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MENU } from "@/data/menu";
import { MENU_HEAT, spiceOk } from "@/lib/spice";

const d = (spice: string) => ({ spice }) as never;

test("P0.4 spice: no preference keeps every dish", () => {
  for (const dish of MENU) assert.equal(spiceOk(dish, null), true);
});

test("P0.4 spice: a level keeps that heat and below", () => {
  assert.equal(spiceOk(d("none"), "mild"), true);
  assert.equal(spiceOk(d("mild"), "mild"), true);
  assert.equal(spiceOk(d("medium"), "mild"), false);
  assert.equal(spiceOk(d("hot"), "medium"), false);
  assert.equal(spiceOk(d("hot"), "hot"), true);
});

test("P0.4 spice: no heat is a genuine selection, not 'no filter'", () => {
  assert.equal(spiceOk(d("none"), "none"), true);
  assert.equal(spiceOk(d("mild"), "none"), false);
  const kept = MENU.filter((x) => spiceOk(x, "none"));
  assert.ok(kept.length > 0 && kept.length < MENU.length);
});

test("P0.4 spice: drinks without a heat rating are never hidden", () => {
  assert.equal(spiceOk(d("n/a"), "none"), true);
});

test("P0.4 spice: the menu passes exactly four levels and the slider files are the supplied ones", () => {
  assert.deepEqual([...MENU_HEAT], ["none", "mild", "medium", "hot"]);
  for (const [mine, theirs] of [
    ["src/components/MenuSagarSpice/SpiceSlider.tsx", "/mnt/user-data/uploads/9951d89a-MenuSagarSpiceSpiceSlider.tsx"],
    ["src/components/MenuSagarSpice/spiceArt.ts", "/mnt/user-data/uploads/b90220ef-MenuSagarSpicespiceArt.ts"],
    ["src/components/MenuSagarSpice/SpiceSlider.module.css", "/mnt/user-data/uploads/e9a4289c-MenuSagarSpiceSpiceSlider.module.css"],
  ]) {
    let original: string;
    try { original = readFileSync(theirs, "utf8"); } catch { continue; }
    assert.equal(readFileSync(mine, "utf8"), original, `${mine} changed`);
  }
});
