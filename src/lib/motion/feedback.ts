"use client";
// Visual feedback for taps and changed values, adapted from the approved control study. State always leads:
// a value, total and accessible text change first, and these helpers only ease what is already correct.
// The latest change interrupts the previous effect on the same element; nothing queues or replays.
// Reduced motion (at load and when it changes) and a hidden page skip every effect.
import { useEffect, useLayoutEffect, useRef } from "react";

type Token = "down" | "release" | "select" | "reveal";
const MS: Record<Token, number> = { down: 70, release: 130, select: 160, reveal: 200 };
const OUT = "cubic-bezier(.2,.8,.2,1)";

class Feedback {
  private playing = new Map<Element, Animation>();
  private reduce: MediaQueryList | null = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  constructor() {
    this.reduce?.addEventListener?.("change", () => this.update());
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => this.update());
  }
  enabled() {
    return typeof document !== "undefined" && !this.reduce?.matches && !document.hidden && !document.documentElement.hasAttribute("data-still");
  }
  private update() { if (!this.enabled()) this.stop(); }
  cancel(el: Element) { const a = this.playing.get(el); if (a) { this.playing.delete(el); a.cancel(); } }
  stop() { for (const el of [...this.playing.keys()]) this.cancel(el); }
  play(el: Element | null | undefined, frames: Keyframe[], token: Token = "release") {
    if (!el) return;
    this.cancel(el);
    if (!this.enabled() || !el.isConnected || typeof (el as HTMLElement).animate !== "function") return;
    const a = (el as HTMLElement).animate(frames, { duration: MS[token], easing: OUT });
    this.playing.set(el, a);
    const tidy = () => { if (this.playing.get(el) === a) this.playing.delete(el); };
    a.onfinish = tidy;
    a.oncancel = tidy;
  }
  /** A changed numeral settles from 4 px below on an increase and 4 px above on a decrease. */
  count(el: Element | null | undefined, delta: number) {
    if (!delta) return;
    const y = delta > 0 ? 4 : -4;
    this.play(el, [{ transform: `translateY(${y}px)`, opacity: 0.78 }, { transform: "translateY(0)", opacity: 1 }]);
  }
  /** A control replaced in the same slot (Add ↔ stepper). */
  swap(el: Element | null | undefined) { this.play(el, [{ opacity: 0.62 }, { opacity: 1 }], "select"); }
  /** New local content or a committed receipt heading: one quiet arrival. */
  enter(el: Element | null | undefined) { this.play(el, [{ opacity: 0.76, transform: "translateY(4px)" }, { opacity: 1, transform: "translateY(0)" }], "reveal"); }
  /** A changed amount: a light emphasis on that figure only. */
  amount(el: Element | null | undefined) { this.play(el, [{ opacity: 0.82 }, { opacity: 1 }]); }
  /** A progress fill eases from where it visibly is to the latest fraction. */
  fill(el: HTMLElement | null | undefined, from: number, to: number) {
    if (!el || !Number.isFinite(from) || !Number.isFinite(to)) return;
    const s = (n: number) => `scaleX(${Math.max(0, Math.min(1, n))})`;
    el.style.transform = s(to);
    if (Math.abs(from - to) < 0.0001) { this.cancel(el); return; }
    this.play(el, [{ transform: s(from) }, { transform: s(to) }], "reveal");
  }
}

let one: Feedback | null = null;
/** One feedback instance for the mounted app. */
export const feedback = () => (one ??= new Feedback());

/** Eases a changed number in the direction it moved. The number itself is already correct when this runs. */
export function useCountCue<T extends Element>(value: number) {
  const ref = useRef<T>(null);
  const prev = useRef(value);
  useLayoutEffect(() => {
    const d = value - prev.current;
    prev.current = value;
    if (d) feedback().count(ref.current, d);
  }, [value]);
  return ref;
}

/** A light cue on a changed amount (a total or price). */
export function useAmountCue<T extends Element>(value: number | string) {
  const ref = useRef<T>(null);
  const prev = useRef(value);
  useLayoutEffect(() => {
    if (prev.current !== value) feedback().amount(ref.current);
    prev.current = value;
  }, [value]);
  return ref;
}

/** A quiet arrival when `key` changes to a new committed state (a receipt, a restored summary). */
export function useEnterCue<T extends Element>(key: string | number | null) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (key !== null) feedback().enter(ref.current);
  }, [key]);
  return ref;
}

/** A fill that eases from its current visible fraction to the latest one. */
export function useFillCue(fraction: number) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Read what is visible now, mid-transition included, so a reversal never jumps.
    let from = shown.current ?? fraction;
    const m = getComputedStyle(el).transform.match(/matrix\(([^,]+),/);
    if (m && shown.current !== null) from = Number(m[1]);
    feedback().fill(el, from, fraction);
    shown.current = fraction;
  }, [fraction]);
  return ref;
}
