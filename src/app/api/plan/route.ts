// POST /api/plan: the table's needs in, an OpenUI Lang program out, streamed as plain text.
// The server picks the candidate dishes; the model only chooses among them and writes short words.
// Every count and total is worked out again in the browser from the menu data.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { candidateLines, eligible, modelCandidates, type RoundCourse } from "@/lib/candidates";
import { localPlan } from "@/lib/localPlanner";
import { describeParty, EMPTY_PARTY, type Party } from "@/lib/party";
import { GATEWAY_SYSTEM_PROMPT, SYSTEM_PROMPT } from "@/lib/prompt";
import { DISH_BY_ID } from "@/data/menu";
import { FALLBACK_MARK } from "@/lib/planWire";

export const runtime = "nodejs";

interface Body {
  party?: Partial<Party>;
  followUps?: string[];
  course?: string;
  exclude?: string[];
  liked?: string[];
  previousRounds?: number;
  previousPlan?: string;
}


const clean = (s: unknown, max = 200) => (typeof s === "string" ? s.replace(/[\u0000-\u001f]/g, " ").slice(0, max) : "");
const n = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && Boolean(DISH_BY_ID[x])).slice(0, 60) : []);

function sanitize(input: Partial<Party> | undefined): Party {
  const p = { ...EMPTY_PARTY, ...(input ?? {}) };
  const ALLERGENS = ["milk", "wheat", "soy", "egg", "tree_nut", "mustard", "sesame", "peanut", "fish", "crustacean", "barley", "gluten", "mollusc", "celery", "sulphite"];
  return {
    ...EMPTY_PARTY,
    total: p.total === null || p.total === undefined ? null : n(p.total, 40),
    veg: n(p.veg, 40),
    jain: n(p.jain, 40),
    vegan: n(p.vegan, 40),
    others: (["both", "chicken", "mixed"] as const).find((o) => o === p.others) ?? null,
    mixedBoth: n(p.mixedBoth, 40),
    kids: n(p.kids, 40),
    budget: p.budget ? n(p.budget, 500000) : null,
    budgetScope: p.budgetScope === "meal" ? "meal" : "round",
    spice: (["any", "mild", "hot"] as const).find((s) => s === p.spice) ?? "any",
    allergies: Array.isArray(p.allergies) ? p.allergies.filter((a) => a && ALLERGENS.includes(a.allergen)).slice(0, 6).map((a) => ({ allergen: a.allergen, count: Math.max(1, n(a.count, 40)) })) : [],
    course: (["starters", "mains", "meal"] as const).find((c) => c === p.course) ?? null,
    hunger: (["light", "regular", "hungry"] as const).find((h) => h === p.hunger) ?? null,
    piecesEach: Math.max(1, Math.min(8, Number(p.piecesEach) || 3)),
    surprise: false,
    overlapAsk: false,
    note: clean(p.note, 300),
  } as Party;
}

function userMessage(party: Party, course: RoundCourse, cands: string, followUps: string[], previousPlan: string, liked: string[]) {
  return [
    `TABLE: ${describeParty(party)}`,
    `ROUND: ${course === "mains" ? "mains to share (no starters, drinks or dessert)" : "starters to share only (no mains, drinks or dessert)"}`,
    liked.length ? `THE TABLE ALREADY LIKES: ${liked.join(", ")}. Use these first if they are in CANDIDATES.` : "",
    "",
    "CANDIDATES (id|name|price|portion|tags). Pick only from these ids:",
    cands,
    previousPlan ? `\nCURRENT ROUND:\n${previousPlan}` : "",
    followUps.length ? `\nTHE TABLE NOW ASKS: ${followUps.map((f) => `"${f}"`).join(", then ")}. Rebuild the whole round with that applied.` : "\nBuild the round.",
  ].filter((l) => l !== "").join("\n");
}

const stripFences = (s: string) => s.replace(/^```[a-z-]*\n?/i, "").replace(/\n?```\s*$/, "");

// Hosting platforms cut a request off at about 30 seconds, so give the model
// 12 seconds to start and 24 to finish, then fall back to the built-in planner.
const FIRST_TOKEN_MS = 12_000;
const TOTAL_MS = 24_000;

function headers(planner: "model" | "built-in", provider: string, allowed: string[]) {
  return {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-planner": planner,
    "x-provider": provider,
    "x-candidates": allowed.join(","),
  };
}

/**
 * Waits for the model's first words before answering, so the x-planner header is honest: if the model
 * never starts, the response is the built-in plan, labelled as such. Budgeted rounds stream too; the
 * browser checks the total itself once the round is complete.
 */
async function modelResponse(gen: (signal: AbortSignal) => AsyncGenerator<string>, fallback: () => string, provider: string, allowed: string[]): Promise<Response> {
  const enc = new TextEncoder();
  const abort = new AbortController();
  const started = Date.now();
  const totalTimer = setTimeout(() => abort.abort(new Error("took too long")), TOTAL_MS);
  const it = gen(abort.signal)[Symbol.asyncIterator]();
  let buffer = "";
  try {
    // Read until there is real program text (past any opening code fence), or give up.
    const firstTimer = setTimeout(() => abort.abort(new Error("no first token in time")), FIRST_TOKEN_MS);
    try {
      while (!stripFences(buffer).trim() || /^`{1,3}[a-z-]*$/i.test(buffer.trim())) {
        const r = await it.next();
        if (r.done) break;
        buffer += r.value;
      }
    } finally {
      clearTimeout(firstTimer);
    }
    if (!stripFences(buffer).trim()) throw new Error("empty answer");
  } catch (err) {
    clearTimeout(totalTimer);
    abort.abort();
    console.error(`plan from ${provider} didn't start after ${Date.now() - started} ms, using the built-in planner:`, err instanceof Error ? err.message : err);
    return new Response(fallback(), { headers: headers("built-in", provider, allowed) });
  }
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let sent = 0;
      const push = () => {
        const out = stripFences(buffer);
        if (out.length > sent) {
          controller.enqueue(enc.encode(out.slice(sent)));
          sent = out.length;
        }
      };
      try {
        push();
        for (;;) {
          const r = await it.next();
          if (r.done) break;
          buffer += r.value;
          push();
        }
        console.log(`plan from ${provider} in ${Date.now() - started} ms, ${buffer.length} chars`);
      } catch (err) {
        console.error(`plan from ${provider} broke off after ${Date.now() - started} ms:`, err instanceof Error ? err.message : err);
        controller.enqueue(enc.encode(FALLBACK_MARK + fallback()));
      } finally {
        clearTimeout(totalTimer);
      }
      controller.close();
    },
    cancel() {
      // The table asked something newer: stop paying for this one.
      clearTimeout(totalTimer);
      abort.abort();
    },
  });
  return new Response(body, { headers: headers("model", provider, allowed) });
}

export async function POST(req: Request) {
  let body: Body = {};
  try {
    body = await req.json();
  } catch {
    // an empty body is fine
  }
  const party = sanitize(body.party);
  const course: RoundCourse = body.course === "mains" ? "mains" : "starters";
  const followUps = (Array.isArray(body.followUps) ? body.followUps : []).slice(-5).map((f) => clean(f, 120)).filter(Boolean);
  const previousPlan = typeof body.previousPlan === "string" ? body.previousPlan.replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").slice(0, 4000) : "";
  const exclude = ids(body.exclude);
  const liked = ids(body.liked);
  const previousRounds = n(body.previousRounds, 10_000_000);
  const allowed = eligible(party, course, exclude).map((d) => d.id);
  const fallback = () => localPlan(party, followUps, { course, exclude, liked, previousRounds });
  const msg = () => userMessage(party, course, candidateLines(modelCandidates(party, course, exclude)), followUps, previousPlan, liked.filter((id) => allowed.includes(id)));

  // 1. OpenUI Gateway (the Burn the Chat key). Free models are fine for this.
  if (process.env.THESYS_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.THESYS_API_KEY, baseURL: process.env.OPENUI_BASE_URL || "https://api.thesys.dev/v1", maxRetries: 0 });
    return modelResponse(async function* (signal) {
      const stream = await client.chat.completions.create({
        model: process.env.OPENUI_MODEL || "google/gemini-3.6-flash-free",
        stream: true,
        max_tokens: 1500,
        messages: [
          { role: "system", content: GATEWAY_SYSTEM_PROMPT },
          { role: "user", content: msg() },
        ],
      }, { signal });
      for await (const part of stream) {
        const t = part.choices[0]?.delta?.content;
        if (t) yield t;
      }
    }, fallback, "OpenUI Gateway", allowed);
  }

  // 2. Gemini, through Google's OpenAI-compatible endpoint (the free AI Studio key works here).
  if (process.env.GEMINI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.GEMINI_API_KEY, baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 });
    return modelResponse(async function* (signal) {
      const stream = await client.chat.completions.create({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        stream: true,
        max_tokens: 2500,
        reasoning_effort: "low",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: msg() },
        ],
      }, { signal });
      for await (const part of stream) {
        const t = part.choices[0]?.delta?.content;
        if (t) yield t;
      }
    }, fallback, "Gemini", allowed);
  }

  // 3. Claude, called directly, if that is the key you have.
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ maxRetries: 0 });
    return modelResponse(async function* (signal) {
      const stream = client.messages.stream({
        model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
        max_tokens: 2000,
        output_config: { effort: "low" },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: msg() }],
      } as Anthropic.MessageStreamParams, { signal });
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      }
    }, fallback, "Claude", allowed);
  }

  // 4. No key: the built-in planner writes the same kind of program, instantly.
  return new Response(fallback(), { headers: headers("built-in", "built-in", allowed) });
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
