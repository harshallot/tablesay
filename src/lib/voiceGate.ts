// Server-side switch and best-effort limits for voice notes. One server instance each; they stop a stuck
// client or a loop, not a determined abuser.
export const VOICE_MAX_BYTES = 2 * 1024 * 1024;
const PER_MINUTE = 6;
const PER_HOUR = 40;
const MAX_ACTIVE = 4;
const SITE_PER_MINUTE = 30; // all phones together, to keep a free-tier key inside its quota

const on = (v: string | undefined) => /^(1|true|on|yes)$/i.test(v ?? "");
export const voiceEnabled = () => on(process.env.MENU_SAGAR_VOICE_ENABLED) && !!process.env.GEMINI_API_KEY;
/** Names of the settings that keep voice off, for the setup check. Never a value. */
export const voiceMissing = () => [
  ...(on(process.env.MENU_SAGAR_VOICE_ENABLED) ? [] : ["MENU_SAGAR_VOICE_ENABLED"]),
  ...(process.env.GEMINI_API_KEY ? [] : ["GEMINI_API_KEY"]),
];

const hits = new Map<string, number[]>();
const busy = new Set<string>();
let site: number[] = [];
let active = 0;

export function __resetVoiceLimits() {
  hits.clear();
  busy.clear();
  site = [];
  active = 0;
}

/** Takes a slot for this client, or says why not. Call the returned release when done. */
export function takeSlot(key: string, now = Date.now()): { release: () => void } | "busy" | "rate" {
  if (busy.has(key) || active >= MAX_ACTIVE) return "busy";
  const list = (hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
  hits.set(key, list);
  site = site.filter((t) => now - t < 60_000);
  if (list.length >= PER_HOUR || list.filter((t) => now - t < 60_000).length >= PER_MINUTE || site.length >= SITE_PER_MINUTE) return "rate";
  list.push(now);
  site.push(now);
  if (hits.size > 5000) hits.delete(hits.keys().next().value as string);
  busy.add(key);
  active++;
  let done = false;
  return {
    release: () => {
      if (done) return;
      done = true;
      busy.delete(key);
      active--;
    },
  };
}
