// Server side of the guide: arranges one guide view. The phone sends only the request it already understood
// (goal, language, table size, limits, dish ids), never the diner's own words. The server works out
// the dishes again from today's menu, asks a model to arrange them, and checks the answer.
// If there is no key, no answer in time, or the answer fails a check, the phone's own arrangement is sent.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { CONTENT } from "@/data/content";
import { DISH_BY_ID } from "@/data/menu";
import type { Allergen } from "@/data/types";
import { localCompose, validateProgram, composable, type FailCategory } from "@/lib/guide/compose";
import { GUIDE_SYSTEM_PROMPT, guideSchema } from "@/lib/guide/serverLibrary";
import { EMPTY_GUIDE, type GuideState } from "@/lib/guide/state";
import { computeTurn, type Turn } from "@/lib/guide/turn";

const TIMEOUT_MS = 9000;
const GOALS = new Set(["discover", "compare", "tasting", "identify"]);
const ALLERGENS = new Set<Allergen>(["milk", "wheat", "gluten", "peanut", "tree_nut", "egg", "fish", "shellfish", "soy", "sesame", "mustard"] as Allergen[]);

const int = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const ids = (v: unknown, max: number) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!DISH_BY_ID[x]))].slice(0, max) : [];

export function sanitizeGuide(raw: unknown): GuideState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.goal !== "string" || !GOALS.has(r.goal)) return null;
  return {
    ...EMPTY_GUIDE,
    lang: r.lang === "es" ? "es" : "en",
    goal: r.goal as GuideState["goal"],
    people: int(r.people, 1, 40),
    budget: int(r.budget, 1, 200000),
    mild: r.mild === true,
    allergens: Array.isArray(r.allergens) ? r.allergens.filter((a): a is Allergen => ALLERGENS.has(a as Allergen)) : [],
    scope: r.scope === "chaat" || r.scope === "region" ? r.scope : null,
    focus: ids(r.focus, 4),
    direct: [],
    kinds: int(r.kinds, 1, 4) ?? 2,
    seen: ids(r.seen, 40),
    widen: r.widen === true,
    seq: int(r.seq, 0, 1e9) ?? 0,
  };
}

function userMessage(s: GuideState, t: Turn) {
  const line = (id: string) => {
    const d = DISH_BY_ID[id];
    const c = CONTENT[id];
    return `${id} | ${d.name} | heat ${d.spice} | ${d.pieces ?? "?"} pieces${c?.eat ? " | has eating tip" : ""}${c?.taste ? ` | ${c.taste.en}` : ""}`;
  };
  return [
    `GOAL: ${t.goal}`,
    `LANGUAGE: ${s.lang}`,
    t.people ? `PEOPLE: ${t.people}` : "",
    t.lead ? `LEAD: ${t.lead}` : "",
    t.partner ? `PARTNER: ${t.partner}` : "",
    t.compare ? `COMPARE: ${t.compare.join(", ")}` : "",
    t.tasting ? `TASTING: ${t.tasting.dishIds.join(", ")}${t.tasting.dishIds.length < t.tasting.asked ? ` (asked for ${t.tasting.asked}; the rest no longer fit)` : ""}` : "",
    "CANDIDATES:",
    ...t.allowed.map(line),
  ].filter(Boolean).join("\n");
}

async function ask(system: string, user: string, signal: AbortSignal): Promise<{ text: string; provider: string } | null> {
  if (process.env.THESYS_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.THESYS_API_KEY, baseURL: process.env.OPENUI_BASE_URL || "https://api.thesys.dev/v1", maxRetries: 0 });
    const r = await client.chat.completions.create({
      model: process.env.OPENUI_MODEL || "google/gemini-3.6-flash-free",
      max_tokens: 400,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }, { signal });
    return { text: r.choices[0]?.message?.content ?? "", provider: "OpenUI Gateway" };
  }
  if (process.env.GEMINI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.GEMINI_API_KEY, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 });
    const r = await client.chat.completions.create({
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      max_tokens: 600,
      reasoning_effort: "low",
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }, { signal });
    return { text: r.choices[0]?.message?.content ?? "", provider: "Gemini" };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ maxRetries: 0 });
    const r = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
      max_tokens: 600,
      output_config: { effort: "low" },
      system,
      messages: [{ role: "user", content: user }],
    } as Anthropic.MessageCreateParamsNonStreaming, { signal });
    const text = r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return { text, provider: "Claude" };
  }
  return null;
}

/** Models sometimes wrap the program in a code fence. */
const unfence = (s: string) => s.replace(/^\s*```[a-z]*\s*\n?/i, "").replace(/\n?```\s*$/, "").trim();

export type GuideReply = { program: string | null; source: "generated" | "fallback" | "local"; provider: string; ms: number; seq: number };

export async function arrange(s: GuideState, ask_ = ask): Promise<GuideReply> {
  const started = Date.now();
  const turn = computeTurn(s);
  const local = localCompose(turn, s.lang);
  const done = (program: string | null, source: GuideReply["source"], provider: string): GuideReply => ({ program, source, provider, ms: Date.now() - started, seq: s.seq });
  if (!composable(turn) || !local) return done(null, "local", "built-in");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let category: FailCategory | "timeout" | "provider" | null = null;
  try {
    const answer = await ask_(GUIDE_SYSTEM_PROMPT, userMessage(s, turn), ctrl.signal);
    if (!answer) return done(local, "local", "built-in");
    const checked = validateProgram(unfence(answer.text), turn, guideSchema);
    if (checked.ok) return done(checked.program, "generated", answer.provider);
    category = checked.category;
  } catch {
    category = ctrl.signal.aborted ? "timeout" : "provider";
  } finally {
    clearTimeout(timer);
  }
  // Only the kind of failure is logged: no request, no dish, no model text.
  console.warn(`guide fallback: ${category}`);
  return done(local, "fallback", "built-in");
}

