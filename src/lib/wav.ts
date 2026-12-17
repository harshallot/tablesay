// Loaded only after someone taps Done. Decodes whatever this browser recorded (Safari MP4/AAC, Chrome WebM/Opus,
// Firefox Ogg) with its own Web Audio decoder and re-encodes 16 kHz mono PCM16 WAV, which Gemini reads everywhere.
const RATE = 16_000;

export interface Wav { wav: Blob; peak: number; seconds: number }

type Ctor = typeof OfflineAudioContext;

export async function toWav16k(clip: Blob): Promise<Wav> {
  const W = globalThis as unknown as { OfflineAudioContext?: Ctor; webkitOfflineAudioContext?: Ctor };
  const Offline = W.OfflineAudioContext ?? W.webkitOfflineAudioContext;
  if (!Offline) throw new Error("no-decoder");
  const data = await clip.arrayBuffer();
  // decodeAudioData resamples to the context's rate. Older Safari only has the callback form.
  const ctx = new Offline(1, RATE, RATE);
  const decoded: AudioBuffer = await new Promise((resolve, reject) => {
    const p = ctx.decodeAudioData(data, resolve, reject);
    if (p && typeof (p as Promise<AudioBuffer>).then === "function") (p as Promise<AudioBuffer>).then(resolve, reject);
  });
  const mono = mixDown(decoded);
  return { wav: encodeWav(mono, decoded.sampleRate), peak: peakOf(mono), seconds: mono.length / decoded.sampleRate };
}

function mixDown(b: AudioBuffer): Float32Array {
  if (b.numberOfChannels === 1) return b.getChannelData(0);
  const out = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const ch = b.getChannelData(c);
    for (let i = 0; i < ch.length; i++) out[i] += ch[i] / b.numberOfChannels;
  }
  return out;
}

export function peakOf(s: Float32Array): number {
  let m = 0;
  for (let i = 0; i < s.length; i++) {
    const v = Math.abs(s[i]);
    if (v > m) m = v;
  }
  return m;
}

export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

/** True when a decoded clip is too quiet or short to hold words, so nothing is uploaded. */
export const isSilent = (w: Pick<Wav, "peak" | "seconds">) => w.seconds < 0.4 || w.peak < 0.01;
