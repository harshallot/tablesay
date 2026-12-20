import { checkStaffPin } from "../../../server/pin";

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/** Authorize a single local staff action. No cookie, session or credential is returned. */
export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_TABLESAY_V4 !== "1") return reply(404);
  if (req.headers.get("sec-fetch-site") === "cross-site") return reply(403);
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return reply(415);
  if (Number(req.headers.get("content-length")) > 256) return reply(413);
  const body = await req.json().catch(() => null);
  if (body?.kind !== "releaseHold" && body?.kind !== "serverConfirm") return reply(400);
  return reply(checkStaffPin(body.pin));
}
