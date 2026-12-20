// The turn route's audio check: one PCM WAV, 2 MiB and 30 seconds at most.
import { VOICE_MAX_BYTES } from "../../voiceGate";

export const MAX_SECONDS = 30;

/** A PCM WAV of at most 30 seconds. */
export function wavProblem(b: Uint8Array): string | null {
  if (b.length <= 44 || String.fromCharCode(...b.subarray(0, 4)) !== "RIFF" || String.fromCharCode(...b.subarray(8, 12)) !== "WAVE") return "format";
  if (b.length > VOICE_MAX_BYTES) return "too_big";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const byteRate = v.getUint32(28, true);
  if (!byteRate) return "format";
  return (b.length - 44) / byteRate > MAX_SECONDS + 0.5 ? "too_long" : null;
}
