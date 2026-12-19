// POST /api/ask: arranges one decision view. See src/lib/ask/arrange.ts.
import { arrangeAsk, sanitizeBrief } from "@/lib/ask/arrange";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 4000) return Response.json({ error: "too large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const brief = sanitizeBrief((body as { brief?: unknown })?.brief);
  if (!brief) return Response.json({ error: "bad request" }, { status: 400 });
  return Response.json(await arrangeAsk(brief), { headers: { "cache-control": "no-store" } });
}
