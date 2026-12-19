"use client";
// The one quantity control for proposals, review and protein sides. Every tap changes the value at once;
// the press tint and the settling numeral are visual only. Add and the stepper share one reserved slot,
// so a fast second tap lands on the control the diner expects.
import { useLayoutEffect, useRef } from "react";
import { feedback, useCountCue } from "@/lib/motion/feedback";

export function Qty({ value, onChange, label, min = 0, max = 20, addLabel = "Choose", unit }: {
  value: number;
  onChange: (next: number) => void;
  /** The dish or item, for the accessible names. */
  label: string;
  min?: number;
  max?: number;
  /** Shown at zero when min is 0: the stepper replaces it in the same slot. */
  addLabel?: string | null;
  unit?: string;
}) {
  const num = useCountCue<HTMLSpanElement>(value);
  const slot = useRef<HTMLSpanElement>(null);
  const showAdd = addLabel !== null && value <= 0 && min === 0;
  const was = useRef(showAdd);
  useLayoutEffect(() => {
    if (was.current !== showAdd) feedback().swap(slot.current?.firstElementChild);
    was.current = showAdd;
  }, [showAdd]);
  const step = (d: number) => {
    const next = Math.max(min, Math.min(max, value + d));
    if (next !== value) onChange(next);
  };
  return (
    <span className="qty-slot" ref={slot}>
      {showAdd ? (
        <button type="button" className="qty-pick" onClick={() => onChange(Math.max(1, min))} aria-label={`${addLabel} ${label}`}>
          <span className="ms-glyph" aria-hidden="true">+</span> {addLabel}
        </button>
      ) : (
        <span className="stepper" role="group" aria-label={label}>
          <button type="button" aria-label={`One less ${label}`} disabled={value <= min} onClick={() => step(-1)}><span className="ms-glyph" aria-hidden="true">−</span></button>
          <span className="num" ref={num} aria-live="polite" aria-atomic="true">{value}{unit ? ` ${unit}` : ""}</span>
          <button type="button" aria-label={`One more ${label}`} disabled={value >= max} onClick={() => step(1)}><span className="ms-glyph" aria-hidden="true">+</span></button>
        </span>
      )}
    </span>
  );
}
