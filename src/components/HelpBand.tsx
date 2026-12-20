"use client";
// The home the QR opens: talk first, type or browse just as easily. The mic opens only after a tap, and a
// pause after speech ends the note (Done always works, and is the only way in a loud room).
// On a return the large invitation gives way to the running order and one next step from homeHint. The
// invitation is worked out when the table arrives here (load or coming back to the tab), never on a timer,
// and nothing on this screen adds food by itself.
import { useStrings } from "@/lib/useLang";
import { useCallback, useEffect, useRef, useState } from "react";
import { CAP_S, WARN_S, canRetry, problemText, useVoiceNote } from "@/lib/useVoiceNote";
import { startFresh } from "@/lib/stores";
import { SERVER_TABLE, continueTable, foodTotal, getTable, tableInUse, undo, useTable } from "@/lib/table";
import { headcount } from "@/lib/party";
import { foodCap } from "@/lib/sweets";
import { draftStage, homeHint, returnContext, type HomeHint } from "@/lib/homeHint";
import { showToast } from "@/lib/toast";
import { beginFlow } from "@/lib/telemetry";
import type { VoiceIntent } from "@/lib/voiceIntent";
import { Arrow, Mic } from "./icons";
import { Pad, type PadPhase } from "./Pad";
import { money } from "./marks";

const EXAMPLES = ["Two masala chaas, please.", "Anything crispy?", "Four of us. Two masala chaas and a mild, crispy starter?"];
const clock = (s: number) => `0:${String(Math.min(s, 59)).padStart(2, "0")}`;

/** Ask the menu to open and scroll to a section. The menu owns its own state; this only asks. */
export const jumpToSection = (section: string) => window.dispatchEvent(new CustomEvent("menu:jump", { detail: section }));

export function HelpBand({ onType, onVoice, onSurprise, onSweets, onOrder, onMains }: {
  onType: (text?: string) => void;
  onVoice: (v: VoiceIntent, ms: number) => void;
  onSurprise: () => void;
  onSweets: () => void;
  onOrder: () => void;
  onMains?: () => void;
}) {
  const v = useVoiceNote({ context: "table", onIntent: onVoice });
  const [said, setSaid] = useState("");
  const [text, setText] = useState("");
  const table = useTable();
  const inUse = tableInUse(table);
  const doneRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const t = useStrings();

  // The invitation is resolved on arrival only: after the saved table loads, and when the tab comes back.
  const [hint, setHint] = useState<HomeHint | null>(null);
  const resolve = useCallback(() => setHint(homeHint(returnContext(getTable(), Date.now()))), []);
  useEffect(() => {
    if (hint === null && table !== SERVER_TABLE) resolve();
  }, [hint, table, resolve]);
  useEffect(() => {
    const back = () => document.visibilityState === "visible" && resolve();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [resolve]);

  // Screen readers hear each change of state once, never the running clock or the level.
  useEffect(() => {
    const m: Record<string, string> = {
      requesting: "Starting mic.",
      listening: "Listening. Start whenever you're ready.",
      speaking: "",
      pausing: "",
      processing: "Making sense of your order.",
      "needs-review": "Recording stopped. Use this note or discard it.",
      "no-speech": "Didn't catch anything, so nothing was sent.",
      error: problemText(v.problem),
      unavailable: v.phase === "failed" ? problemText(v.problem) : "",
    };
    setSaid(m[v.capture] ?? "");
    if (v.phase === "recording") doneRef.current?.focus();
  }, [v.capture, v.phase, v.problem]);
  useEffect(() => {
    if (v.noisy) setSaid("It's loud here. Tap Done when you've finished.");
  }, [v.noisy]);

  // Typing opens one field on demand; it never asks for the microphone.
  const [typing, setTyping] = useState(false);
  const typeInstead = () => {
    v.cancel();
    setTyping(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const viewMenu = () => {
    const m = document.getElementById("menu");
    m?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    m?.focus({ preventScroll: true });
  };
  const left = CAP_S - v.seconds;

  const food = foodTotal(table);
  const people = headcount(table.party);
  const { cap } = foodCap(table.party, food);
  const room = cap === null ? null : table.party.budgetScope === "round" ? null : cap - food;
  // The arrival hint is worked out once. If the table saved its first round since then, the large welcome
  // would ask them to start again, so a table in use always gets the quiet running view.
  // A running total is only worth showing once something is on the table: dishes, drinks or who's eating.
  // A declined suggestion or a saved idea alone keeps the welcome, so the home never reads "₹0 so far".
  const hasOrder = table.lines.length > 0 || table.bar.length > 0 || people > 0;
  const shown: HomeHint | null = hint === "welcome" && hasOrder ? "resume" : hint;
  const returning =
    shown !== null && shown !== "welcome" && inUse && v.phase === "ready" && (hasOrder || shown === "confirm-continuation");
  // Only starters so far: say so, and offer mains without opening anything they put off.
  const startersOnly = draftStage(table) === "starters" && (shown === "resume" || shown === "offer-mains");
  const stale = shown === "confirm-continuation";

  const voiceIdle = v.phase === "ready";

  const padPhase: PadPhase = v.phase === "recording" ? "listen" : v.phase === "sending" ? "exit" : "idle";
  const showPad = !returning && (voiceIdle || v.phase === "starting" || v.phase === "recording" || v.phase === "sending");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = text.trim();
    if (!s) return;
    setText("");
    setTyping(false);
    beginFlow("typed");
    onType(s);
  };
  const typeForm = (
    <form className="home-ask" onSubmit={submit}>
      <label className={returning ? "sr-only" : "type-label"} htmlFor="home-ask">Type your request</label>
      <div className="home-ask-row">
        <input id="home-ask" ref={inputRef} className="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="A dish, a craving or a question…" maxLength={300} enterKeyHint="send" autoComplete="off" />
        <button type="submit" className="send-btn" aria-label="Send" disabled={!text.trim()}><Arrow /></button>
      </div>
      {!returning && v.enabled && <button type="button" className="link small" onClick={() => setTyping(false)}>Cancel</button>}
    </form>
  );

  return (
    <section className={returning ? "help help-compact" : "help help-pad"} aria-labelledby="help-title">
      {!returning && (
        <h1 id="help-title" className="invite">{v.phase === "recording" ? "Listening…" : v.phase === "sending" ? "Got it…" : "What would you like?"}</h1>
      )}

      {returning && stale && (
        <div className="return">
          <h1 id="help-title">Same meal or a new table?</h1>
          <p>This phone still has an order from a while ago.</p>
          <div className="help-actions">
            <button type="button" className="btn-talk" onClick={() => { continueTable(); setHint("resume"); }}>Same meal</button>
            <button type="button" className="btn-type" onClick={() => { startFresh(); setHint("welcome"); showToast("New table. Everything from before is cleared.", () => undo()); }}>New table</button>
          </div>
        </div>
      )}

      {returning && !stale && (
        <div className="return">
          <h1 id="help-title" className="return-sum">
            {startersOnly ? `Starters saved · ${money(food)}` : `${people ? `${people} at the table · ` : ""}${money(food)} so far`}
          </h1>
          {room !== null && <p className="return-room">{money(Math.max(0, room))} left for food</p>}
          {startersOnly && (
            <div className="return-next">
              <button type="button" className="btn-talk" onClick={() => (onMains ? onMains() : jumpToSection("Veg mains"))}>Explore mains</button>
              <button type="button" className="quiet-link" onClick={() => jumpToSection("Starters")}>More starters</button>
            </div>
          )}
          {shown === "offer-dessert" && (
            <div className="return-next">
              <button type="button" className="btn-talk" onClick={onSweets}>Something sweet?</button>
              <button type="button" className="quiet-link" onClick={onOrder}>Review order</button>
            </div>
          )}
          {(shown === "review" || shown === "resolve-restriction") && (
            <div className="return-next">
              <button type="button" className="btn-talk" onClick={onOrder}>{shown === "review" ? "Review order" : "Check your order"}</button>
            </div>
          )}
          {(startersOnly || shown === "resume") && <button type="button" className="link small" onClick={onOrder}>Review</button>}
        </div>
      )}

      {showPad && <Pad phase={padPhase} subscribe={v.subscribeLevel} onTap={v.enabled && voiceIdle ? () => void v.start() : undefined} />}

      {!stale && voiceIdle && (
        <>
          {v.enabled && !typing && (
            <button type="button" className={returning ? "btn-type talk-big compact" : "talk-pill"} onClick={() => void v.start()}>
              <Mic /> <span>{t.talk}</span>
            </button>
          )}
          {(typing || returning || !v.enabled) ? typeForm : null}
          {!returning && v.enabled && !typing && (
            <p className="help-fine">
              <span>After you pause or tap Done, we send audio to Gemini.</span>
              <button type="button" className="link type-instead" onClick={typeInstead}>Type instead</button>
            </p>
          )}
          {!returning && (
            // Three ways to start. A tap runs the words through the same reader as typing:
            // it never opens the mic and never adds a dish.
            <div className="home-examples">
              <p className="examples-head"><span>Try an example</span></p>
              <ul aria-label="Try an example">
                {EXAMPLES.map((e) => (
                  <li key={e}>
                    <button type="button" className="home-example" onClick={() => { beginFlow("example"); onType(e); }}>
                      <span>“{e}”</span><Arrow />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {v.phase === "starting" && (
        <div className="rec-controls">
          <p className="rec-state" role="status">Starting mic…</p>
          <button type="button" className="link" onClick={v.cancel}>Cancel</button>
        </div>
      )}

      {v.phase === "recording" && (
        <div className="rec-controls">
          <button type="button" ref={doneRef} className="talk-pill" onClick={v.done}><span className="stop-mark" aria-hidden="true" /> Done</button>
          <p className="rec-state">
            {v.noisy ? "It's loud here. Tap Done when you've finished." : v.listen === "waiting" ? "Start whenever you're ready." : "Pause when you're done."}
            {v.seconds >= WARN_S && <span className="rec-left"> {left}s left.</span>}
            <span className="sr-only"> {clock(v.seconds)}</span>
          </p>
          <button type="button" className="link" onClick={v.cancel}>Cancel</button>
        </div>
      )}

      {v.phase === "sending" && (
        <div className="rec-controls">
          <p className="rec-state" role="status">Making sense of your order…</p>
          <button type="button" className="link" onClick={v.cancel}>Cancel</button>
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
          <p className="help-msg">Didn&apos;t catch that, so nothing was sent.</p>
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
          {typing && typeForm}
        </>
      )}

      <span className="sr-only" aria-live="polite">{said}</span>
      {returning && <button type="button" className="quiet-link" onClick={onSurprise}>Surprise me</button>}
      <button type="button" className="menu-row" onClick={viewMenu}><span>View full menu</span><Arrow /></button>
    </section>
  );
}
