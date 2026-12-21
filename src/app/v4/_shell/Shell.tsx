"use client";
// The V4 shell: header, the turn feed (one column that only grows downward), the docked tray, the composer,
// the menu sheet, Undo and the two-step Send. It reads the meal through useMeal and
// writes only through the dispatcher.
import { Varela_Round } from "next/font/google";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { DietMark, Heat } from "@/components/marks";
import { DISH_BY_ID, MENU, RESTAURANT } from "@/data/menu";
import { addFromMenu, composeMode, confirmHeard, homeAction, removeLine, send, sendTurn, setComposeMode, setQty, step, tap, undo, welcome, type Outcome } from "@/lib/meal/dispatch";
import { audiencesLabel } from "@/lib/meal/labels";
import { formatPaise, toPaise } from "@/lib/meal/money";
import { tablesayLibrary, TurnContext } from "@/lib/meal/openui/registry";
import { eligible } from "@/lib/meal/policy";
import { MiniTray, OrderReceipt, type TrayMode } from "@/lib/meal/openui/OrderTray";
import { VoiceStrip, WaiterVoiceFace, type VoiceControls } from "@/lib/meal/openui/WaiterVoice";
import { foldedSummary } from "@/lib/meal/project";
import { getMeal, hydrateMeal, startNewMeal, useMeal } from "@/lib/meal/store";
import { activeTurn, pinnedSummary } from "@/lib/meal/turnlog";
import type { Meal } from "@/lib/meal/types";
import { MenuHome } from "./MenuHome";
import { dockHeightStyle, observeDockHeight } from "./dockHeight";
import { useRecorder } from "./useRecorder";
import "./shell.css";
import "./compare-explainer.css";
import "./status-dietmix.css";
import "./elicitation.css";

const varela = Varela_Round({ weight: "400", subsets: ["latin"], display: "swap", variable: "--ts-varela" });

type Sheet = { kind: "none" } | { kind: "menu"; taskId?: string; all?: boolean } | { kind: "tray" };
type Wait = { started: number; text: string | null; ctrl: AbortController; ack?: string | null } | null;

export function Shell() {
  const [sheet, setSheet] = useState<Sheet>({ kind: "none" });
  const [voiceDock, setVoiceDock] = useState<HTMLDivElement | null>(null);
  const [trayDock, setTrayDock] = useState<HTMLDivElement | null>(null);
  const [wait, setWait] = useState<Wait>(null);
  const [now, setNow] = useState(0);
  const [toast, setToast] = useState<{ text: string; undo: boolean; at: number; error?: boolean } | null>(null);
  const [glow, setGlow] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [corrects, setCorrects] = useState<string | undefined>(undefined);
  const [pulse, setPulse] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The docked stack's live height, published as --v4-dock-height so the feed pads its bottom by that
  // much and its last content can always scroll clear of the stack.
  const dockStack = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  useEffect(() => observeDockHeight(dockStack.current, setDockHeight), []);

  useEffect(() => {
    hydrateMeal(RESTAURANT.defaultTable);
    welcome();
    // Which arm composes turns is the site's setting (TABLESAY_COMPOSE_MODE); the composer until it says.
    fetch("/api/v4/turn")
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => b && ["a+b", "a+composer", "single"].includes(b.compose) && setComposeMode(b.compose))
      .catch(() => {});
  }, []);

  const turns = useMeal((m) => m.turns);
  const active = useMeal(activeTurn);
  const pinned = useMeal(pinnedSummary);
  const meal = useMeal((m) => m);

  // Resume at the current turn after hydration. Quantity changes on Home keep the scroll position.
  useEffect(() => {
    if (active && (active.input.kind !== "tap" || turns.length > 1 || meal.pending.length || meal.lines.length || meal.tasks.length))
      latest.current?.scrollIntoView({ block: "start" });
  }, [active?.turnId]);

  // ---------- results ----------
  const after = useCallback((o: Outcome, undoable = true) => {
    if (o.changed.length) {
      setGlow(o.changed);
      setTimeout(() => setGlow([]), 1600);
    }
    if (o.ok && o.label) setToast({ text: o.label, undo: undoable, at: Date.now() });
    if (!o.ok && o.problem && o.problem !== "stale") setToast({ text: problemText(o.problem), undo: false, error: true, at: Date.now() });
    if (o.control === "menu") setSheet({ kind: "menu", taskId: o.taskId });
    if (o.control === "order") setSheet({ kind: "tray" });
    if (o.control === "edit") {
      const t = activeTurn(getMeal());
      setText(t?.input.text ?? "");
      setCorrects(t?.turnId);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast((t) => (t && t.at === toast.at ? null : t)), 5000);
    return () => clearTimeout(id);
  }, [toast]);

  const onAction = useCallback((ev: { type: string; params: Record<string, unknown> }) => {
    if (ev.type !== "Do" || typeof ev.params.actionId !== "string") return;
    const id = ev.params.actionId;
    // "Looks right" on spoken changes is the one tap that may wait on a model, when one composes.
    if (id === "q_heard_yes" && composeMode() !== "a+composer") {
      const ctrl = new AbortController();
      setWait({ started: Date.now(), text: null, ctrl });
      void confirmHeard(id).then(after).finally(() => setWait(null));
      return;
    }
    after(tap(id));
  }, [after]);

  // ---------- language ----------
  const submit = useCallback(async (said: { text: string } | { audio: Blob }) => {
    if (wait) return;
    const ctrl = new AbortController();
    setWait({ started: Date.now(), text: "text" in said ? said.text : null, ctrl });
    const was = corrects;
    setText("");
    setCorrects(undefined);
    try {
      await sendTurn(said, { signal: ctrl.signal, correctsTurnId: was, onAck: (ack) => setWait((w) => (w ? { ...w, ack } : w)) });
    } finally {
      setWait(null);
    }
  }, [wait, corrects]);
  const rec = useRecorder(useCallback((wav: Blob) => void submit({ audio: wav }), [submit]));
  const recording = rec.state === "recording";
  const busy = !!wait || rec.state === "starting" || rec.state === "converting";
  const missed = rec.state === "empty" || rec.state === "unsupported" || rec.state === "denied";
  const showTurn = !wait && rec.state === "idle" && active?.program;
  const sendText = (value: string) => {
    if (!value.trim() || busy || recording) return;
    if (missed) rec.cancel();
    void submit({ text: value.trim() });
  };
  const voice: VoiceControls = {
    dock: voiceDock,
    onMic: recording ? rec.stop : () => { if (!busy) void rec.start(); },
    onSuggestion: sendText,
    subscribeLevel: rec.subscribeLevel,
  };

  useEffect(() => {
    if (!wait) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [wait]);
  const waited = wait ? now - wait.started : 0;

  // After 20 s with no input on a suggestion, the Menu button pulses once.
  const suggesting = useMeal((m) => m.tasks.some((t) => t.status === "open"));
  useEffect(() => {
    if (!suggesting || wait || text) return;
    const id = setTimeout(() => setPulse(true), 20_000);
    return () => clearTimeout(id);
  }, [suggesting, wait, text, active?.turnId]);
  useEffect(() => {
    if (!pulse) return;
    const id = setTimeout(() => setPulse(false), 1800);
    return () => clearTimeout(id);
  }, [pulse]);

  // A folded turn that said nothing and changed nothing (the welcome, a look at a dish) leaves no line.
  const folded = turns.filter((t) => t.status === "folded" && (t.input.text || t.input.kind === "voice" || foldedSummary(meal, t.turnId) !== "No changes"));

  const firstTurn = active?.input.kind === "tap" && !folded.length && !pinned && !meal.lines.length &&
    !meal.tasks.length && !meal.party.total && !meal.constraints.length && !meal.pending.length;

  return (
    <main className={`app v4-app v4-shell ${varela.variable}`} style={dockHeightStyle(dockHeight) as CSSProperties}>
      <div ref={feed} className="v4-scroll">
        <header className="masthead">
          <div className="wordmark">Tablesay</div>
          <div className="masthead-side v4-head-side">
            <button type="button" className={pulse ? "v4-menu-btn pulse" : "v4-menu-btn"} data-action="home_menu" onClick={() => feed.current?.scrollTo({ top: 0 })}>Menu</button>
            <TableChip table={meal.table} />
          </div>
        </header>

        <section className="v4-feed" aria-label="Your order so far">
          <MenuHome key={meal.mealId} meal={meal} after={after}
            voice={{ ...voice, dock: firstTurn && showTurn ? voiceDock : null }}
            state={recording ? "listening" : busy ? "thinking" : "idle"}
            focusInput={() => input.current?.focus()}
            onPlan={() => { after(homeAction("home_plan")); latest.current?.scrollIntoView({ block: "start" }); }} />
          {pinned && <p className="v4-pinned"><b>Earlier in this order</b> {pinned}</p>}
          {folded.map((t) => (
            <div key={`${meal.mealId}:${t.turnId}`} className="v4-folded">
              <span className="v4-said">{t.input.text ? `“${t.input.text}”` : t.input.kind === "voice" ? "Voice note" : "Tap"}</span>
              <span className="v4-summary">{foldedSummary(meal, t.turnId)}</span>
              {t.input.text && (
                <button type="button" className="link" onClick={() => { setText(t.input.text!); setCorrects(t.turnId); input.current?.focus(); }}>Edit</button>
              )}
            </div>
          ))}
          <div ref={latest} className="latest-turn" />
          {wait ? (
            <Bridge voice={voice} meal={meal} waited={waited} said={wait.text} ack={wait.ack ?? null} onStop={() => wait.ctrl.abort()} onMenu={() => setSheet({ kind: "menu" })} />
          ) : rec.state !== "idle" ? (
            <div aria-live="polite">
              <WaiterVoiceFace {...voice} state={recording ? "listening" : missed ? "missed" : "thinking"}
                message={recordingPrompt[rec.state]} />
              {missed && <button type="button" className="link" onClick={rec.cancel}>Back to order</button>}
            </div>
          ) : firstTurn && showTurn ? null : active?.program ? (
            <TurnContext.Provider value={{ turn: active, voice, firstTurn, trayDock, glow: glow[0] ?? null, setQuantity: (id, qty, ver) => after(setQty(id, qty, ver)) }}>
              <div className="v4-active" key={`${meal.mealId}:${active.turnId}`}>
                <Renderer response={active.program} library={tablesayLibrary} isStreaming={false} onAction={onAction} />
              </div>
            </TurnContext.Provider>
          ) : <WaiterVoiceFace {...voice} state="idle" message="What would you like?" />}
        </section>
      </div>

      {toast && sheet.kind === "none" && (
        <div className="toast-wrap" role="status">
          <div className="toast">
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={() => { setToast(null); after(undo(), false); }}>Undo</button>}
          </div>
        </div>
      )}
      {/* The docked stack, measured as one piece for --v4-dock-height. The toast stays outside it: it
          is in flow above the stack, so it never overlays the feed, and including a five-second toast
          would make the feed's bottom padding jump as it comes and goes. */}
      <div ref={dockStack} className="v4-dock-stack" style={{ display: "flex", flexDirection: "column" }}>
      <VoiceStrip mount={setVoiceDock} />
      <form
        className="v4-composer"
        onSubmit={(e) => {
          e.preventDefault();
          sendText(text);
        }}
      >
        {recording ? (
          <>
            <span className="rec-state" role="timer">{rec.seconds}s / 30s</span>
            <button type="button" className="primary" onClick={rec.stop}>Done</button>
            <button type="button" className="secondary" onClick={rec.cancel}>Cancel</button>
          </>
        ) : (
          <>
            <label className="sr-only" htmlFor="v4-text">Say anything, or tap</label>
            <input id="v4-text" ref={input} className="v4-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Say anything, or tap" autoComplete="off" disabled={busy} />
            <button type="submit" className="primary" disabled={!text.trim() || busy}>Send</button>
          </>
        )}
      </form>
      {corrects && <p className="v4-note small">Editing what you said. Send to replace it.</p>}

      <div className="ot-dock" data-open={meal.lines.length > 0}>
        <div className="ot-viewport">
          <div ref={setTrayDock} />
          {(!showTurn || !active.actionMap.tray) && (
            <MiniTray meal={meal} onOpen={() => setSheet({ kind: "tray" })} />
          )}
        </div>
      </div>
      </div>

      {sheet.kind === "menu" && <MenuSheet meal={meal} taskId={sheet.taskId} all={!!sheet.all} onAll={() => setSheet({ ...sheet, all: true })} onClose={() => setSheet({ kind: "none" })} onAdd={(id, aud) => after(addFromMenu(id, aud))} />}
      {sheet.kind === "tray" && <TraySheet meal={meal} glow={glow} message={toast?.error ? toast.text : null} onClose={() => setSheet({ kind: "none" })} onResult={after} />}
    </main>
  );
}


const PROBLEMS: Record<string, string> = {
  diet: "That dish doesn't suit everyone it's for.", allergy: "That's on hold for an allergy until your server checks.", budget: "That would go over your budget.",
  held: "That's on hold until your server checks.", conflict: "That round is already with your server.", stale: "That changed a moment ago. Try again.",
  storage: "Your phone couldn't save that, so nothing changed.", confirm_qty: "That's a lot for your table. Say the number again to confirm.", nothing_to_undo: "Nothing to undo.",
  needs_confirmation: "Please confirm that change first.", network: "That didn't go through. Try again.",
};
const problemText = (p: string) => PROBLEMS[p] ?? "That couldn't be done. Nothing changed.";

/** The table chip. Starting over for the next group lives here, out of the way, and asks first. */
function TableChip({ table }: { table: string }) {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  return (
    <span className="v4-table">
      <button type="button" className="table-chip" aria-expanded={open} onClick={() => { setOpen(!open); setArmed(false); }}>Table {table}</button>
      {open && (
        <span className="v4-table-menu">
          {!armed ? (
            <button type="button" className="secondary" onClick={() => setArmed(true)}>New group at this table</button>
          ) : (
            <>
              <button type="button" className="primary" onClick={() => { startNewMeal(); welcome(); setOpen(false); }}>Yes, start a new order</button>
              <button type="button" className="secondary" onClick={() => setOpen(false)}>Not yet</button>
            </>
          )}
        </span>
      )}
    </span>
  );
}

// ---------- bridge while waiting ----------

const recordingPrompt = {
  starting: "Opening your microphone…",
  recording: "Go ahead, I am listening.",
  converting: "Getting your voice note ready…",
  denied: "The mic is blocked for this site. You can type instead.",
  unsupported: "I couldn't use the mic on this device. You can type instead.",
  empty: "I didn't hear anything. Try again, or type it.",
};

function Bridge({ voice, meal, waited, said, ack, onStop, onMenu }: { voice: VoiceControls; meal: Meal; waited: number; said: string | null; ack: string | null; onStop: () => void; onMenu: () => void }) {
  const checks = useMemo(() => {
    const out: string[] = [];
    if (meal.audiences.some((a) => a.rules.includes("jain"))) out.push("Jain dishes for the Jain guests");
    if (meal.audiences.some((a) => a.rules.includes("vegan"))) out.push("Vegan dishes for the vegans");
    if (meal.constraints.some((c) => c.type === "allergy")) out.push("Allergies held for your server");
    if (meal.constraints.some((c) => c.type === "budget")) out.push("Your budget");
    return out;
  }, [meal]);
  return (
    <div className="v4-bridge" aria-live="polite">
      <WaiterVoiceFace {...voice} state="thinking" message={ack ?? "Checking the menu…"} transcript={said ?? undefined} />
      {checks.length > 0 && <ul className="v4-checks">{checks.map((c) => <li key={c}>Checking: {c}</li>)}</ul>}
      {waited >= 6000 && (
        <p className="v4-still">Still working. <button type="button" className="link" onClick={onStop}>Stop</button></p>
      )}
      {waited >= 15000 && <button type="button" className="secondary" onClick={onMenu}>Pick from the menu instead</button>}
    </div>
  );
}

// ---------- the menu sheet ----------

function MenuSheet({ meal, taskId, all, onAll, onClose, onAdd }: { meal: Meal; taskId?: string; all: boolean; onAll: () => void; onClose: () => void; onAdd: (id: string, aud: string[]) => void }) {
  const task = taskId ? meal.tasks.find((t) => t.id === taskId) : meal.tasks.filter((t) => t.status === "open").at(-1);
  const aud = task && !all ? task.audienceIds : [];
  const dishes = MENU.filter((d) => d.available && (!aud.length || eligible(d, aud, meal, { purpose: "suggest" }).ok));
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full v4-sheet" role="dialog" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
        <div className="v4-sheet-head">
          <h2>{aud.length ? `Menu for ${audiencesLabel(meal, aud)}` : "Menu"}</h2>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
        </div>
        {aud.length > 0 && <button type="button" className="link" onClick={onAll}>Show everything</button>}
        <ul className="v4-menu">
          {dishes.map((d) => (
            <li key={d.id}>
              <span className="v4-name"><DietMark dish={d} /> {d.name} <Heat dish={d} /></span>
              <span className="price">{formatPaise(toPaise(d.price))}</span>
              <button type="button" className="add-btn" aria-label={`Add ${d.name}`} onClick={() => onAdd(d.id, aud)}>+</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ---------- the tray ----------

function TraySheet({ meal, glow, message, onClose, onResult }: {
  meal: Meal; glow: string[]; message: string | null; onClose: () => void;
  onResult: (o: Outcome, undoable?: boolean) => void;
}) {
  const [mode, setMode] = useState<TrayMode>("view");
  const lastChange = meal.undo.at(-1);
  const locked = meal.rounds.some((r) => r.roundId === lastChange?.roundId && r.channel !== "draft");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="sheet full ot-sheet" ref={dialog} aria-label="Your order" onCancel={onClose}>
      <div className="ot-tools">
        <button type="button" onClick={onClose}>Close</button>
        {lastChange && !locked && <button type="button" onClick={() => onResult(undo(), false)}>Undo</button>}
      </div>
      <OrderReceipt
        meal={meal} glow={glow} mode={mode} onMode={setMode}
        onStep={(line, delta) => onResult(delta === -1 && line.qty === 1 ? removeLine(line.lineId) : step(line.lineId, delta))}
        onSend={(id) => { setMode("view"); onResult(send(id), false); }}
      />
      {message && <p role="status" className="ot-message">{message}</p>}
    </dialog>
  );
}
