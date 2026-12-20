// The phase 2 evidence table: fact accuracy and latency per group, typed and recorded voice separately, from the
// recorded replies. Run: npx tsx scripts/eval-report.ts
import { existsSync, readFileSync } from "node:fs";
import { evaluate, percentile, type Recordings } from "../src/lib/meal/turn/eval/run";

const load = (m: string) => (existsSync(`tests/fixtures/v4/replies/${m}.json`) ? JSON.parse(readFileSync(`tests/fixtures/v4/replies/${m}.json`, "utf8")) : {});
const rec: Recordings = { typed: load("typed"), voice: load("voice") };
async function main() {
const out = await evaluate(rec);
for (const mode of ["typed", "voice"] as const) {
  const rows = out.filter((o) => o.mode === mode);
  const groups = [...new Set(rows.map((o) => o.group))];
  console.log(`\n${mode}: ${rows.filter((o) => o.pass).length} of ${rows.length} hold`);
  for (const g of groups) {
    const r = rows.filter((o) => o.group === g);
    const ms = r.map((o) => o.ms).filter((x): x is number => x !== null);
    console.log(`  ${g.padEnd(12)} ${String(r.filter((o) => o.pass).length).padStart(3)} / ${String(r.length).padEnd(3)}  p50 ${percentile(ms, 50)} ms  p95 ${percentile(ms, 95)} ms`);
  }
  const ms = rows.map((o) => o.ms).filter((x): x is number => x !== null);
  console.log(`  all          p50 ${percentile(ms, 50)} ms  p95 ${percentile(ms, 95)} ms`);
  for (const f of rows.filter((o) => !o.pass)) console.log(`  FAIL ${f.key}: ${f.why}`);
}
}
main();
