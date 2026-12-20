// Makes the speech clips for the phase 4 sessions that are also run spoken: espeak-ng synthetic speech (not a
// person), 8 kHz mono 16-bit WAV, base64, keyed "<session>:<step>". Run: npx tsx scripts/eval-audio-sessions.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SESSIONS } from "../src/lib/meal/turn/eval/sessions";

const dir = mkdtempSync(join(tmpdir(), "tablesay-sessions-"));
const voices = ["en-gb", "en-us", "en-gb-x-rp"];
const out: Record<string, string> = {};
let i = 0;
for (const s of SESSIONS.filter((x) => x.voice))
  s.steps.forEach((step, n) => {
    if (!("say" in step)) return;
    const raw = join(dir, `${s.key}-${n}.raw.wav`);
    const fin = join(dir, `${s.key}-${n}.wav`);
    execFileSync("espeak-ng", ["-v", voices[i++ % voices.length], "-s", "150", "-w", raw, step.say.replace(/’/g, "'")]);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-ar", "8000", "-ac", "1", "-sample_fmt", "s16", fin]);
    out[`${s.key}:${n}`] = readFileSync(fin).toString("base64");
  });
writeFileSync("src/lib/meal/turn/eval/audio/sessions.json", JSON.stringify(out));
console.log(Object.keys(out).length, "clips");
