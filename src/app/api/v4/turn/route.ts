// POST /api/v4/turn: one typed or spoken English turn plus the compact meal context in, checked proposed changes
// out. Off unless NEXT_PUBLIC_TABLESAY_V4=1. The server keeps no meal copy, and never logs audio, transcripts,
// allergy details or provider payloads: only the outcome and how long it took.
import OpenAI from "openai";
import { COMPOSE_MODES, serveTurn, type ComposeMode, type StageACall, type StageAResult } from "../../../../lib/meal/turn/serve";
import { STAGE_B_SYSTEM, SINGLE_JSON_SCHEMA, StageBRequest, cleanProgram, stageBMessage } from "../../../../lib/meal/turn/stageb";
import { STAGE_A_JSON_SCHEMA, providerSchema } from "../../../../lib/meal/turn/schema";
import { MAX_SECONDS, wavProblem } from "../../../../lib/meal/turn/audio";
import { VOICE_MAX_BYTES, takeSlot } from "../../../../lib/voiceGate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROVIDER_MS = 10_000;
/** Stage B's budget. Evaluation builds let the call run on, so a late program can be studied; the phone still keeps to 1.5 s. */
const STAGE_B_MS = 1_500;
const STAGE_B_EVAL_MS = 8_000;
const JSON_MAX = 64 * 1024;

const v4On = () => process.env.NEXT_PUBLIC_TABLESAY_V4 === "1";
const evalOn = () => process.env.NEXT_PUBLIC_TABLESAY_EVAL === "1";
const on = (v: string | undefined) => /^(1|true|on|yes)$/i.test(v ?? "");
const model = () => process.env.GEMINI_VOICE_MODEL || "gemini-3.5-flash-lite";
const composeModel = () => process.env.GEMINI_MODEL || model();
/** The arm in use: a+b (stage B with the composer as fallback) unless TABLESAY_COMPOSE_MODE says otherwise. Evaluation builds may ask for another per turn. */
const composeMode = (asked?: unknown): ComposeMode => {
  if (evalOn() && typeof asked === "string" && (COMPOSE_MODES as readonly string[]).includes(asked)) return asked as ComposeMode;
  const env = process.env.TABLESAY_COMPOSE_MODE;
  return env && (COMPOSE_MODES as readonly string[]).includes(env) ? (env as ComposeMode) : "a+b";
};
const client = () => new OpenAI({ apiKey: process.env.GEMINI_API_KEY, baseURL: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 });
const tokensOf = (u: { prompt_tokens?: number; completion_tokens?: number } | undefined) => (u ? { in: u.prompt_tokens ?? 0, out: u.completion_tokens ?? 0 } : undefined);

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

function clientKey(req: Request) {
  return (req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "local").trim().slice(0, 64);
}

const schemaFor = (variant: string) =>
  (variant === "openai" ? STAGE_A_JSON_SCHEMA : variant === "full" ? providerSchema(STAGE_A_JSON_SCHEMA, false) : providerSchema(STAGE_A_JSON_SCHEMA, variant === "bare" ? true : "sizes")) as Record<string, unknown>;

export async function GET() {
  if (!v4On()) return fail(404, "not_found");
  return Response.json(
    { enabled: !!process.env.GEMINI_API_KEY, voice: !!process.env.GEMINI_API_KEY && (on(process.env.TABLESAY_VOICE_ENABLED) || evalOn()), maxSeconds: MAX_SECONDS, compose: composeMode() },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const started = Date.now();
  if (!v4On()) return fail(404, "not_found");
  if (!process.env.GEMINI_API_KEY) return fail(503, "off");
  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > VOICE_MAX_BYTES + JSON_MAX) return fail(413, "too_big");

  let envelope: unknown;
  let audio: Uint8Array | null = null;
  try {
    if (type === "application/json") {
      const text = await req.text();
      if (text.length > JSON_MAX) return fail(413, "too_big");
      envelope = JSON.parse(text);
    } else if (type === "multipart/form-data") {
      // Voice follows the site's switch; evaluation builds (deploy previews) have it on for the spoken run.
      if (!on(process.env.TABLESAY_VOICE_ENABLED) && !evalOn()) return fail(403, "voice_off");
      const form = await req.formData();
      const env = form.get("envelope");
      const clip = form.get("audio");
      if (typeof env !== "string" || env.length > JSON_MAX || !(clip instanceof Blob)) return fail(400, "envelope");
      envelope = JSON.parse(env);
      audio = new Uint8Array(await clip.arrayBuffer());
      const p = wavProblem(audio);
      if (p) return fail(p === "format" ? 415 : 413, p);
    } else return fail(415, "format");
  } catch {
    if (req.signal?.aborted) return fail(499, "cancelled");
    return fail(400, "envelope");
  }

  if (envelope && typeof envelope === "object" && (envelope as { stage?: unknown }).stage === "b") return stageB(req, envelope);

  // Evaluation builds (deploy previews only) pace themselves; everywhere else the usual limits apply.
  const slot = evalOn() ? { release: () => {} } : takeSlot(clientKey(req), started);
  if (slot === "busy" || slot === "rate") return fail(429, slot);
  try {
    const callA = async (c: StageACall): Promise<StageAResult> => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), PROVIDER_MS);
      const stop = () => ctrl.abort();
      req.signal?.addEventListener("abort", stop);
      try {
        // Evaluation builds may ask for JSON mode without the schema, to compare the two.
        // Evaluation builds may pick the schema's form, to compare them.
        const variant = (evalOn() && req.headers.get("x-eval-schema")) || "gemini";
        const effort = (evalOn() && req.headers.get("x-eval-effort")) || process.env.GEMINI_STAGE_A_EFFORT || "minimal";
        const schemaOff = /^off$/i.test(process.env.GEMINI_VOICE_SCHEMA ?? "") || variant === "off";
        const content: OpenAI.Chat.Completions.ChatCompletionContentPart[] = [{ type: "text", text: c.user }];
        if (c.audio) content.push({ type: "input_audio", input_audio: { data: Buffer.from(c.audio).toString("base64"), format: "wav" } });
        const res = await client().chat.completions.create(
          {
            model: model(),
            max_tokens: c.single ? 4000 : 2000,
            ...(effort ? { reasoning_effort: effort as "low" } : {}),
            messages: [
              { role: "system", content: c.system },
              { role: "user", content },
            ],
            ...(schemaOff
              ? { response_format: { type: "json_object" as const } }
              : { response_format: { type: "json_schema" as const, json_schema: { name: c.single ? "single" : "stage_a", strict: true, schema: c.single ? (providerSchema(SINGLE_JSON_SCHEMA, "sizes") as Record<string, unknown>) : schemaFor(variant) } } }),
          },
          { signal: ctrl.signal },
        );
        return { ok: true, raw: res.choices[0]?.message?.content ?? "", ms: Date.now() - t0, tokens: tokensOf(res.usage) };
      } catch (e) {
        const status = (e as { status?: number }).status;
        const ms = Date.now() - t0;
        if (req.signal?.aborted) return { ok: false, reason: "cancelled", ms };
        if (ctrl.signal.aborted) return { ok: false, reason: "timeout", ms };
        const detail = evalOn() ? `${status ?? "network"} ${String((e as Error).message ?? "").slice(0, 300)}` : undefined;
        return { ok: false, reason: status === 429 ? "quota" : "provider", ms, ...(detail ? { detail } : {}) };
      } finally {
        clearTimeout(timer);
        req.signal?.removeEventListener("abort", stop);
      }
    };

    const served = await serveTurn(envelope, audio, { callA, model: model(), debug: evalOn(), compose: composeMode((envelope as { compose?: unknown } | null)?.compose) });
    const outcome = "error" in served ? served.error : `${served.body.status}${served.body.reason ? `:${served.body.reason}` : ""}`;
    console.info(`[turn] ${audio ? "voice" : "typed"} ${outcome} in ${Date.now() - started} ms`);
    if ("error" in served) return fail(served.http, served.error);
    return Response.json(served.body, { status: served.http, headers: { "cache-control": "no-store" } });
  } finally {
    slot.release();
  }
}

/**
 * Stage B: the brief in, one OpenUI Lang program out as text. The phone validates it whole against the brief it
 * holds before anything is shown; nothing here is trusted. Logs only the outcome and the time.
 */
async function stageB(req: Request, raw: unknown): Promise<Response> {
  const started = Date.now();
  const parsed = StageBRequest.safeParse(raw);
  if (!parsed.success) return fail(400, "envelope");
  if (composeMode() !== "a+b" && !evalOn()) return fail(409, "compose_mode");
  // Stage B is the second half of a turn: it has its own allowance, so it never uses up the guest's turns.
  const slot = evalOn() ? { release: () => {} } : takeSlot(`${clientKey(req)}:b`, started);
  if (slot === "busy" || slot === "rate") return fail(429, slot);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), evalOn() ? STAGE_B_EVAL_MS : STAGE_B_MS);
  const stop = () => ctrl.abort();
  req.signal?.addEventListener("abort", stop);
  try {
    const res = await client().chat.completions.create(
      {
        model: composeModel(),
        max_tokens: 1500,
        reasoning_effort: (process.env.GEMINI_STAGE_B_EFFORT || "minimal") as "low",
        messages: [
          { role: "system", content: STAGE_B_SYSTEM },
          { role: "user", content: stageBMessage(parsed.data.brief) },
        ],
      },
      { signal: ctrl.signal },
    );
    const ms = Date.now() - started;
    console.info(`[turn] stage-b ok in ${ms} ms`);
    return Response.json({ program: cleanProgram(res.choices[0]?.message?.content ?? ""), ms, model: composeModel(), tokens: tokensOf(res.usage) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const ms = Date.now() - started;
    const reason = req.signal?.aborted ? "cancelled" : ctrl.signal.aborted ? "timeout" : (e as { status?: number }).status === 429 ? "quota" : "provider";
    console.info(`[turn] stage-b ${reason} in ${ms} ms`);
    return Response.json({ program: null, ms, reason }, { status: reason === "cancelled" ? 499 : 200, headers: { "cache-control": "no-store" } });
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener("abort", stop);
    slot.release();
  }
}
