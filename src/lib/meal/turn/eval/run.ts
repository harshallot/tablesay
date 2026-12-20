// Runs the evaluation cases on recorded stage A replies (tests/fixtures/v4/replies/*.json): the same serve
// pipeline the route uses, with the recording in place of the model. Used by the tests and the report script.
import { serveTurn, type TurnResponse } from "../serve";
import { MENU_VERSION, REGISTRY_VERSION } from "../../fresh";
import { CASES, type EvalCase } from "./corpus";
import { expandReply } from "./record";

export type Mode = "typed" | "voice";
export interface Recording {
  /** The reply as Gemini gave it (minified), or null when the provider failed. */
  reply: Record<string, unknown> | null;
  error?: string;
  ms: number | null;
  model: string;
}
/** recordings[mode][key] */
export type Recordings = Record<Mode, Record<string, Recording>>;

export interface Outcome {
  key: string;
  group: EvalCase["group"];
  mode: Mode;
  pass: boolean;
  why: string | null;
  ms: number | null;
}

export async function replay(c: EvalCase, mode: Mode, rec: Recording): Promise<{ response: TurnResponse | null; why: string | null }> {
  // Plainly non-English typed text never reaches the model, so there's nothing to replay but the service itself.
  const modelFree = !rec.reply && mode === "typed" && /not_english/.test(rec.error ?? "");
  if (!rec.reply && !modelFree) return { response: null, why: `no reply (${rec.error ?? "error"})` };
  const typed = mode === "typed" ? c.text : null;
  const raw = rec.reply ? JSON.stringify(expandReply(rec.reply, typed)) : "";
  const env = { contractVersion: 1, eventId: `eval_${c.key}_${mode}`, mealId: "meal_eval", baseRev: 0, seq: 1, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en", input: mode === "typed" ? { text: c.text } : { audio: true }, context: c.context() };
  const served = await serveTurn(env, mode === "voice" ? new Uint8Array(64) : null, { model: rec.model, callA: async () => (modelFree ? { ok: false, reason: "provider", ms: 0 } : { ok: true, raw, ms: rec.ms ?? 0 }) });
  if ("error" in served) return { response: null, why: `envelope ${served.error}` };
  return { response: served.body, why: c.check(served.body) };
}

export async function evaluate(recordings: Recordings): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const mode of ["typed", "voice"] as const)
    for (const c of CASES.filter((x) => (mode === "voice" ? x.voice : x.typed !== false))) {
      const rec = recordings[mode]?.[c.key];
      if (!rec) {
        out.push({ key: c.key, group: c.group, mode, pass: false, why: "not recorded", ms: null });
        continue;
      }
      const { why } = await replay(c, mode, rec);
      out.push({ key: c.key, group: c.group, mode, pass: why === null, why, ms: rec.ms });
    }
  return out;
}

export function percentile(xs: number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
