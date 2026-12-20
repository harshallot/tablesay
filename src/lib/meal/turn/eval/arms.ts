// Runs one scripted session through the real dispatcher, as one arm, and records what the experiment needs:
// per turn the times, tokens, how it was composed and any wrong-audience dish a program showed or tried to,
// and at the end the meal's facts and its dietary escapes. Used by the evaluation page and by the tests.
import { DISH_BY_ID } from "../../../../data/menu";
import { __timings, confirmHeard, sendTurn, setComposeMode, tap, welcome, type TurnTiming } from "../../dispatch";
import { chooseId } from "../../openui/brief";
import { programVisible } from "../../openui/modelbrief";
import { eligible } from "../../policy";
import { getMeal, startNewMeal } from "../../store";
import { activeTurn } from "../../turnlog";
import type { Meal, Rule, Turn } from "../../types";
import type { ComposeMode } from "../serve";
import { percentile } from "./run";
import { minifyReply } from "./record";
import type { MealFacts, Session, Tap } from "./sessions";

export interface StepRecord {
  i: number;
  /** The turn's event id, so a replay mints the same ids. */
  eid?: string;
  kind: "say" | "tap";
  ok: boolean;
  why?: string;
  ack?: number | null;
  usable?: number | null;
  a?: number | null;
  b?: number | null;
  after?: number;
  src?: "composer" | "model";
  composer?: Turn["composer"];
  fb?: string;
  tok?: { a?: [number, number]; b?: [number, number] };
  late?: { ms: number; valid: boolean | null; reason?: string; raw?: string | null };
  /** Dishes on screen that don't suit their task's group, and ones the model's own program tried to show. */
  wrongShown: number;
  wrongTried: number;
  /** The stage A reply, for replaying the composer arm on the same understanding. */
  reply?: Record<string, unknown> | null;
  /** The program the guests saw after this step. */
  prog?: string | null;
  /** The model's program as it came, when it wrote one. */
  raw?: string | null;
}

export interface SessionRecord {
  k: string;
  arm: ComposeMode;
  m: "typed" | "voice";
  steps: StepRecord[];
  facts: MealFacts;
  /** Lines whose dish doesn't suit who it's for: the release gate wants none. */
  escapes: number;
}

/** As in eval-arms-report, time every language turn, including fallbacks. Taps are local. */
export function stageBMetrics(steps: StepRecord[]) {
  const turns = steps.filter((s) => s.kind === "say");
  const counts = { b: 0, composer: 0, b_rejected: 0, b_timeout: 0 };
  for (const step of turns) if (step.composer) counts[step.composer]++;
  const attempts = counts.b + counts.b_rejected + counts.b_timeout;
  const share = (n: number) => n ? counts.b / n : null;
  const times = (field: "ack" | "usable" | "b") => {
    const ms = turns.map((s) => s[field]).filter((n): n is number => typeof n === "number");
    return { n: ms.length, p50: percentile(ms, 50), p95: percentile(ms, 95) };
  };
  return {
    turns: turns.length, failed: turns.filter((s) => !s.ok).length, counts, attempts,
    shareOfTurns: share(turns.length), shareOfAttempts: share(attempts),
    ackMs: times("ack"), usableMs: times("usable"), stageBServerMs: times("b"),
  };
}

export function factsOf(m: Meal): MealFacts {
  return {
    party: m.party.total,
    audiences: m.audiences.map((a) => ({ id: a.id, count: a.count, rules: [...a.rules], root: a.relation.kind === "root" })),
    lines: m.lines.map((l) => ({ dishId: l.dishId, qty: l.qty, audienceIds: [...l.audienceIds], status: l.status })),
    tasks: m.tasks.map((t) => ({ audienceIds: [...t.audienceIds], status: t.status, course: t.course, shown: t.shown.length })),
    constraints: m.constraints.map((c) => ({ type: c.type, value: c.value })),
  };
}

/** Dishes a program shows for a task whose group they don't suit. A task the meal doesn't have counts every dish. */
export function wrongIn(program: string | null | undefined, m: Meal): number {
  if (!program) return 0;
  let n = 0;
  for (const [taskId, ids] of programVisible(program)) {
    const t = m.tasks.find((x) => x.id === taskId);
    for (const d of ids) if (!t || !DISH_BY_ID[d] || !eligible(DISH_BY_ID[d], t.audienceIds, m, { purpose: "suggest" }).ok) n++;
  }
  return n;
}

export function escapesIn(m: Meal): number {
  return m.lines.filter((l) => !DISH_BY_ID[l.dishId] || !eligible(DISH_BY_ID[l.dishId], l.audienceIds, m, { purpose: "stage" }).ok && l.status !== "held").length;
}

function tapFor(t: Tap): string | null {
  const m = getMeal();
  const turn = activeTurn(m);
  if (!turn) return null;
  if ("label" in t) {
    const re = new RegExp(t.label, "i");
    const hit = Object.entries(turn.actionMap).find(([id, a]) => "label" in a && a.label && re.test(a.label) && turn.program?.includes(`"${id}"`));
    return hit ? hit[0] : null;
  }
  const task = m.tasks.find(
    (x) =>
      (x.status === "open" || x.status === "clarify") &&
      (t.idea === "any" || x.audienceIds.some((id) => { const a = m.audiences.find((y) => y.id === id); return t.idea === "table" ? a?.relation.kind === "root" : a?.rules.includes(t.idea as Rule); })),
  );
  // A scripted pick must open the request before it can choose one of its cards.
  const focus = Object.entries(turn.actionMap).find(([, a]) => a.kind === "intent" && a.intent === "focus" && a.taskId === task?.id);
  if (focus) return focus[0];
  const shown = task ? programVisible(turn.program ?? "").get(task.id) ?? [] : [];
  return task && shown[0] && turn.actionMap[chooseId(task.id, shown[0])] ? chooseId(task.id, shown[0]) : null;
}

const pair = (x?: { in: number; out: number }): [number, number] | undefined => (x ? [x.in, x.out] : undefined);

export async function runSession(s: Session, arm: ComposeMode, mode: "typed" | "voice", clip: (key: string) => Blob | null, gap = 0, eventIds?: (i: number) => string | undefined): Promise<SessionRecord> {
  setComposeMode(arm);
  startNewMeal();
  welcome();
  const steps: StepRecord[] = [];
  for (let i = 0; i < s.steps.length; i++) {
    const step = s.steps[i];
    if ("tap" in step) {
      let id = tapFor(step.tap);
      let wrongShown = 0;
      if ("idea" in step.tap && id?.startsWith("f_")) {
        id = tap(id).ok ? tapFor(step.tap) : null;
        wrongShown = wrongIn(activeTurn(getMeal())?.program, getMeal());
      }
      const o = id ? tap(id) : null;
      steps.push({ i, kind: "tap", ok: !!o?.ok, ...(o?.ok ? {} : { why: id ? `tap_${o?.problem}` : "tap_missing" }), wrongShown: wrongShown + wrongIn(activeTurn(getMeal())?.program, getMeal()), wrongTried: 0, prog: activeTurn(getMeal())?.program ?? null });
      continue;
    }
    const audio = mode === "voice" ? clip(`${s.key}:${i}`) : null;
    if (mode === "voice" && !audio) {
      steps.push({ i, kind: "say", ok: false, why: "no_clip", wrongShown: 0, wrongTried: 0 });
      continue;
    }
    const r = await sendTurn(audio ? { audio } : { text: step.say }, { eventId: eventIds?.(i) });
    let t: TurnTiming = r.timing;
    // Spoken changes wait for the table: the run says "Looks right", as a guest would after reading them.
    if (audio && activeTurn(getMeal())?.actionMap.q_heard_yes) {
      await confirmHeard("q_heard_yes");
      t = __timings().find((x) => x.turnId === t.turnId) ?? t;
    }
    // A late stage B reply is recorded before moving on, so the next call never overlaps it.
    if (t.settled) await Promise.race([t.settled, new Promise((res) => setTimeout(res, 9000))]);
    const m = getMeal();
    steps.push({
      i,
      kind: "say",
      eid: r.turnId.replace(/^turn_/, ""),
      ok: !!r.response && r.response.status === "ok",
      ...(r.response && r.response.status === "ok" ? {} : { why: r.response ? `${r.response.status}${r.response.reason ? `:${r.response.reason}` : ""}` : "error" }),
      ack: t.ackMs,
      usable: t.usableMs,
      a: t.aMs,
      b: t.bMs,
      ...(t.afterConfirmMs !== undefined ? { after: t.afterConfirmMs } : {}),
      src: t.source,
      composer: m.turns.find((turn) => turn.turnId === r.turnId)?.composer,
      ...(t.fallback ? { fb: t.fallback } : {}),
      tok: { a: pair(t.tokens.a), b: pair(t.tokens.b) },
      ...(t.late ? { late: { ms: t.late.ms, valid: t.late.valid, ...(t.late.reason ? { reason: t.late.reason } : {}), raw: t.late.program } } : {}),
      wrongShown: wrongIn(activeTurn(m)?.program, m),
      wrongTried: wrongIn(t.modelProgram, m),
      reply: r.response?.stageA ? minifyReply(r.response.stageA, audio ? null : step.say) : null,
      prog: activeTurn(m)?.program ?? null,
      raw: t.modelProgram ?? null,
    });
    if (gap) await new Promise((res) => setTimeout(res, gap));
  }
  const m = getMeal();
  return { k: s.key, arm, m: mode, steps, facts: factsOf(m), escapes: escapesIn(m) };
}
