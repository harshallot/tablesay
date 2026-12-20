// Money in whole paise: conversion at the catalogue boundary, exact sums and splits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addPaise, formatPaise, lineAmount, splitPaise, toPaise } from "../src/lib/meal/money";

test("toPaise: rupees become whole paise once; anything finer than a paisa or negative is refused", () => {
  assert.equal(toPaise(420), 42000);
  assert.equal(toPaise(0.5), 50);
  assert.equal(toPaise(19.99), 1999);
  assert.throws(() => toPaise(1.234));
  assert.throws(() => toPaise(-1));
  assert.throws(() => toPaise(Number.NaN));
});

test("addPaise and lineAmount: integer arithmetic only", () => {
  assert.equal(addPaise(42000, 39000, 9500), 90500);
  assert.equal(addPaise(), 0);
  assert.equal(lineAmount(39000, 3), 117000);
  assert.throws(() => lineAmount(39000, 1.5));
  assert.throws(() => addPaise(0.5));
});

test("splitPaise: ₹890 four ways is 22250 each, and every split adds back up", () => {
  assert.deepEqual(splitPaise(89000, 4), [22250, 22250, 22250, 22250]);
  assert.deepEqual(splitPaise(10000, 3), [3334, 3333, 3333]);
  // Property: for many totals and shares, the parts sum to the total and differ by at most one paisa.
  let seed = 7;
  const rand = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % k);
  for (let i = 0; i < 500; i++) {
    const total = rand(1_000_000);
    const n = 1 + rand(12);
    const parts = splitPaise(total, n);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    assert.ok(Math.max(...parts) - Math.min(...parts) <= 1);
  }
  assert.throws(() => splitPaise(100, 0));
});

test("formatPaise: rupees for display, paise only when there are some", () => {
  assert.equal(formatPaise(123000), "₹1,230");
  assert.equal(formatPaise(22250), "₹222.50");
  assert.equal(formatPaise(5), "₹0.05");
});
