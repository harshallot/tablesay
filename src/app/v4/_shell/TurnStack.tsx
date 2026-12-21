import { useState } from "react";
import { foldedSummary } from "@/lib/meal/project";
import type { Meal } from "@/lib/meal/types";

/** Skip the empty welcome. Tap answers have host facts even when there was no transcript. */
export function foldedRows(meal: Meal) {
  return meal.turns.flatMap((turn) => {
    if (turn.status !== "folded") return [];
    const answer = turn.facts?.confirmed;
    const did = foldedSummary(meal, turn.turnId);
    const summary = did !== "No changes" ? did
      : answer?.kind === "question" ? answer.prompt : turn.input.text;
    return summary ? [{ id: turn.turnId, summary, draft: turn.input.text || summary }] : [];
  });
}

type Row = ReturnType<typeof foldedRows>[number];

export function FoldedRow({ row, editing, disabled, onEdit, onSend }: {
  row: Row; editing: boolean; disabled: boolean; onEdit: (id: string | null) => void;
  onSend: (text: string, id: string) => void;
}) {
  return (
    <div className="v4-folded" data-state={editing ? "editing" : "folded"}>
      {editing ? (
        <form className="v4-edit-turn" onSubmit={(event) => {
          event.preventDefault();
          const text = String(new FormData(event.currentTarget).get("request") ?? "").trim();
          if (!text || disabled) return;
          onEdit(null);
          if (text !== row.draft.trim()) onSend(text, row.id);
        }}>
          <input autoFocus name="request" required aria-label="Edit request" defaultValue={row.draft} />
          <button type="submit" disabled={disabled}>Send correction</button>
          <button type="button" onClick={() => onEdit(null)}>Cancel</button>
        </form>
      ) : (
        <>
          <span className="v4-summary">{row.summary}</span>
          <button type="button" className="link" disabled={disabled} onClick={() => onEdit(row.id)}>Edit</button>
        </>
      )}
    </div>
  );
}

export function TurnStack({ rows, disabled, onSend }: {
  rows: Row[]; disabled: boolean; onSend: (text: string, id: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (!rows.length) return null;
  return (
    <section className="v4-turn-stack" aria-label="Answered requests" data-state={editing ? "editing" : "folded"}>
      {rows.map((row) => <FoldedRow key={row.id} row={row} editing={editing === row.id}
        disabled={disabled} onEdit={setEditing} onSend={onSend} />)}
    </section>
  );
}
