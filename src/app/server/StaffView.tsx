"use client";
import { useEffect, useRef, useState } from "react";
import { staffAction, type StaffAction } from "@/lib/meal/dispatch";
import { audiencesLabel, dishName } from "@/lib/meal/labels";
import { hydrateMeal, useMeal } from "@/lib/meal/store";
import type { Meal } from "@/lib/meal/types";

export function StaffView() {
  const meal = useMeal((m) => m);
  const [message, setMessage] = useState("");
  useEffect(() => { hydrateMeal(); }, []);
  if (meal.table === "server") return null;
  return (
    <>
      <h2>Table {meal.table}</h2>
      <p>Check the details with the table. Each action needs your staff PIN.</p>
      <p role="status">{message}</p>
      <StaffReview key={meal.stamp} meal={meal} onMessage={setMessage} />
    </>
  );
}

export function StaffReview({ meal, onMessage }: { meal: Meal; onMessage: (text: string) => void }) {
  const rounds = meal.rounds.filter((r) => r.channel !== "draft");
  const holds = meal.holds.filter((h) => h.reason === "allergy");
  const [selected, select] = useState<StaffAction | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  // A PIN belongs to this prompt only. Discard it on timeout, handoff or a change to the meal.
  useEffect(() => {
    if (!selected) return;
    const close = () => { request.current?.abort(); select(null); setBusy(false); };
    const timer = setTimeout(close, 60_000);
    document.addEventListener("visibilitychange", close);
    window.addEventListener("pagehide", close);
    return () => {
      request.current?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", close);
      window.removeEventListener("pagehide", close);
    };
  }, [selected]);

  function approval(action: StaffAction, label: string) {
    const current = action.kind === "releaseHold"
      ? selected?.kind === action.kind && selected.holdId === action.holdId
      : selected?.kind === action.kind && selected.roundId === action.roundId;
    if (!current) return <button className="secondary" disabled={busy} onClick={() => { onMessage(""); select(action); }}>{label}</button>;
    return (
      <form autoComplete="off" onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const input = event.currentTarget.querySelector("input")!;
        const ctrl = new AbortController();
        request.current = ctrl;
        setBusy(true);
        const result = staffAction(action, meal, input.value, ctrl.signal);
        input.value = "";
        const outcome = await result;
        if (ctrl.signal.aborted && !outcome.ok) return;
        setBusy(false);
        select(null);
        onMessage(outcome.ok ? outcome.label! : outcome.problem === "not_server_view" ? "Incorrect PIN. Nothing changed."
          : outcome.problem === "stale" ? "The order changed. Check it again." : "Couldn’t authorize this action. Check the order and try again in a minute.");
      }}>
        <label>Staff PIN<input required autoFocus type="password" inputMode="numeric" pattern="[0-9]{8,12}" maxLength={12} autoComplete="one-time-code" /></label>
        <button type="submit" className="primary" disabled={busy}>{busy ? "Checking…" : label}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => select(null)}>Cancel</button>
      </form>
    );
  }

  return (
    <>
      {holds.map((h) => {
        const allergy = meal.constraints.find((c) => c.id === h.constraintId && c.type === "allergy");
        if (h.releasedAt && !allergy) return null;
        return (
          <section key={h.id}>
            <h3>{h.releasedAt ? "Allergy · Hold released" : "Allergy hold"}</h3>
            <p>{allergy ? String(allergy.value).replaceAll("_", " ") : "Unknown allergy"} for {h.scope === "table" ? "the table" : audiencesLabel(meal, h.scope.audienceIds)}</p>
            {allergy && !h.releasedAt && approval({ kind: "releaseHold", holdId: h.id }, "Release hold")}
          </section>
        );
      })}
      {!rounds.length && <p>Nothing has been sent yet.</p>}
      {rounds.map((r) => (
        <section key={r.roundId}>
          <h3>{r.title} · {r.channel === "confirmed" ? "Confirmed by your server" : "Waiting for the server"}</h3>
          <ul>
            {meal.lines.filter((l) => l.roundId === r.roundId).map((l) => (
              <li key={l.lineId}>
                <strong>{l.qty} × {dishName(l.dishId)}{l.prep === "vegan" ? " (vegan)" : ""}</strong>
                <div className="muted">{audiencesLabel(meal, l.audienceIds)}{l.note ? ` · ${l.note}` : ""}</div>
              </li>
            ))}
          </ul>
          {r.channel === "shown" && approval({ kind: "serverConfirm", roundId: r.roundId }, "Confirm order")}
        </section>
      ))}
    </>
  );
}
