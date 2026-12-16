// POST /api/plan: the table's needs in, an OpenUI Lang program out, streamed as plain text.
// The browser does all filtering and maths; the model only sees a short, pre-filtered menu.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { trimToBudget } from "@/lib/budgetTrim";
import { localPlan } from "@/lib/localPlanner";
import { describeParty, headcount, menuLines, shortlist, type Party } from "@/lib/party";
import { EMPTY_PARTY } from "@/lib/party";
import { GATEWAY_SYSTEM_PROMPT, SYSTEM_PROMPT } from "@/lib/prompt";

export const runtime = "nodejs";

interface Body {
  party?: Partial<Party>;
  followUps?: string[];
  currentTotal?: number;
  previousPlan?: string;
}

const clean = (s: unknown, max = 200) => (typeof s === "string" ? s.slice(0, max) : "");

function sanitize(input: Partial<Party> | undefined): Party {
  const n = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
  const p = { ...EMPTY_PARTY, ...(input ?? {}) };
  return {
    nonveg: n(p.nonveg, 30),
    veg: n(p.veg, 30),
    jain: n(p.jain, 30),
    vegan: n(p.vegan, 30),
    kids: n(p.kids, 30),
    budget: p.budget ? n(p.budget, 200000) : null,
    spice: (["mild", "medium", "hot"] as const).includes(p.spice as "mild") ? p.spice : "medium",
    avoid: Array.isArray(p.avoid) ? p.avoid.filter((a) => ["nuts", "dairy", "gluten", "shellfish", "egg", "sesame"].includes(a)) : [],
    note: clean(p.note, 300),
  };
}

function userMessage(party: Party, followUps: string[], previousPlan: string) {
  const list = shortlist(party);
  return [
    `TABLE: ${describeParty(party)}`,
    "",
    "SHORTLIST (id|name|course|price|tags|description). Pick only from these:",
    menuLines(list),
    previousPlan ? `\nCURRENT PLAN:\n${previousPlan}` : "",
    followUps.length ? `\nTHE TABLE NOW ASKS: ${followUps.map((f) => `"${f}"`).join(", then ")}. Rebuild the whole plan with that applied.` : "\nBuild the plan.",
  ].join("\n");
}

const stripFences = (s: string) => s.replace(/^```[a-z-]*\n?/i, "").replace(/\n?```\s*$/, "");

// Hosting platforms cut a request off at about 30 seconds, so give the model
// 12 seconds to start and 24 to finish, then fall back to the built-in planner.
const FIRST_TOKEN_MS = 12_000;
const TOTAL_MS = 24_000;

// With finish set, the whole program is collected first and passed through it (used to fit a budget),
// so the plan arrives in one piece instead of streaming. The fast models used here take a second or two.
function textStream(gen: (signal: AbortSignal) => AsyncGenerator<string>, fallback: () => string, provider: string, finish?: (text: string) => string): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let sent = 0;
      let buffer = "";
      const abort = new AbortController();
      const started = Date.now();
      const firstTimer = setTimeout(() => abort.abort(new Error("no first token in time")), FIRST_TOKEN_MS);
      const totalTimer = setTimeout(() => abort.abort(new Error("took too long")), TOTAL_MS);
      try {
        for await (const chunk of gen(abort.signal)) {
          clearTimeout(firstTimer);
          buffer += chunk;
          // Hold back a possible opening code fence until we know what it is.
          const out = stripFences(buffer);
          if (!finish && out.length > sent && !/^`{1,3}[a-z-]*$/i.test(buffer.trim())) {
            controller.enqueue(enc.encode(out.slice(sent)));
            sent = out.length;
          }
        }
        if (finish) {
          const out = stripFences(buffer).trim();
          if (!out) throw new Error("empty answer");
          controller.enqueue(enc.encode(finish(out)));
          sent = out.length;
        }
        console.log(`plan from ${provider} in ${Date.now() - started} ms, ${buffer.length} chars`);
      } catch (err) {
        console.error(`plan from ${provider} failed after ${Date.now() - started} ms, using the built-in planner:`, err instanceof Error ? err.message : err);
        if (sent === 0) controller.enqueue(enc.encode(fallback()));
      } finally {
        clearTimeout(firstTimer);
        clearTimeout(totalTimer);
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-planner": "model" } });
}

export async function POST(req: Request) {
  let body: Body = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine
  }
  const party = sanitize(body.party);
  const followUps = (Array.isArray(body.followUps) ? body.followUps : []).slice(-5).map((f) => clean(f, 120)).filter(Boolean);
  const previousPlan = clean(body.previousPlan, 4000);
  const currentTotal = Number(body.currentTotal) || undefined;
  const fallback = () => localPlan(party, followUps, currentTotal);
  const fitBudget = party.budget ? (text: string) => trimToBudget(text, party.budget, headcount(party)) : undefined;

  // 1. OpenUI Gateway (the Burn the Chat key). Free models are fine for this.
  if (process.env.THESYS_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.THESYS_API_KEY, baseURL: process.env.OPENUI_BASE_URL || "https://api.thesys.dev/v1", maxRetries: 0 });
    return textStream(async function* (signal) {
      const stream = await client.chat.completions.create({
        model: process.env.OPENUI_MODEL || "google/gemini-3.6-flash-free",
        stream: true,
        max_tokens: 1500,
        messages: [
          { role: "system", content: GATEWAY_SYSTEM_PROMPT },
          { role: "user", content: userMessage(party, followUps, previousPlan) },
        ],
      }, { signal });
      for await (const part of stream) {
        const t = part.choices[0]?.delta?.content;
        if (t) yield t;
      }
    }, fallback, "OpenUI Gateway", fitBudget);
  }

  // 2. Gemini, through Google's OpenAI-compatible endpoint (the free AI Studio key works here).
  if (process.env.GEMINI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.GEMINI_API_KEY, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 });
    return textStream(async function* (signal) {
      const stream = await client.chat.completions.create({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        stream: true,
        max_tokens: 2500,
        reasoning_effort: "low",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userMessage(party, followUps, previousPlan) },
        ],
      }, { signal });
      for await (const part of stream) {
        const t = part.choices[0]?.delta?.content;
        if (t) yield t;
      }
    }, fallback, "Gemini", fitBudget);
  }

  // 3. Claude, called directly, if that is the key you have.
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ maxRetries: 0 });
    return textStream(async function* (signal) {
      const stream = client.messages.stream({
        model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
        max_tokens: 2000,
        output_config: { effort: "low" },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage(party, followUps, previousPlan) }],
      } as Anthropic.MessageStreamParams, { signal });
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      }
    }, fallback, "Claude", fitBudget);
  }

  // 4. No key: the built-in planner writes the same kind of program, instantly.
  return new Response(fallback(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-planner": "built-in" } });
}

// GET /api/plan?check=1: a quick health check of the model key, for setup only.
// Every probe runs at once with an 8-second limit, so the whole check answers in about 8 seconds.
// It reports the model in use, whether Google lists it, and how long a tiny call takes. It never returns the key.
async function probe(name: string, run: (signal: AbortSignal) => Promise<unknown>) {
  const started = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new Error("no answer in 8 s")), 8_000);
  try {
    return [name, { ms: Date.now() - started, ok: true, result: await run(abort.signal), done_ms: Date.now() - started }] as const;
  } catch (err) {
    return [name, { ms: Date.now() - started, ok: false, error: err instanceof Error ? err.message : String(err) }] as const;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("check") !== "1") return new Response("Not found", { status: 404 });
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return Response.json({ provider: process.env.THESYS_API_KEY ? "OpenUI Gateway" : process.env.ANTHROPIC_API_KEY ? "Claude" : "built-in", gemini: "no key set" });
  }
  const asked = new URL(req.url).searchParams.get("model") ?? "";
  const model = /^[a-z0-9.-]{3,60}$/.test(asked) ? asked : process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const client = new OpenAI({ apiKey: key, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 });
  const results = await Promise.all([
    probe("internet", async (signal) => (await fetch("https://www.gstatic.com/generate_204", { signal })).status),
    probe("models", async (signal) => {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key }, signal });
      if (!r.ok) return { status: r.status, body: (await r.text()).slice(0, 300) };
      const j = (await r.json()) as { models?: { name: string }[] };
      const ids = (j.models ?? []).map((m) => m.name.replace(/^models\//, ""));
      return { status: r.status, modelListed: ids.includes(model), flash: ids.filter((id) => id.includes("flash")).slice(0, 15) };
    }),
    probe("native_call", async (signal) => {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with the word OK." }] }] }),
        signal,
      });
      return { status: r.status, body: (await r.text()).slice(0, 300) };
    }),
    probe("openai_compat_call", async (signal) => {
      const r = await client.chat.completions.create({ model, max_tokens: 50, reasoning_effort: "low", messages: [{ role: "user", content: "Reply with the word OK." }] }, { signal });
      return r.choices[0]?.message?.content ?? null;
    }),
  ]);
  return Response.json({ provider: "Gemini", model, ...Object.fromEntries(results) }, { headers: { "cache-control": "no-store" } });
}
