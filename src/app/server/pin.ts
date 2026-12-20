// Server-only. The page receives availability alone. Never put the PIN in a public variable.
import { timingSafeEqual } from "node:crypto";

export const staffConfigured = () => /^\d{8,12}$/.test(process.env.TABLESAY_STAFF_PIN ?? "");

// A small, bounded brake on guessing per running instance. The deployment can apply a
// shared limit across instances. No identifiers, credentials or meal data are recorded.
let failures: number[] = [];
export function checkStaffPin(pin: unknown): 204 | 403 | 429 | 503 {
  if (!staffConfigured()) return 503;
  const now = Date.now();
  failures = failures.filter((t) => now - t < 60_000);
  if (failures.length >= 5) return 429;
  const expected = process.env.TABLESAY_STAFF_PIN!;
  if (typeof pin === "string" && /^\d{8,12}$/.test(pin) &&
      timingSafeEqual(Buffer.from(pin.padEnd(12, " ")), Buffer.from(expected.padEnd(12, " ")))) return 204;
  failures.push(now);
  return 403;
}
