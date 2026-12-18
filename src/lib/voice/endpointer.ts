// Decides when a spoken request has finished, from the mic level alone. Pure and clock-free: the caller
// feeds one level (RMS, 0 to 1) with its timestamp per animation frame. Nothing here records or sends audio.
//
// - The noise floor adapts while nobody is speaking, so a quiet room and a busy one get different thresholds.
// - Speech has started only after the level stays above the start threshold for `onsetMs` (a cough or a
//   clatter is shorter than that).
// - After speech, `quietMs` below the stop threshold ends the request. 1,200 ms by default; try 900 and 1,600.
// - With no clear start after `noOnsetMs`, the attempt ends with nothing to send.
// - In a room too loud to tell speech from noise, it never ends on its own: the diner taps Done.

export interface EndpointConfig {
  quietMs: number;
  noOnsetMs: number;
  onsetMs: number;
  calibrateMs: number;
  startRatio: number;
  stopRatio: number;
  minStart: number;
  noisyFloor: number;
}

export const DEFAULT_ENDPOINT: EndpointConfig = {
  quietMs: 1200,
  noOnsetMs: 6000,
  onsetMs: 160,
  calibrateMs: 250,
  startRatio: 3,
  stopRatio: 1.8,
  minStart: 0.02,
  noisyFloor: 0.09,
};

export type EndState = "calibrating" | "waiting" | "speaking" | "pausing" | "ended" | "no-speech";

export interface EndpointFrame {
  state: EndState;
  /** 0 while speaking, rising to 1 as the pause reaches `quietMs`. For the "finishing" visual only. */
  pause01: number;
  /** Too loud to end automatically: the diner taps Done. */
  noisy: boolean;
  floor: number;
}

export function createEndpointer(cfg: Partial<EndpointConfig> = {}) {
  const c = { ...DEFAULT_ENDPOINT, ...cfg };
  let t0: number | null = null;
  let floor = 0;
  let calSum = 0;
  let calN = 0;
  let state: EndState = "calibrating";
  let aboveSince: number | null = null;
  let quietSince: number | null = null;
  let noisy = false;

  const start = () => Math.max(c.minStart, floor * c.startRatio);
  const stop = () => Math.max(c.minStart * 0.7, floor * c.stopRatio);

  function feed(rms: number, t: number): EndpointFrame {
    const level = Number.isFinite(rms) && rms > 0 ? Math.min(1, rms) : 0;
    if (t0 === null) t0 = t;
    const age = t - t0;
    let pause01 = 0;

    if (state === "ended" || state === "no-speech") return { state, pause01: state === "ended" ? 1 : 0, noisy, floor };

    if (state === "calibrating") {
      calSum += level;
      calN++;
      if (age >= c.calibrateMs) {
        floor = calSum / calN;
        noisy = floor >= c.noisyFloor;
        state = "waiting";
      }
      return { state, pause01, noisy, floor };
    }

    if (state === "waiting") {
      if (level > start()) {
        aboveSince ??= t;
        if (t - aboveSince >= c.onsetMs) {
          state = "speaking";
          quietSince = null;
        }
      } else {
        aboveSince = null;
        floor = floor * 0.95 + level * 0.05; // only learn the room while nobody is speaking
        if (!noisy && floor >= c.noisyFloor) noisy = true;
        if (!noisy && age >= c.noOnsetMs) state = "no-speech";
      }
      return { state, pause01, noisy, floor };
    }

    // speaking or pausing
    if (level >= stop()) {
      state = "speaking";
      quietSince = null;
    } else {
      quietSince ??= t;
      state = "pausing";
      pause01 = Math.min(1, (t - quietSince) / c.quietMs);
      if (!noisy && t - quietSince >= c.quietMs) {
        state = "ended";
        pause01 = 1;
      }
    }
    return { state, pause01: noisy ? 0 : pause01, noisy, floor };
  }

  return { feed, config: c };
}

/** RMS of 8-bit time-domain samples from an AnalyserNode (128 is silence). */
export function rmsFromBytes(buf: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return buf.length ? Math.sqrt(sum / buf.length) : 0;
}
