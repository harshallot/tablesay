"use client";
// Tap to speak, tap Done to send. One mic stream per attempt, opened after the tap and closed on every exit.
// The clip becomes a 16 kHz WAV in memory and is never stored or logged. Capped at 30 seconds.
import { useCallback, useEffect, useRef, useState } from "react";

const TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
export type RecState = "idle" | "starting" | "recording" | "converting" | "denied" | "unsupported" | "empty";

export function useRecorder(onWav: (wav: Blob) => void) {
  const [state, setState] = useState<RecState>("idle");
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopAll = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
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
  return { state, seconds, start, stop, cancel };
}
