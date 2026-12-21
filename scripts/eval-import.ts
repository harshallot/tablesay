// Turns the evaluation page's output (one JSON line per reply, pasted into a file) into the recorded fixtures under
// tests/fixtures/v4/replies/. A later line for the same case and mode replaces an earlier one.
// Run: npx tsx scripts/eval-import.ts <lines.txt> [model]
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [file, model = "gemini-3.5-flash-lite"] = process.argv.slice(2);
const lines = readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{"));
const out: Record<string, Record<string, unknown>> = {};
for (const mode of ["typed", "voice"]) {
  const f = `tests/fixtures/v4/replies/${mode}.json`;
  out[mode] = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
}
let n = 0;
for (const l of lines) {
  const x = JSON.parse(l) as { k: string; m: "typed" | "voice"; ms: number | null; r: Record<string, unknown> | null; e?: string };
  out[x.m][x.k] = { reply: x.r, ...(x.r ? {} : { error: x.e ?? "error" }), ms: x.ms, model };
  n++;
}
for (const mode of ["typed", "voice"]) {
  const sorted = Object.fromEntries(Object.entries(out[mode]).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(`tests/fixtures/v4/replies/${mode}.json`, JSON.stringify(sorted, null, 1) + "\n");
}
console.log(`imported ${n} replies`);
