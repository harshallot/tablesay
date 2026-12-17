// One short voice note in, checked facts out. Audio and transcripts are never logged or stored here.
import OpenAI from "openai";
import { VOICE_MAX_BYTES as MAX_BYTES, takeSlot, voiceEnabled, voiceMissing } from "../../../lib/voiceGate";
import { VOICE_CONTEXTS, VOICE_INSTRUCTION, VOICE_JSON_SCHEMA, readIntent, type VoiceContext } from "../../../lib/voiceIntent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROVIDER_MS = 15_000;

function clientKey(req: Request) {
  return (req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "local").trim().slice(0, 64);
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status, headers: { "cache-control": "no-store" } });

const isWav = (b: Uint8Array) =>
  b.length > 44 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WAVE";

export async function GET() {
  return Response.json({ enabled: voiceEnabled(), maxSeconds: 30, missing: voiceMissing() }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const started = Date.now();
  if (!voiceEnabled()) return fail(403, "off");
  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "audio/wav" && type !== "audio/x-wav" && type !== "audio/wave") return fail(415, "format");
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) return fail(413, "too_big");
  const ctxHeader = (req.headers.get("x-voice-context") || "table") as VoiceContext;
  const context: VoiceContext = VOICE_CONTEXTS.includes(ctxHeader) ? ctxHeader : "table";

  const slot = takeSlot(clientKey(req), started);
  if (slot === "busy" || slot === "rate") return fail(429, slot);
  try {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await req.arrayBuffer());
    } catch {
      return fail(499, "cancelled");
    }
    if (bytes.length === 0) return fail(400, "empty");
    if (bytes.length > MAX_BYTES) return fail(413, "too_big");
    if (!isWav(bytes)) return fail(415, "format");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROVIDER_MS);
    const stop = () => ctrl.abort();
    req.signal?.addEventListener("abort", stop);
    try {
      const client = new OpenAI({
        apiKey: process.env.GEMINI_API_KEY,
        baseURL: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/",
        maxRetries: 0,
      });
      const schemaOff = /^off$/i.test(process.env.GEMINI_VOICE_SCHEMA ?? "");
      const res = await client.chat.completions.create(
        {
          model: process.env.GEMINI_VOICE_MODEL || "gemini-3.5-flash-lite",
          max_tokens: 800,
          messages: [
            { role: "system", content: VOICE_INSTRUCTION },
            {
              role: "user",
              content: [
                { type: "text", text: `Input context: ${context}. Reply with JSON only.` },
                { type: "input_audio", input_audio: { data: Buffer.from(bytes).toString("base64"), format: "wav" } },
              ],
            },
          ],
          ...(schemaOff
            ? { response_format: { type: "json_object" as const } }
            : { response_format: { type: "json_schema" as const, json_schema: { name: "voice_intent", strict: true, schema: VOICE_JSON_SCHEMA as unknown as Record<string, unknown> } } }),
        },
        { signal: ctrl.signal },
      );
      const intent = readIntent(res.choices[0]?.message?.content ?? "");
      if (!intent) {
        console.warn(`[voice] unreadable output after ${Date.now() - started} ms`);
        return fail(502, "unreadable");
      }
      console.info(`[voice] ${intent.status} in ${Date.now() - started} ms`);
      return Response.json({ intent, ms: Date.now() - started }, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (req.signal?.aborted) return fail(499, "cancelled");
      if (ctrl.signal.aborted) {
        console.warn(`[voice] timeout after ${Date.now() - started} ms`);
        return fail(504, "timeout");
      }
      console.warn(`[voice] provider error ${status ?? "network"} after ${Date.now() - started} ms`);
      if (status === 429) return fail(429, "quota");
      return fail(502, "provider");
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener("abort", stop);
    }
  } finally {
    slot.release();
  }
}
