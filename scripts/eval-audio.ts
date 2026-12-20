// Makes the speech clips for the stage A evaluation with espeak-ng (synthetic speech, not a person), as 8 kHz mono
// 16-bit WAV, base64 in one JSON file per group under src/lib/meal/turn/eval/audio/. Run: npx tsx scripts/eval-audio.ts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CASES } from "../src/lib/meal/turn/eval/corpus";

const dir = mkdtempSync(join(tmpdir(), "tablesay-audio-"));
const out: Record<string, Record<string, string>> = {};
const voices = ["en-gb", "en-us", "en-gb-x-rp"];
let i = 0;

function wav(text: string, file: string) {
  const raw = join(dir, `${file}.raw.wav`);
  const fin = join(dir, `${file}.wav`);
  const voice = voices[i++ % voices.length];
  execFileSync("espeak-ng", ["-v", voice, "-s", "150", "-w", raw, text]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-ar", "8000", "-ac", "1", "-sample_fmt", "s16", fin]);
  return fin;
}

for (const c of CASES.filter((x) => x.voice)) {
  let file: string;
  if (c.key === "voice-silence") {
    file = join(dir, "silence.wav");
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono", "-t", "1.5", "-sample_fmt", "s16", file]);
  } else if (c.key === "canvas-s4-noisy") {
    const a = wav("We're four", "s4a");
    const b = wav("something with paneer", "s4b");
    file = join(dir, "s4.wav");
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", a, "-f", "lavfi", "-t", "1.2", "-i", "anoisesrc=r=8000:a=0.6:c=pink", "-i", b, "-filter_complex", "[0:a][1:a][2:a]concat=n=3:v=0:a=1", "-ar", "8000", "-ac", "1", "-sample_fmt", "s16", file]);
  } else file = wav(c.text.replace(/’/g, "'"), c.key);
  (out[c.group] ??= {})[c.key] = readFileSync(file).toString("base64");
}
for (const [g, clips] of Object.entries(out)) writeFileSync(`src/lib/meal/turn/eval/audio/${g}.json`, JSON.stringify(clips));
console.log(Object.fromEntries(Object.entries(out).map(([g, c]) => [g, Object.keys(c).length])));
