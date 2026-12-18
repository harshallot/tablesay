"use client";
// Tap once and speak. A pause after speech ends the note (Done still works, and is the only way in a loud
// room). One mic stream per attempt, opened only after the tap, closed on every exit. The same stream feeds
// the recorder and a level meter; the meter is for visuals and endpointing only and never sends anything.
// The clip stays in memory for a retry for two minutes at most, and is never stored or logged.
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceContext, VoiceIntent } from "./voiceIntent";
import { beginFlow, mark } from "./telemetry";
import { createEndpointer, rmsFromBytes, type EndpointConfig } from "./voice/endpointer";

/** The handoff's capture states, for the view and the motion work. */
export type CaptureState =
  | "idle" | "requesting" | "listening" | "speaking" | "pausing" | "finishing" | "processing"
  | "ready" | "needs-clarification" | "needs-review" | "no-speech" | "unavailable" | "error" | "cancelled";
export type Listen = "waiting" | "speaking" | "pausing";

/** Tunable without a code change: NEXT_PUBLIC_VOICE_QUIET_MS (try 900, 1200, 1600). */
const QUIET_MS = Number(process.env.NEXT_PUBLIC_VOICE_QUIET_MS) || 1200;

export type Phase = "ready" | "starting" | "recording" | "held" | "sending" | "empty" | "failed";
export type Problem =
  | "denied" | "nomic" | "micbusy" | "unsupported" | "convert" | "offline" | "timeout" | "quota" | "rate" | "off" | "unreadable";

export const CAP_S = 30;
export const WARN_S = 25;
const KEEP_MS = 120_000;

const MESSAGES: Record<Problem, string> = {
  denied: "The mic is blocked for this site. Allow it in your browser's site settings, or type instead.",
  nomic: "No microphone was found. You can type instead.",
  micbusy: "Another app is using the mic. Close it and try again, or type instead.",
  unsupported: "This browser can't record a voice note. You can type instead.",
  convert: "This browser couldn't prepare the clip. You can type instead.",
  offline: "You're offline. Retry once you're back, or type instead.",
  timeout: "Couldn't read that note in time.",
  quota: "Voice notes are busy right now. Try again in a minute, or type instead.",
  rate: "That's a few notes in a row. Wait a minute, or type instead.",
  off: "Voice notes are off right now. You can type instead.",
  unreadable: "Couldn't read that note.",
};
export const problemText = (p: Problem | null) => (p ? MESSAGES[p] : "");
/** Problems a resend of the same clip could fix. */
export const canRetry = (p: Problem | null) => p === "offline" || p === "timeout" || p === "quota" || p === "unreadable";

const TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];

export function useVoiceNote({ context, onIntent, endpoint }: { context: VoiceContext; onIntent: (v: VoiceIntent, doneToSummaryMs: number) => void; endpoint?: Partial<EndpointConfig> }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [listen, setListen] = useState<Listen>("waiting");
  const [pause01, setPause01] = useState(0);
  const [noisy, setNoisy] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const raf = useRef<number | null>(null);
  const levelSubs = useRef(new Set<(rms01: number) => void>());
  const cfg = useRef(endpoint);
  cfg.current = endpoint;
  const [problem, setProblem] = useState<Problem | null>(null);
  const [seconds, setSeconds] = useState(0);
  const attempt = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const why = useRef<"done" | "cap" | "interrupt" | "cancel" | "nospeech">("cancel");
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const clip = useRef<{ wav: Blob | null; raw: Blob; until: number } | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const doneAt = useRef(0);
  const cb = useRef(onIntent);
  cb.current = onIntent;

  useEffect(() => {
    let live = true;
    fetch("/api/voice-intent", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((j: { enabled?: boolean }) => live && setEnabled(!!j.enabled))
      .catch(() => live && setEnabled(false));
    return () => { live = false; };
  }, []);

  const closeMic = useCallback(() => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
    if (raf.current !== null) cancelAnimationFrame(raf.current);
    raf.current = null;
    levelSubs.current.forEach((f) => f(0));
    void audio.current?.close().catch(() => {});
    audio.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  /** Level frames (RMS, 0 to 1) for the meter. Visuals only: it can never start capture or send data. */
  const subscribeLevel = useCallback((f: (rms01: number) => void) => {
    levelSubs.current.add(f);
    return () => void levelSubs.current.delete(f);
  }, []);

  const forget = useCallback(() => { clip.current = null; }, []);

  const send = useCallback(async (mine: number) => {
    const c = clip.current;
    if (!c || Date.now() > c.until) {
      clip.current = null;
      setPhase("ready");
      return;
    }
    setPhase("sending");
    setProblem(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setProblem("offline");
      setPhase("failed");
      return;
    }
    if (!c.wav) {
      try {
        const { toWav16k, isSilent } = await import("./wav");
        const w = await toWav16k(c.raw);
        if (mine !== attempt.current) return;
        if (isSilent(w)) {
          clip.current = null;
          setPhase("empty");
          return;
        }
        c.wav = w.wav;
        mark("audio-finalised");
      } catch {
        if (mine !== attempt.current) return;
        clip.current = null;
        setProblem("convert");
        setPhase("failed");
        return;
      }
    }
    const ctrl = new AbortController();
    inflight.current = ctrl;
    try {
      const res = await fetch("/api/voice-intent", {
        method: "POST",
        headers: { "content-type": "audio/wav", "x-voice-context": context },
        body: c.wav,
        signal: ctrl.signal,
      });
      if (mine !== attempt.current) return;
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        const map: Record<string, Problem> = { off: "off", busy: "rate", rate: "rate", quota: "quota", timeout: "timeout", format: "convert", too_big: "convert", empty: "unreadable" };
        const p = map[j.error ?? ""] ?? "unreadable";
        if (p === "off") setEnabled(false);
        if (!canRetry(p)) clip.current = null;
        setProblem(p);
        setPhase("failed");
        mark("failed", p);
        return;
      }
      const j = (await res.json()) as { intent: VoiceIntent };
      if (mine !== attempt.current) return;
      clip.current = null;
      mark("extraction", j.intent.status);
      if (j.intent.status !== "ok") {
        setPhase("empty");
        return;
      }
      setPhase("ready");
      cb.current(j.intent, Math.round(performance.now() - doneAt.current));
    } catch {
      if (mine !== attempt.current || ctrl.signal.aborted) return;
      setProblem(navigator.onLine === false ? "offline" : "timeout");
      setPhase("failed");
    } finally {
      if (inflight.current === ctrl) inflight.current = null;
    }
  }, [context]);

  const cancel = useCallback(() => {
    attempt.current++;
    why.current = "cancel";
    inflight.current?.abort();
    inflight.current = null;
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
    rec.current = null;
    closeMic();
    forget();
    setProblem(null);
    setSeconds(0);
    setPhase("ready");
  }, [closeMic, forget]);

  const start = useCallback(async () => {
    if (phase === "starting" || phase === "recording" || phase === "sending") return;
    const mine = ++attempt.current;
    forget();
    setProblem(null);
    setSeconds(0);
    setListen("waiting");
    setPause01(0);
    setNoisy(false);
    // iOS Safari only lets audio start inside the tap, so the meter's context is made before the mic prompt.
    let ctx: AudioContext | null = null;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        ctx = new AC();
        void ctx.resume().catch(() => {});
      }
    } catch {
      ctx = null; // no meter: the note still works with Done
    }
    const MR = typeof window !== "undefined" ? window.MediaRecorder : undefined;
    if (!navigator.mediaDevices?.getUserMedia || !MR) {
      setProblem("unsupported");
      setPhase("failed");
      return;
    }
    setPhase("starting");
    beginFlow("voice");
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      void ctx?.close().catch(() => {});
      if (mine !== attempt.current) return;
      const n = (e as DOMException)?.name;
      setProblem(n === "NotAllowedError" || n === "SecurityError" ? "denied" : n === "NotFoundError" || n === "OverconstrainedError" ? "nomic" : n === "NotReadableError" || n === "AbortError" ? "micbusy" : "unsupported");
      setPhase("failed");
      return;
    }
    mark("permission");
    // Permission can resolve after Cancel: close that stream at once.
    if (mine !== attempt.current) {
      s.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
      return;
    }
    stream.current = s;
    audio.current = ctx;
    let analyser: AnalyserNode | null = null;
    try {
      if (ctx) {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(s).connect(analyser); // not to the speakers
      }
    } catch {
      analyser = null;
    }
    const type = TYPES.find((t) => MR.isTypeSupported?.(t));
    let r: MediaRecorder;
    try {
      r = type ? new MR(s, { mimeType: type }) : new MR(s);
    } catch {
      closeMic();
      setProblem("unsupported");
      setPhase("failed");
      return;
    }
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    r.onstart = () => {
      if (mine !== attempt.current) return;
      const t0 = performance.now();
      setPhase("recording");
      mark("capture-start");
      let heard = false;
      if (analyser) {
        const buf = new Uint8Array(analyser.fftSize);
        const ep = createEndpointer({ quietMs: QUIET_MS, ...cfg.current });
        let shownPause = 0;
        let shownState = "waiting";
        const frame = () => {
          if (mine !== attempt.current || rec.current?.state !== "recording") return;
          analyser!.getByteTimeDomainData(buf);
          const rms = rmsFromBytes(buf);
          levelSubs.current.forEach((f) => f(rms));
          const f = ep.feed(rms, performance.now());
          if (f.noisy) setNoisy(true);
          const st = f.state === "pausing" ? "pausing" : f.state === "speaking" ? "speaking" : "waiting";
          if (st !== shownState) setListen((shownState = st) as Listen);
          if (!heard && st === "speaking") {
            heard = true;
            mark("first-signal");
          }
          if (Math.abs(f.pause01 - shownPause) >= 0.05 || (f.pause01 === 0) !== (shownPause === 0)) setPause01((shownPause = f.pause01));
          if (f.state === "ended") return doneRef.current();
          if (f.state === "no-speech") {
            why.current = "nospeech";
            rec.current?.stop();
            return;
          }
          raf.current = requestAnimationFrame(frame);
        };
        raf.current = requestAnimationFrame(frame);
      }
      tick.current = setInterval(() => {
        const sec = Math.floor((performance.now() - t0) / 1000);
        setSeconds(sec);
        if (sec >= CAP_S && rec.current?.state === "recording") {
          why.current = "cap";
          rec.current.stop();
        }
      }, 250);
    };
    r.onerror = () => {
      if (mine !== attempt.current) return;
      why.current = "interrupt";
      if (r.state !== "inactive") r.stop();
    };
    r.onstop = () => {
      closeMic();
      rec.current = null;
      mark("stop", why.current);
      if (mine !== attempt.current || why.current === "cancel") return;
      if (why.current === "nospeech") {
        setPhase("empty"); // nothing clear was said: nothing is uploaded
        return;
      }
      const raw = new Blob(chunks, { type: r.mimeType || type || "audio/webm" });
      if (raw.size === 0) {
        setPhase("empty");
        return;
      }
      clip.current = { wav: null, raw, until: Date.now() + KEEP_MS };
      if (why.current === "done") void send(mine);
      else setPhase("held"); // cap or interruption: ask before sending
    };
    rec.current = r;
    why.current = "interrupt";
    try {
      r.start();
    } catch {
      closeMic();
      setProblem("unsupported");
      setPhase("failed");
    }
  }, [phase, closeMic, forget, send]);

  const done = useCallback(() => {
    const r = rec.current;
    if (!r || r.state !== "recording" || why.current === "done") return;
    why.current = "done";
    doneAt.current = performance.now();
    setPhase("sending");
    r.stop();
  }, []);

  const doneRef = useRef(done);
  doneRef.current = done;

  const sendHeld = useCallback(() => {
    if (phase !== "held") return;
    doneAt.current = performance.now();
    void send(attempt.current);
  }, [phase, send]);

  const retry = useCallback(() => {
    if (!clip.current || !canRetry(problem)) return;
    doneAt.current = performance.now();
    void send(attempt.current);
  }, [problem, send]);

  // Backgrounding mid-capture stops the mic and asks before sending; leaving the page discards everything.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden" && rec.current?.state === "recording") {
        why.current = "interrupt";
        rec.current.stop();
      }
    };
    const leave = () => cancel();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
    };
  }, [cancel]);
  useEffect(() => () => {
    attempt.current++;
    why.current = "cancel";
    inflight.current?.abort();
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
    stream.current?.getTracks().forEach((t) => t.stop());
    clip.current = null;
  }, []);

  // Release a held clip once it expires.
  useEffect(() => {
    if (phase !== "held" && phase !== "failed") return;
    const t = setTimeout(() => {
      if (clip.current && Date.now() > clip.current.until) {
        clip.current = null;
        setPhase("ready");
        setProblem(null);
      }
    }, KEEP_MS + 500);
    return () => clearTimeout(t);
  }, [phase]);

  const capture: CaptureState =
    phase === "starting" ? "requesting"
    : phase === "recording" ? (listen === "waiting" ? "listening" : listen === "speaking" ? "speaking" : pause01 >= 0.98 ? "finishing" : "pausing")
    : phase === "sending" ? "processing"
    : phase === "held" ? "needs-review"
    : phase === "empty" ? "no-speech"
    : phase === "failed" ? (problem === "off" || problem === "unsupported" || problem === "denied" || problem === "nomic" ? "unavailable" : "error")
    : enabled === false ? "unavailable" : "idle";

  return { enabled, phase, capture, listen, pause01, noisy, subscribeLevel, problem, seconds, start, done, cancel, retry, sendHeld, discard: cancel, hasClip: () => !!clip.current };
}
