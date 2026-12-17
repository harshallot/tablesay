"use client";
// Tap once, speak, tap Done. One mic stream per attempt, opened only after the tap, closed on every exit.
// The clip stays in memory for a retry for two minutes at most, and is never stored or logged.
import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceContext, VoiceIntent } from "./voiceIntent";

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

export function useVoiceNote({ context, onIntent }: { context: VoiceContext; onIntent: (v: VoiceIntent, doneToSummaryMs: number) => void }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [seconds, setSeconds] = useState(0);
  const attempt = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const why = useRef<"done" | "cap" | "interrupt" | "cancel">("cancel");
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
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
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
        return;
      }
      const j = (await res.json()) as { intent: VoiceIntent };
      if (mine !== attempt.current) return;
      clip.current = null;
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
    const MR = typeof window !== "undefined" ? window.MediaRecorder : undefined;
    if (!navigator.mediaDevices?.getUserMedia || !MR) {
      setProblem("unsupported");
      setPhase("failed");
      return;
    }
    setPhase("starting");
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      if (mine !== attempt.current) return;
      const n = (e as DOMException)?.name;
      setProblem(n === "NotAllowedError" || n === "SecurityError" ? "denied" : n === "NotFoundError" || n === "OverconstrainedError" ? "nomic" : n === "NotReadableError" || n === "AbortError" ? "micbusy" : "unsupported");
      setPhase("failed");
      return;
    }
    // Permission can resolve after Cancel: close that stream at once.
    if (mine !== attempt.current) {
      s.getTracks().forEach((t) => t.stop());
      return;
    }
    stream.current = s;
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
      if (mine !== attempt.current || why.current === "cancel") return;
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

  return { enabled, phase, problem, seconds, start, done, cancel, retry, sendHeld, discard: cancel, hasClip: () => !!clip.current };
}
