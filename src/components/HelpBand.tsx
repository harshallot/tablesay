"use client";
// "Help us order": hold to talk, or type and tap. The mic is asked for only while the button is held.
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Pencil, ServingHand } from "./icons";

type Rec = {
  lang: string; interimResults: boolean; continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type State = "idle" | "starting" | "listening";

export function HelpBand({ onType, onHeard, onKuchBhi }: { onType: () => void; onHeard: (text: string) => void; onKuchBhi: () => void }) {
  const [state, setState] = useState<State>("idle");
  const [heard, setHeard] = useState("");
  const [msg, setMsg] = useState("");
  const rec = useRef<Rec | null>(null);
  const held = useRef(false);
  const cancelled = useRef(false);
  const text = useRef("");

  const cancel = useCallback(() => {
    held.current = false;
    cancelled.current = true;
    text.current = "";
    rec.current?.abort();
    rec.current = null;
    setState("idle");
    setHeard("");
  }, []);

  // No background listening: anything that takes focus away ends it.
  useEffect(() => {
    const off = () => held.current || rec.current ? cancel() : undefined;
    window.addEventListener("blur", off);
    document.addEventListener("visibilitychange", off);
    return () => {
      window.removeEventListener("blur", off);
      document.removeEventListener("visibilitychange", off);
      rec.current?.abort();
    };
  }, [cancel]);

  const start = () => {
    if (held.current) return;
    const W = window as unknown as Record<string, new () => Rec>;
    const Ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!Ctor) {
      setMsg("Voice isn't available in this browser. You can type or tap instead.");
      return;
    }
    held.current = true;
    cancelled.current = false;
    text.current = "";
    setMsg("");
    setHeard("");
    setState("starting");
    const r = new Ctor();
    r.lang = "en-IN";
    r.interimResults = true;
    r.continuous = true;
    r.onstart = () => {
      // Permission may resolve after the finger has lifted: never listen then.
      if (!held.current) {
        cancelled.current = true;
        r.abort();
        return;
      }
      setState("listening");
    };
    r.onresult = (e) => {
      text.current = Array.from(e.results).map((x) => x[0].transcript).join(" ").trim();
      setHeard(text.current);
    };
    r.onerror = (e) => {
      cancelled.current = true;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") setMsg("The mic is off for this site. You can type or tap instead.");
      else if (e.error === "no-speech") setMsg("I didn't catch that. Hold the button while you speak.");
      else if (e.error !== "aborted") setMsg("Voice didn't work just now. You can type or tap instead.");
    };
    r.onend = () => {
      rec.current = null;
      held.current = false;
      setState("idle");
      const said = text.current;
      text.current = "";
      setHeard("");
      if (!cancelled.current && said) onHeard(said);
    };
    rec.current = r;
    try {
      r.start();
    } catch {
      cancel();
      setMsg("Voice didn't work just now. You can type or tap instead.");
    }
  };

  const release = () => {
    if (!held.current && !rec.current) return;
    held.current = false;
    if (state === "listening") rec.current?.stop(); // ends and delivers what was said
    else cancel(); // released before the mic opened: nothing starts
  };

  return (
    <section className="help" aria-labelledby="help-title">
      <div className="help-grid">
        <div>
          <h1 id="help-title">Help us order</h1>
          <p>Tell us who&apos;s eating and what you&apos;re in the mood for.</p>
          <p className="example">“Six of us, two veg. Starters first.”</p>
        </div>
        <ServingHand className="help-art" />
      </div>
      <div className="help-actions">
        <button
          className={`btn-talk ${state !== "idle" ? "on" : ""}`}
          aria-pressed={state === "listening"}
          onPointerDown={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
            start();
          }}
          onPointerUp={release}
          onPointerCancel={cancel}
          onLostPointerCapture={() => held.current && release()}
          onKeyDown={(e) => {
            if ((e.key === " " || e.key === "Enter") && !e.repeat) {
              e.preventDefault();
              start();
            } else if (e.key === "Escape") cancel();
          }}
          onKeyUp={(e) => (e.key === " " || e.key === "Enter") && release()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <Mic /> {state === "listening" ? "Listening…" : state === "starting" ? "Opening mic…" : "Hold to talk"}
        </button>
        <button className="btn-type" onClick={onType}>
          <Pencil /> Type or tap
        </button>
      </div>
      <div className="help-foot">
        <span className="listening" aria-live="polite">{heard || msg}</span>
        <button className="kuch" onClick={onKuchBhi}>Kuch bhi?</button>
      </div>
    </section>
  );
}
