// The phase 4 results table. Reads the session records decoded from the evaluation page (one JSON line each),
// replays the a+b run's stage A replies through the composer to get the a+composer arm (same understanding, same
// event ids, no model composing), checks every session's end state against its hand-labelled facts and prints
// the table for docs/v4/LOG.md. Run:
//   node --import tsx --import ./tests/setup.ts scripts/eval-arms-report.ts out.json records.jsonl [more.jsonl ...]
import { readFileSync, writeFileSync } from "node:fs";
import { __setPost } from "../src/lib/meal/dispatch";
import { __resetMealStore, hydrateMeal } from "../src/lib/meal/store";
import { runSession, type SessionRecord } from "../src/lib/meal/turn/eval/arms";
import { expandReply } from "../src/lib/meal/turn/eval/record";
import { percentile } from "../src/lib/meal/turn/eval/run";
import { checkFacts, SESSION_BY_KEY } from "../src/lib/meal/turn/eval/sessions";
import { serveTurn } from "../src/lib/meal/turn/serve";

const [outFile, ...inputs] = process.argv.slice(2);
const latest = new Map<string, SessionRecord>();
for (const f of inputs)
  for (const line of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(line) as SessionRecord;
    latest.set(`${r.arm}|${r.m}|${r.k}`, r);
  }
const records = [...latest.values()];

/** The composer arm, replayed on the a+b run's recorded understanding. */
async function composerArm(ab: SessionRecord): Promise<SessionRecord> {
  __resetMealStore();
  hydrateMeal("eval");
  const says = ab.steps.filter((s) => s.kind === "say");
  let n = 0;
  __setPost(async ({ json }) => {
    const step = says[n++];
    if (!step?.reply) return { error: "not_recorded" };
    const text = "text" in (json as { input: object }).input ? (json as { input: { text: string } }).input.text : null;
    const raw = JSON.stringify(expandReply(step.reply, text));
    const served = await serveTurn(json, text ? null : new Uint8Array(64), { model: "recorded", callA: async () => ({ ok: true, raw, ms: step.a ?? 0 }) });
    return "error" in served ? { error: served.error } : served.body;
  });
  const rec = await runSession(SESSION_BY_KEY[ab.k], "a+composer", ab.m, () => new Blob([new Uint8Array(64)]), 0, (i) => ab.steps.find((s) => s.i === i)?.eid);
  // Same understanding, so the same wait for it; the composer itself takes no time worth counting.
  for (const s of rec.steps) {
    const live = ab.steps.find((x) => x.i === s.i);
    if (s.kind === "say" && live) Object.assign(s, { ack: live.ack, usable: live.ack, a: live.a, tok: { a: live.tok?.a } });
  }
  __setPost(null);
  return rec;
}

type Row = Record<string, string | number>;
const decision = (reply: Record<string, unknown> | null | undefined) => {
  const ops = ((reply?.changes as { op: string }[]) ?? []).map((c) => c.op);
  const intents = (reply?.intents as string[]) ?? [];
  if (intents.includes("explain") || intents.includes("compare")) return "explain or compare";
  if (ops.includes("suggest")) return "new ideas";
  if (ops.includes("more") || ops.includes("neither")) return "something different";
  return "order or group change";
};
const VALIDATOR = /^(rebrief_)?(parse|incomplete|state|component|size|root|task_missing|host_missing|dish|option|action|name|text|ref|empty)$/;

function summarize(arm: string, mode: string, rs: SessionRecord[]) {
  const facts = rs.map((r) => checkFacts(SESSION_BY_KEY[r.k].expect, r.facts));
  const flat = facts.flat();
  const says = rs.flatMap((r) => r.steps.filter((s) => s.kind === "say"));
  const ok = says.filter((s) => s.ok);
  const model = says.filter((s) => s.src === "model" || s.fb);
  const shown = says.filter((s) => s.src === "model");
  const rejects = says.filter((s) => s.fb && VALIDATOR.test(s.fb));
  const timeouts = says.filter((s) => s.fb === "timeout");
  const extra = rs.filter((r, i) => facts[i].some((f) => f.fact.startsWith("only") && !f.ok) && r.facts.lines.length > (SESSION_BY_KEY[r.k].expect.lines?.length ?? 0)).length;
  const complete = rs.filter((r) => r.steps.every((s) => s.ok));
  const tokens = complete.map((r) => r.steps.reduce((n, s) => n + (s.tok?.a ? s.tok.a[0] + s.tok.a[1] : 0) + (s.tok?.b ? s.tok.b[0] + s.tok.b[1] : 0), 0));
  const ms = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => typeof x === "number");
  const usable = ms(says.map((s) => (s.after !== undefined && s.usable != null ? s.usable : s.usable)));
  const late = says.filter((s) => s.late);
  const byDecision: Record<string, { model: number; tried: number }> = {};
  for (const s of says) {
    if (!(s.src === "model" || s.fb)) continue;
    const d = decision(s.reply ?? null);
    byDecision[d] ??= { model: 0, tried: 0 };
    byDecision[d].tried++;
    if (s.src === "model") byDecision[d].model++;
  }
  const row: Row = {
    arm,
    mode,
    sessions: rs.length,
    facts: `${flat.filter((f) => f.ok).length}/${flat.length}`,
    "sessions right": `${facts.filter((f) => f.every((x) => x.ok)).length}/${rs.length}`,
    "turns understood": `${ok.length}/${says.length}`,
    "wrong-audience shown": says.reduce((n, s) => n + s.wrongShown, 0) + rs.reduce((n, r) => n + r.steps.filter((s) => s.kind === "tap").reduce((m, s) => m + s.wrongShown, 0), 0),
    "wrong-audience tried": says.reduce((n, s) => n + s.wrongTried, 0),
    "dietary escapes": rs.reduce((n, r) => n + r.escapes, 0),
    "unrequested additions": extra,
    "model screens": `${shown.length}/${model.length}`,
    "validation rejects": rejects.length,
    "budget misses": timeouts.length,
    "ack p50/p95": `${percentile(ms(says.map((s) => s.ack)), 50)}/${percentile(ms(says.map((s) => s.ack)), 95)}`,
    "usable p50/p95": `${percentile(usable, 50)}/${percentile(usable, 95)}`,
    "tokens per meal": tokens.length ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length) : 0,
    "late B valid": late.length ? `${late.filter((s) => s.late!.valid).length}/${late.length}, p50 ${percentile(late.map((s) => s.late!.ms), 50)} ms` : "",
  };
  const misses = rs.flatMap((r, i) => facts[i].filter((f) => !f.ok).map((f) => `${r.k}: ${f.fact}`));
  const reasons = Object.entries(says.reduce<Record<string, number>>((a, s) => (s.fb ? ((a[s.fb] = (a[s.fb] ?? 0) + 1), a) : a), {})).map(([k, v]) => `${k} ${v}`).join(", ");
  return { row, misses, reasons, byDecision };
}

(async () => {
  const out: ReturnType<typeof summarize>[] = [];
  for (const mode of ["typed", "voice"] as const) {
    const ab = records.filter((r) => r.arm === "a+b" && r.m === mode);
    const single = records.filter((r) => r.arm === "single" && r.m === mode);
    const comp: SessionRecord[] = [];
    for (const r of ab) comp.push(await composerArm(r));
    if (ab.length) out.push(summarize("a+b", mode, ab));
    if (comp.length) out.push(summarize("a+composer", mode, comp));
    if (single.length) out.push(summarize("single", mode, single));
    writeFileSync(`${outFile}.${mode}.composer.jsonl`, comp.map((r) => JSON.stringify(r)).join("\n"));
  }
  const cols = Object.keys(out[0]?.row ?? {});
  console.log(`| ${cols.join(" | ")} |\n|${cols.map(() => "---").join("|")}|`);
  for (const o of out) console.log(`| ${cols.map((c) => o.row[c]).join(" | ")} |`);
  for (const o of out) console.log(`\n${o.row.arm} ${o.row.mode}: fallbacks ${o.reasons || "none"}; by decision ${JSON.stringify(o.byDecision)}\n  misses: ${o.misses.join("; ") || "none"}`);
  writeFileSync(outFile, JSON.stringify(out, null, 1));
})();
