// The one-time move from the old storage prefix to "tablesay": copies, keeps the old keys, runs once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEGACY_PREFIX, migrateLegacyStorage } from "../src/lib/storageMigration";

const OLD_TABLE = `${LEGACY_PREFIX}:table:7`; // as Preview 2 saved it
const OLD_USUAL = `${LEGACY_PREFIX}:usual`;

test("storage migration: old table and usual are copied to tablesay and the old keys stay", () => {
  localStorage.clear();
  localStorage.setItem(OLD_TABLE, '{"table":"7","lines":[1]}');
  localStorage.setItem(OLD_USUAL, '{"lines":[2]}');
  localStorage.setItem(`${LEGACY_PREFIX}:lang`, "es");
  migrateLegacyStorage();
  assert.equal(localStorage.getItem("tablesay:table:7"), '{"table":"7","lines":[1]}');
  assert.equal(localStorage.getItem("tablesay:usual"), '{"lines":[2]}');
  assert.equal(localStorage.getItem(OLD_TABLE), '{"table":"7","lines":[1]}');
  assert.equal(localStorage.getItem(OLD_USUAL), '{"lines":[2]}');
  assert.equal(localStorage.getItem("tablesay:lang"), null, "only tables and the usual move");
});

test("storage migration: a second load changes nothing, even after the new draft is cleared", () => {
  localStorage.clear();
  localStorage.setItem(OLD_TABLE, '{"old":true}');
  migrateLegacyStorage();
  const snapshot = () => JSON.stringify(Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => [localStorage.key(i), localStorage.getItem(localStorage.key(i)!)]).sort()));
  const after1 = snapshot();
  migrateLegacyStorage();
  assert.equal(snapshot(), after1);
  localStorage.removeItem("tablesay:table:7");
  migrateLegacyStorage();
  assert.equal(localStorage.getItem("tablesay:table:7"), null, "an old draft never comes back");
});

test("storage migration: an existing tablesay draft is never overwritten", () => {
  localStorage.clear();
  localStorage.setItem(OLD_TABLE, '{"old":true}');
  localStorage.setItem("tablesay:table:7", '{"new":true}');
  migrateLegacyStorage();
  assert.equal(localStorage.getItem("tablesay:table:7"), '{"new":true}');
});
