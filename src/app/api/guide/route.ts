// POST /api/guide: arranges one guide view. See src/lib/guide/arrange.ts.
import { arrange, sanitizeGuide } from "@/lib/guide/arrange";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 8000) return Response.json({ error: "too large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "bad request" }, { status: 400 });
  }
  const state = sanitizeGuide((body as { state?: unknown })?.state);
  if (!state) return Response.json({ error: "bad request" }, { status: 400 });
  return Response.json(await arrange(state), { headers: { "cache-control": "no-store" } });
}
