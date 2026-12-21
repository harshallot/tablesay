import { createPortal } from "react-dom";

export type VoiceState = "speaking" | "listening" | "thinking" | "idle" | "missed";

export interface VoiceControls {
  onMic: () => void;
  onSuggestion: (text: string) => void;
  dock?: HTMLElement | null;
  /** The recorder's own mic level feed (RMS 0–1), for the pad's ink. Visuals only. */
  subscribeLevel?: (f: (rms01: number) => void) => () => void;
}

const examples = ["Two of us, mild please", "What is good here?", "Something under ₹300"];
const heights = [10, 18, 26, 14, 30, 22, 12, 28, 16, 24, 10, 20, 26, 12];
const labels = { speaking: "Tap to talk", listening: "Listening…", thinking: "Thinking…", idle: "Tap to talk", missed: "Try again" };

function Bell({ state }: { state: VoiceState }) {
  return (
    <div aria-hidden="true" className={state === "missed" ? "wv-avatar wv-tilt" : "wv-avatar"}>
      <svg width="30" height="30" viewBox="0 0 104 104">
        <g transform="translate(52 53) rotate(-8) translate(-52 -58)">
          <g className={state === "speaking" ? "wv-lid" : undefined}>
            <g fill="var(--ts-saffron)">
              <circle cx="52" cy="31" r="6" />
              <rect x="49" y="33" width="6" height="7" />
              <path d="M22 69a30 30 0 0 1 60 0z" />
              <rect x="15" y="67" width="74" height="10" rx="5" />
              <path d="M25 74l-3 17 17-15z" stroke="var(--ts-saffron)" strokeWidth="2" strokeLinejoin="round" />
            </g>
            <g fill="var(--ts-tamarind)">
              {[42, 52, 62].map((cx, i) => (
                <circle key={cx} className={state === "thinking" ? "wv-steam" : undefined}
                  cx={cx} cy="59" r="4" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}

// Keep the four glow layers and controls container mounted across turn changes.
// Only the status, waveform and button move between the recorder and the renderer.
export function VoiceStrip({ mount, children }: {
  mount?: (node: HTMLDivElement | null) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="wv-edge">
      <div className="wv-embers" aria-hidden="true">
        <span className="wv-base" />
        <span className="wv-b wv-b1" /><span className="wv-b wv-b2" />
        <span className="wv-b wv-b3" /><span className="wv-b wv-b4" />
      </div>
      <div className="wv-controls" ref={mount}>{children}</div>
    </div>
  );
}

function MicControls({ state, onMic }: { state: VoiceState; onMic: () => void }) {
  const listening = state === "listening";
  const moving = listening || state === "speaking";
  return (
    <>
      <span data-voice={state} role="status">{labels[state]}</span>
      <div className="wv-wave" aria-hidden="true">
        {state === "thinking"
          ? [0, 0.2, 0.4].map((delay) => <span className="wv-dot" key={delay} style={{ animationDelay: `${delay}s` }} />)
          : heights.map((h, i) => <span className={moving ? "wv-bar" : "wv-rest"} key={i}
              style={{ height: moving ? h : 4, animationDelay: `${(i % 5) * 0.12}s` }} />)}
      </div>
      <button type="button" className={listening ? "wv-mic wv-ring" : "wv-mic"}
        aria-label={listening ? "Stop listening" : "Speak"} onClick={onMic} disabled={state === "thinking"}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
    </>
  );
}

type VoiceProps = VoiceControls & { state: VoiceState; message: string; transcript?: string };

export function WaiterVoiceFace({ state, message, transcript, onMic, onSuggestion, dock }: VoiceProps) {
  const missed = state === "missed";
  const controls = <MicControls state={state} onMic={onMic} />;
  return (
    <div className="wv-panel" data-state={state}>
      {transcript && (
        <div className="wv-transcript">
          <div className="wv-caption">You said</div>
          <div>{transcript}</div>
        </div>
      )}
      <div className="wv-reply">
        <Bell state={state} />
        <div className="wv-copy">
          <div className="wv-caption">{missed ? "Tablesay, leaning in" : "Tablesay, your waiter"}</div>
          <p className="wv-in">{message}</p>
        </div>
      </div>
      {(state === "idle" || missed) && (
        <div className="wv-examples">
          <div className="wv-caption">{missed ? "Or tap one of these" : "You can say things like"}</div>
          <div className="wv-phrases">
            {examples.map((example, i) => (
              <button key={example} data-action={`home_hint_${i}`} type="button" onClick={() => onSuggestion(example)}>“{example}”</button>
            ))}
          </div>
        </div>
      )}
      {dock ? createPortal(controls, dock) : dock === undefined && <VoiceStrip>{controls}</VoiceStrip>}
    </div>
  );
}
