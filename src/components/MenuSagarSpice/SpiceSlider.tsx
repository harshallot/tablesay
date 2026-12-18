"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createSpiceArt } from "./spiceArt";
import styles from "./SpiceSlider.module.css";

export const heatLevels = ["none", "mild", "medium", "hot", "extreme"] as const;
export type SpiceLevel = (typeof heatLevels)[number];

const names: Record<SpiceLevel, string> = {
  none: "No heat", mild: "Low", medium: "Medium", hot: "High", extreme: "Extreme",
};
const colors = ["#C0391F", "#984719", "#b94a10", "#c83715", "#ab1e12"];

export type SpiceSliderProps = {
  value: SpiceLevel;
  onChange: (level: SpiceLevel) => void;
  /** Defaults to all five levels. Supply the levels this menu actually supports. */
  levels?: readonly SpiceLevel[];
  labels?: Partial<Record<SpiceLevel, string>>;
  label?: string;
  className?: string;
  disabled?: boolean;
  showReplay?: boolean;
  replayLabel?: string;
};

export default function SpiceSlider({
  value, onChange, levels = heatLevels, labels, label = "Spice level",
  className = "", disabled = false, showReplay = false, replayLabel = "Replay animation",
}: SpiceSliderProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const art = useRef<ReturnType<typeof createSpiceArt>>(null);
  const pointer = useRef<number | null>(null);
  const [active, setActive] = useState<"pointer" | "keyboard" | null>(null);
  const position = levels.indexOf(value);
  const intensity = heatLevels.indexOf(value);

  useEffect(() => {
    if (!canvas.current) return;
    const instance = createSpiceArt(canvas.current);
    art.current = instance;
    return () => { instance?.dispose(); art.current = null; };
  }, []);
  useEffect(() => { art.current?.select(intensity); }, [intensity]);

  // Keep native range dragging and vertical page scrolling intact.
  // Capture release outside the input too, including interrupted touch gestures.
  useEffect(() => {
    function close() {
      pointer.current = null;
      setActive(null);
    }
    function finish(event: PointerEvent) {
      if (event.pointerId === pointer.current) close();
    }
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
    window.addEventListener("blur", close);
    document.addEventListener("visibilitychange", close);
    return () => {
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
      window.removeEventListener("blur", close);
      document.removeEventListener("visibilitychange", close);
    };
  }, []);

  if (position < 0 || intensity < 0 || levels.length < 2 || new Set(levels).size !== levels.length) {
    throw new Error("Provide at least two distinct spice levels including the selected value.");
  }
  const percent = 100 * position / (levels.length - 1);
  const text = labels?.[value] ?? names[value];
  const css = {
    "--heat": colors[intensity],
    "--progress": percent + "%",
    "--anchor": position === 0 ? "-14px" : position === levels.length - 1 ? "calc(-100% + 14px)" : "-50%",
  } as CSSProperties;
  const replay = () => art.current?.select(intensity, true);

  return (
    <div className={styles.root + " " + className} style={css}>
      <canvas ref={canvas} width={1260} height={918} className={styles.art}
        aria-hidden="true" onClick={disabled ? undefined : replay} />
      <div className={styles.control} data-open={active !== null && !disabled} dir="ltr">
        <input className={styles.range} type="range" min={0} max={levels.length - 1}
          step={1} value={position} disabled={disabled}
          aria-label={label} aria-valuetext={text}
          onChange={(event) => {
            const next = levels[event.currentTarget.valueAsNumber];
            if (next !== undefined) onChange(next);
          }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            pointer.current = event.pointerId;
            setActive("pointer");
          }}
          onFocus={(event) => {
            if (pointer.current === null && event.currentTarget.matches(":focus-visible")) {
              setActive("keyboard");
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setActive(null);
            else if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(event.key)) {
              setActive("keyboard");
            }
          }}
          onBlur={() => { pointer.current = null; setActive(null); }}
        />
        <div className={styles.stops} aria-hidden="true">
          {levels.map((key, i) => (
            <span key={key} className={styles.dot} data-passed={i < position}
              hidden={i === position} style={{ left: 100 * i / (levels.length - 1) + "%" }} />
          ))}
          <span className={styles.tip} dir="auto">{text}</span>
          <span className={styles.tail} />
        </div>
      </div>
      {showReplay && <button type="button" className={styles.replay} onClick={replay} disabled={disabled}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>
        </svg>{replayLabel}
      </button>}
    </div>
  );
}
