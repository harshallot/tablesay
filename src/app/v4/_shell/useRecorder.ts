"use client";
// Tap to speak, tap Done to send. One mic stream per attempt, opened after the tap and closed on every exit.
// The clip becomes a 16 kHz WAV in memory and is never stored or logged. Capped at 30 seconds.
import { useCallback, useEffect, useRef, useState } from "react";
import { rmsFromBytes } from "@/lib/voice/endpointer";

const TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
export type RecState = "idle" | "starting" | "recording" | "converting" | "denied" | "unsupported" | "empty";

/** Pad ink energy from a mic RMS frame, as src/components/Pad.tsx has always scaled it.
 *  No level available (no analyser, no frames yet) falls back to a fixed 0.6. */
export function padEnergy(rms: number | null): number {
  return rms === null ? 0.6 : Math.max(0, Math.min(1, (rms - 0.008) * 9));
}

export function useRecorder(onWav: (wav: Blob) => void) {
  const [state, setState] = useState<RecState>("idle");
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const levelSubs = useRef(new Set<(rms01: number) => void>());
  const audio = useRef<AudioContext | null>(null);
  const levelRaf = useRef<number | null>(null);
  /** Level frames (RMS, 0 to 1) from the recorder's own stream, for the pad's ink.
   *  Visuals only: subscribing never starts capture or sends data (same feed Pad.tsx used). */
  const subscribeLevel = useCallback((f: (rms01: number) => void) => {
    levelSubs.current.add(f);
    return () => void levelSubs.current.delete(f);
  }, []);
  const stopAll = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (levelRaf.current !== null) cancelAnimationFrame(levelRaf.current);
    levelRaf.current = null;
    levelSubs.current.forEach((f) => f(0));
    void audio.current?.close().catch(() => {});
    audio.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => stopAll, []);

  const start = useCallback(async () => {
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return setState("unsupported");
    setState("starting");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      stopAll();
      return setState("denied");
    }
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = async () => {
      stopAll();
      setState("converting");
      try {
        const { toWav16k, isSilent } = await import("@/lib/wav");
        const w = await toWav16k(new Blob(parts, { type: r.mimeType }));
        if (isSilent(w)) return setState("empty");
        setState("idle");
        onWav(w.wav);
      } catch {
        setState("unsupported");
      }
    };
    rec.current = r;
    // The pad's ink follows this same stream through an analyser, never to the speakers.
    try {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream.current).connect(analyser);
      audio.current = ctx;
      const buf = new Uint8Array(analyser.fftSize);
      const frame = () => {
        if (rec.current?.state !== "recording") return;
        analyser.getByteTimeDomainData(buf);
        const rms = rmsFromBytes(buf);
        levelSubs.current.forEach((f) => f(rms));
        levelRaf.current = requestAnimationFrame(frame);
      };
      levelRaf.current = requestAnimationFrame(frame);
    } catch {
      audio.current = null; // no analyser: subscribers get no frames and the pad falls back
    }
    r.start();
    setSeconds(0);
    setState("recording");
    const t0 = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSeconds(s);
      if (s >= 30) rec.current?.state === "recording" && rec.current.stop();
    }, 250);
  }, [onWav]);

  const stop = useCallback(() => rec.current?.state === "recording" && rec.current.stop(), []);
  const cancel = useCallback(() => {
    if (rec.current?.state === "recording") {
      rec.current.onstop = () => stopAll();
      rec.current.stop();
    }
    stopAll();
    setState("idle");
  }, []);
  return { state, seconds, start, stop, cancel, subscribeLevel };
}
