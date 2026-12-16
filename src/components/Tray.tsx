"use client";
import { useState } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { DietMark, rupees } from "@/lib/library";

export interface TrayLine { dishId: string; qty: number }

export function Tray({
  lines, people, onChange, onClear, onSaveUsual,
}: {
  lines: TrayLine[];
  people: number;
  onChange: (dishId: string, qty: number) => void;
  onClear: () => void;
  onSaveUsual: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [saved, setSaved] = useState(false);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const total = lines.reduce((s, l) => s + (DISH_BY_ID[l.dishId]?.price ?? 0) * l.qty, 0);
  if (!count && !open) return null;
  return (
    <>
      {!open && (
        <button className="tray-bar" onClick={() => setOpen(true)}>
          <span>{count} {count === 1 ? "plate" : "plates"} in your order</span>
          <strong>{rupees(total)}</strong>
        </button>
      )}
      {open && (
        <div className="sheet-backdrop" onClick={() => setOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Your order" onClick={(e) => e.stopPropagation()}>
            {sent ? (
              <div className="sent">
                <h2>Sent to the kitchen</h2>
                <p>This is a demo, so nothing was really ordered. In a restaurant, your server would confirm the order at the table.</p>
                <button className="primary wide" onClick={() => { setSent(false); setOpen(false); onClear(); }}>Done</button>
              </div>
            ) : (
              <>
                <div className="sheet-head">
                  <h2>Your order</h2>
                  <button className="link" onClick={() => setOpen(false)}>Close</button>
                </div>
                {lines.length === 0 && <p className="muted">Nothing here yet.</p>}
                <ul className="tray-lines">
                  {lines.map((l) => {
                    const d = DISH_BY_ID[l.dishId];
                    if (!d) return null;
                    return (
                      <li key={l.dishId}>
                        <DietMark dish={d} />
                        <span className="grow">{d.name}</span>
                        <div className="stepper">
                          <button onClick={() => onChange(l.dishId, l.qty - 1)} aria-label="One less">−</button>
                          <span>{l.qty}</span>
                          <button onClick={() => onChange(l.dishId, l.qty + 1)} aria-label="One more">+</button>
                        </div>
                        <span className="price">{rupees(d.price * l.qty)}</span>
                      </li>
                    );
                  })}
                </ul>
                <div className="bill-row big"><span>Total</span><strong>{rupees(total)}</strong></div>
                {people > 1 && <div className="bill-row"><span>Split {people} ways</span><span>{rupees(total / people)} each</span></div>}
                <p className="muted small">Before taxes and service. Tell your server about any allergy before you order.</p>
                <div className="sheet-actions">
                  <button className="ghost" onClick={() => { onSaveUsual(); setSaved(true); }} disabled={!lines.length}>{saved ? "Saved as our usual" : "Save as our usual"}</button>
                  <button className="primary" onClick={() => setSent(true)} disabled={!lines.length}>Send to kitchen</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
