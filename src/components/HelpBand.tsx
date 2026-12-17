"use client";
// "Help us order": tap once, speak, tap Done. Or type and tap. The mic opens only after a tap.
import { useEffect, useRef, useState } from "react";
import { CAP_S, WARN_S, canRetry, problemText, useVoiceNote } from "@/lib/useVoiceNote";
import { startFresh } from "@/lib/stores";
import { tableInUse, undo, useTable } from "@/lib/table";
import { showToast } from "@/lib/toast";
import type { VoiceIntent } from "@/lib/voiceIntent";
import { Mic, Pencil, ServingHand } from "./icons";

const clock = (s: number) => `0:${String(Math.min(s, 59)).padStart(2, "0")}`;

export function HelpBand({ onType, onVoice, onKuchBhi }: { onType: () => void; onVoice: (v: VoiceIntent, ms: number) => void; onKuchBhi: () => void }) {
  const v = useVoiceNote({ context: "table", onIntent: onVoice });
  const [said, setSaid] = useState("");
  const inUse = tableInUse(useTable());
  const doneRef = useRef<HTMLButtonElement>(null);

  // Screen readers hear each change of state once, never the running clock.
  useEffect(() => {
    const t: Record<string, string> = {
      starting: "Starting mic.",
      recording: "Recording. Tap Done when you've finished.",
      sending: "Making sense of your order.",
      held: "Recording stopped. Use this note or discard it.",
      empty: "Didn't catch that.",
      failed: problemText(v.problem),
      ready: "",
    };
    setSaid(t[v.phase] ?? "");
    if (v.phase === "recording") doneRef.current?.focus();
  }, [v.phase, v.problem]);

  const typeInstead = () => {
    v.cancel();
    onType();
  };
  const left = CAP_S - v.seconds;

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

      {v.phase === "ready" && (
        <>
          <div className="help-actions">
            {v.enabled && (
              <button type="button" className="btn-talk" onClick={() => void v.start()}>
                <Mic /> Tap to talk
              </button>
            )}
            <button type="button" className={v.enabled ? "btn-type" : "btn-talk"} onClick={onType}>
              <Pencil /> Type or tap
            </button>
          </div>
          {v.enabled && <p className="help-fine">Tap, speak, then Done. Done sends the clip to Gemini to read.</p>}
        </>
      )}

      {v.phase === "starting" && (
        <div className="help-actions">
          <span className="rec-state">Starting mic…</span>
          <button type="button" className="btn-type" onClick={v.cancel}>Cancel</button>
        </div>
      )}

      {v.phase === "recording" && (
        <div className="help-actions">
          <span className="rec-state">
            <span className="rec-dot" aria-hidden="true" />
            Recording · {clock(v.seconds)}
            {v.seconds >= WARN_S && <span className="rec-left"> · {left}s left</span>}
          </span>
          <button type="button" ref={doneRef} className="btn-talk" onClick={v.done}>Done</button>
          <button type="button" className="btn-type btn-small" onClick={v.cancel}>Cancel</button>
        </div>
      )}

      {v.phase === "sending" && (
        <div className="help-actions">
          <span className="rec-state">Making sense of your order…</span>
          <button type="button" className="btn-type btn-small" onClick={v.cancel}>Cancel</button>
        </div>
      )}

      {v.phase === "held" && (
        <>
          <p className="help-msg">Recording stopped at {clock(v.seconds)}. Send this note?</p>
          <div className="help-actions">
            <button type="button" className="btn-talk" onClick={v.sendHeld}>Use this note</button>
            <button type="button" className="btn-type" onClick={v.discard}>Discard</button>
          </div>
        </>
      )}

      {v.phase === "empty" && (
        <>
          <p className="help-msg">Didn&apos;t catch that.</p>
          <div className="help-actions">
            <button type="button" className="btn-talk" onClick={() => void v.start()}>Try again</button>
            <button type="button" className="btn-type" onClick={typeInstead}>Type instead</button>
          </div>
        </>
      )}

      {v.phase === "failed" && (
        <>
          <p className="help-msg">{problemText(v.problem)}</p>
          <div className="help-actions">
            {canRetry(v.problem) && v.hasClip() ? (
              <button type="button" className="btn-talk" onClick={v.retry}>Retry note</button>
            ) : v.problem !== "denied" && v.problem !== "nomic" && v.problem !== "unsupported" && v.problem !== "off" && v.problem !== "convert" ? (
              <button type="button" className="btn-talk" onClick={() => void v.start()}>Try again</button>
            ) : null}
            <button type="button" className={canRetry(v.problem) ? "btn-type" : "btn-talk"} onClick={typeInstead}>Type instead</button>
            {canRetry(v.problem) && v.hasClip() && <button type="button" className="btn-type btn-small" onClick={v.cancel}>Cancel</button>}
          </div>
        </>
      )}

      <div className="help-foot">
        <span className="sr-only" aria-live="polite">{said}</span>
        <button type="button" className="kuch" onClick={onKuchBhi}>Kuch bhi?</button>
        {inUse && (
          <button type="button" className="kuch new-table" onClick={() => { startFresh(); showToast("New table. Everything from before is cleared.", () => undo()); }}>
            Start a new table
          </button>
        )}
      </div>
    </section>
  );
}
