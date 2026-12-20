"use client";
// The V4 shell: header, the turn feed (one column that only grows downward), the docked tray, the composer,
// the menu sheet, Undo, the two-step Send and the server-facing view. It reads the meal through useMeal and
// writes only through the dispatcher.
import { Varela_Round } from "next/font/google";
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DietMark, Heat } from "@/components/marks";
import { DISH_BY_ID, MENU, RESTAURANT } from "@/data/menu";
import { addFromMenu, composeMode, confirmHeard, releaseHold, removeLine, send, sendTurn, serverConfirm, setComposeMode, setQty, step, tap, undo, welcome, type Outcome } from "@/lib/meal/dispatch";
import { audienceLabel, audiencesLabel } from "@/lib/meal/labels";
import { formatPaise, lineAmount, toPaise } from "@/lib/meal/money";
import { tablesayLibrary, TurnContext } from "@/lib/meal/openui/registry";
import { eligible } from "@/lib/meal/policy";
import { foldedSummary, lanes, totals } from "@/lib/meal/project";
import { getMeal, hydrateMeal, startNewMeal, useMeal } from "@/lib/meal/store";
import { activeTurn, pinnedSummary } from "@/lib/meal/turnlog";
import type { Meal } from "@/lib/meal/types";
import { useRecorder } from "./useRecorder";
import "./shell.css";

const varela = Varela_Round({ weight: "400", subsets: ["latin"], display: "swap", variable: "--ts-varela" });

type Sheet = { kind: "none" } | { kind: "menu"; taskId?: string; all?: boolean } | { kind: "tray" } | { kind: "server" };
type Wait = { started: number; text: string | null; ctrl: AbortController; ack?: string | null } | null;

export function Shell() {
  const [sheet, setSheet] = useState<Sheet>({ kind: "none" });
  const [wait, setWait] = useState<Wait>(null);
  const [now, setNow] = useState(0);
  const [toast, setToast] = useState<{ text: string; undo: boolean; at: number } | null>(null);
  const [glow, setGlow] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [corrects, setCorrects] = useState<string | undefined>(undefined);
  const [pulse, setPulse] = useState(false);
  const input = useRef<HTMLInputElement>(null);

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

  // ---------- results ----------
  const after = useCallback((o: Outcome, undoable = true) => {
    if (o.changed.length) {
      setGlow(o.changed);
      setTimeout(() => setGlow([]), 1600);
    }
    if (o.ok && o.label) setToast({ text: o.label, undo: undoable, at: Date.now() });
    if (!o.ok && o.problem && o.problem !== "stale") setToast({ text: problemText(o.problem), undo: false, at: Date.now() });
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

  const tot = useMeal((m) => totals(m), (a, b) => a.totalPaise === b.totalPaise && a.heldPaise === b.heldPaise);
  const plates = useMeal((m) => m.lines.filter((l) => l.status !== "held").reduce((n, l) => n + l.qty, 0));
  // A folded turn that said nothing and changed nothing (the welcome, a look at a dish) leaves no line.
  const folded = turns.filter((t) => t.status === "folded" && (t.input.text || t.input.kind === "voice" || foldedSummary(meal, t.turnId) !== "No changes"));

  return (
    <main className={`app v4-app v4-shell ${varela.variable}`}>
      <header className="masthead">
        <div className="wordmark">Tablesay</div>
        <div className="masthead-side v4-head-side">
          <button type="button" className={pulse ? "v4-menu-btn pulse" : "v4-menu-btn"} onClick={() => setSheet({ kind: "menu" })}>Menu</button>
          <TableChip table={meal.table} />
        </div>
      </header>

      <section className="v4-feed" aria-label="Your order so far">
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
        {wait && <Bridge meal={meal} waited={waited} said={wait.text} ack={wait.ack ?? null} onStop={() => wait.ctrl.abort()} onMenu={() => setSheet({ kind: "menu" })} />}
        {!wait && active?.program && (
          <TurnContext.Provider value={{ turn: active, glow: glow[0] ?? null, setQuantity: (id, qty, ver) => after(setQty(id, qty, ver)) }}>
            <div className="v4-active" key={`${meal.mealId}:${active.turnId}`}>
              {active.input.text && <p className="v4-said">“{active.input.text}”</p>}
              <Renderer response={active.program} library={tablesayLibrary} isStreaming={false} onAction={onAction} />
            </div>
          </TurnContext.Provider>
        )}
      </section>

      <form
        className="v4-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void submit({ text: text.trim() });
        }}
      >
        {rec.state === "recording" ? (
          <>
            <span className="rec-state"><span className="rec-dot" aria-hidden /> Listening… {rec.seconds}s</span>
            <button type="button" className="primary" onClick={rec.stop}>Done</button>
            <button type="button" className="secondary" onClick={rec.cancel}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" className="v4-mic" aria-label="Speak" onClick={() => void rec.start()} disabled={!!wait}>🎙</button>
            <label className="sr-only" htmlFor="v4-text">Say anything, or tap</label>
            <input id="v4-text" ref={input} className="v4-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Say anything, or tap" autoComplete="off" disabled={!!wait} />
            <button type="submit" className="primary" disabled={!text.trim() || !!wait}>Send</button>
          </>
        )}
      </form>
      {rec.state === "denied" && <p className="v4-note small">The mic is blocked for this site. You can type instead.</p>}
      {rec.state === "empty" && <p className="v4-note small">I didn't hear anything. Try again, or type it.</p>}
      {corrects && <p className="v4-note small">Editing what you said. Send to replace it.</p>}

      <button type="button" className="v4-tray-mini" onClick={() => setSheet({ kind: "tray" })} aria-label={`Your round: ${plates} plates, ${formatPaise(tot.totalPaise)}. Open`}>
        <span>{plates ? `${plates} ${plates === 1 ? "plate" : "plates"}` : "Nothing added yet"}</span>
        <span aria-live="polite">{formatPaise(tot.totalPaise)}</span>
      </button>

      {toast && (
        <div className="toast-wrap" role="status">
          <div className="toast">
            <span>{toast.text}</span>
            {toast.undo && <button type="button" onClick={() => { setToast(null); after(undo(), false); }}>Undo</button>}
          </div>
        </div>
      )}

      {sheet.kind === "menu" && <MenuSheet meal={meal} taskId={sheet.taskId} all={!!sheet.all} onAll={() => setSheet({ ...sheet, all: true })} onClose={() => setSheet({ kind: "none" })} onAdd={(id, aud) => after(addFromMenu(id, aud))} />}
      {sheet.kind === "tray" && <TraySheet meal={meal} glow={glow} onClose={() => setSheet({ kind: "none" })} onResult={after} onServer={() => setSheet({ kind: "server" })} />}
      {sheet.kind === "server" && <ServerView meal={meal} onClose={() => setSheet({ kind: "tray" })} onResult={(o) => after(o, false)} />}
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

function Bridge({ meal, waited, said, ack, onStop, onMenu }: { meal: Meal; waited: number; said: string | null; ack: string | null; onStop: () => void; onMenu: () => void }) {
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
      {said && <p className="v4-said">“{said}”</p>}
      <p className="v4-line">{ack ?? "Working on it…"}</p>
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

function TraySheet({ meal, glow, onClose, onResult, onServer }: { meal: Meal; glow: string[]; onClose: () => void; onResult: (o: Outcome, undoable?: boolean) => void; onServer: () => void }) {
  const [armed, setArmed] = useState(false);
  const ls = lanes(meal);
  const tot = totals(meal);
  const draft = meal.rounds.filter((r) => r.channel === "draft").at(-1);
  const canSend = !!draft && meal.lines.some((l) => l.roundId === draft.roundId && l.status === "proposed");
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full v4-sheet" role="dialog" aria-label="Your order" onClick={(e) => e.stopPropagation()}>
        <div className="v4-sheet-head">
          <h2>Your order</h2>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
        </div>
        {!ls.length && <p className="muted">Nothing added yet.</p>}
        {ls.map((lane) => (
          <section key={lane.key} className="v4-lane">
            <h3>For {lane.audienceIds.length ? audiencesLabel(meal, lane.audienceIds) : "the table"}</h3>
            <ul>
              {lane.lines.map((l) => {
                const d = DISH_BY_ID[l.dishId];
                const round = meal.rounds.find((r) => r.roundId === l.roundId);
                const locked = round?.channel !== "draft";
                return (
                  <li key={`${meal.mealId}:${l.lineId}`} className={glow.includes(l.lineId) ? "v4-row glow" : "v4-row"}>
                    <span className="v4-name"><DietMark dish={d} /> {d?.name}{l.status === "held" ? " (on hold)" : l.status === "saved" ? " · saved" : ""}</span>
                    <span className="price">{formatPaise(lineAmount(l.pricePaise, l.qty))}</span>
                    {!locked && l.status !== "held" ? (
                      <span className="v4-stepper">
                        <button type="button" aria-label={`One less ${d?.name}`} onClick={() => onResult(l.qty > 1 ? step(l.lineId, -1) : removeLine(l.lineId))}>−</button>
                        <span aria-live="polite">{l.qty}</span>
                        <button type="button" aria-label={`One more ${d?.name}`} onClick={() => onResult(step(l.lineId, 1))}>+</button>
                      </span>
                    ) : (
                      <span>× {l.qty}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <p className="v4-total" aria-live="polite">Total {formatPaise(tot.totalPaise)}{tot.heldPaise ? ` · ${formatPaise(tot.heldPaise)} on hold, not counted` : ""}</p>
        <div className="v4-actions">
          <button type="button" className="secondary" onClick={() => onResult(undo(), false)}>Undo</button>
          {canSend && !armed && <button type="button" className="primary" onClick={() => setArmed(true)}>Send to your server</button>}
          {canSend && armed && (
            <>
              <button type="button" className="primary" onClick={() => { setArmed(false); onResult(send(draft!.roundId), false); }}>Yes, send {draft!.title}</button>
              <button type="button" className="secondary" onClick={() => setArmed(false)}>Not yet</button>
            </>
          )}
          <button type="button" className="link" onClick={onServer}>Server view</button>
        </div>
      </div>
    </div>
  );
}

// ---------- the server-facing view ----------

function ServerView({ meal, onClose, onResult }: { meal: Meal; onClose: () => void; onResult: (o: Outcome) => void }) {
  const shown = meal.rounds.filter((r) => r.channel !== "draft");
  const allergies = meal.constraints.filter((c) => c.type === "allergy" && c.strength === "restriction");
  const holds = meal.holds.filter((h) => !h.releasedAt && h.reason === "allergy");
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full v4-sheet v4-server" role="dialog" aria-label="For your server" onClick={(e) => e.stopPropagation()}>
        <div className="v4-sheet-head">
          <h2>For your server · Table {meal.table}</h2>
          <button type="button" className="secondary" onClick={onClose}>Back</button>
        </div>
        {!shown.length && <p className="muted">Nothing has been sent yet.</p>}
        {shown.map((r) => (
          <section key={r.roundId} className="v4-lane">
            <h3>{r.title} · {r.channel === "confirmed" ? "Confirmed by your server" : "Waiting for the server"}</h3>
            <ul>
              {meal.lines.filter((l) => l.roundId === r.roundId).map((l) => (
                <li key={l.lineId} className="v4-row">
                  <span>{l.qty} × {DISH_BY_ID[l.dishId]?.name}{l.prep === "vegan" ? " (vegan)" : ""}</span>
                  <span className="muted">{l.audienceIds.length ? audiencesLabel(meal, l.audienceIds) : "table"}{l.note ? ` · ${l.note}` : ""}</span>
                </li>
              ))}
            </ul>
            {r.channel === "shown" && <button type="button" className="primary" onClick={() => onResult(serverConfirm(r.roundId))}>Confirm order</button>}
          </section>
        ))}
        {allergies.length > 0 && (
          <section className="v4-lane">
            <h3>Allergy questions</h3>
            <ul>{allergies.map((c) => <li key={c.id}>{String(c.value).replace("_", " ")} for {typeof c.subject === "object" && "audienceId" in c.subject ? audienceLabel(meal, c.subject.audienceId) : "the table"}</li>)}</ul>
            {holds.map((h) => <button key={h.id} type="button" className="secondary" onClick={() => onResult(releaseHold(h.id))}>Release hold</button>)}
          </section>
        )}
      </div>
    </div>
  );
}
