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

test("P0.4 spice: the menu passes exactly four levels and the slider files are in place", () => {
  assert.deepEqual([...MENU_HEAT], ["none", "mild", "medium", "hot"]);
  for (const f of ["src/components/TablesaySpice/SpiceSlider.tsx", "src/components/TablesaySpice/spiceArt.ts", "src/components/TablesaySpice/SpiceSlider.module.css"]) {
    assert.ok(readFileSync(f, "utf8").length > 0, `${f} missing`);
  }
});
