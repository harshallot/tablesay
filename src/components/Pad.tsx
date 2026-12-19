"use client";
// The waiter's pad on the home: the only decorative animation in the app. It drifts while idle, flips its
// cover and writes while the mic hears speech, lifts the pen in pauses, and tears the written sheet away
// when the note is sent. The ink follows the real microphone level from the same stream as the recorder;
// with no level there is no ink. It never starts, delays or gates recording or a reply.
import { useEffect, useRef } from "react";
import { createMenuSagarPad } from "@/lib/pad/notepad";

export type PadPhase = "idle" | "listen" | "exit";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function Pad({ phase, subscribe, onTap }: {
  phase: PadPhase;
  /** The recorder's own level feed (RMS 0–1). */
  subscribe: (f: (rms01: number) => void) => () => void;
  onTap?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pad = useRef<ReturnType<typeof createMenuSagarPad> | null>(null);
  const energy = useRef(0);
  const phaseRef = useRef(phase);
  const since = useRef(0);
  const listened = useRef(0);
  const kick = useRef<() => void>(() => {});

  // The latest mic level, smoothed only by the pad's own writing code.
  useEffect(() => subscribe((rms) => { energy.current = Math.max(0, Math.min(1, (rms - 0.008) * 9)); }), [subscribe]);

  useEffect(() => {
    if (phaseRef.current === "listen" && phase === "exit") listened.current = (performance.now() - since.current) / 1000;
    if (phase === "listen" && phaseRef.current !== "listen") pad.current?.reset();
    phaseRef.current = phase;
    since.current = performance.now();
    // A new phase wakes the loop if it had settled (the exit holds its last frame).
    kick.current();
  }, [phase]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    pad.current ??= createMenuSagarPad();
    const p = pad.current;
    let raf = 0;
    let last = performance.now();
    let visible = true;
    let lastPaint = "";
    const paint = (svg: string) => { if (svg !== lastPaint) { el.innerHTML = svg; lastPaint = svg; } };
    const still = () => paint(p.idle(0));
    const frame = (now: number) => {
      raf = 0;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const t = (now - since.current) / 1000;
      const ph = phaseRef.current;
      if (ph === "idle") paint(p.idle(now / 1000));
      else if (ph === "listen") paint(p.listen(t, dt, energy.current));
      else paint(p.exit(Math.max(0.63, listened.current), Math.min(0.8, t)));
      // The exit runs once and then holds; idle and listening keep going while the pad is on screen.
      if (!(ph === "exit" && t > 0.8)) schedule();
    };
    const schedule = () => {
      if (raf || !visible || document.hidden || reduced()) return;
      raf = requestAnimationFrame(frame);
    };
    const restart = () => {
      if (reduced()) { cancelAnimationFrame(raf); raf = 0; still(); return; }
      last = performance.now();
      schedule();
    };
    kick.current = restart;
    still();
    schedule();
    const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) restart(); }) : null;
    io?.observe(el);
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    mq?.addEventListener?.("change", restart);
    document.addEventListener("visibilitychange", restart);
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      mq?.removeEventListener?.("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, []);

  return <div className={`pad pad-${phase}`} ref={host} aria-hidden="true" onClick={phase === "idle" ? onTap : undefined} />;
}
