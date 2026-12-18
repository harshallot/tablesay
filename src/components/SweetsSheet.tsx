"use client";
// "One piece each": the dessert decision for however many want dessert. The count is the only thing the
// diner has to change; everything shown is computed here from the live menu and the draft, and nothing is
// added until they press Add. The table size elsewhere never changes.
import { useEffect, useMemo, useRef, useState } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { addLines, declineOffer, foodTotal, undo, useTable } from "@/lib/table";
import { defaultDessertCount, sweetsDecision, type SweetOption } from "@/lib/sweets";
import { showToast } from "@/lib/toast";
import { headcount } from "@/lib/party";
import { money } from "./marks";

const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const portions = (n: number) => `${n} ${n === 1 ? "portion" : "portions"}`;
const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;

export default function SweetsSheet({ onClose, dishIds }: { onClose: () => void; dishIds?: string[] }) {
  const table = useTable();
  const [count, setCount] = useState(() => defaultDessertCount(table.party));
  const [picked, setPicked] = useState<string | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const subtotal = foodTotal(table);
  const d = useMemo(() => sweetsDecision({ count, party: table.party, subtotal, dishIds }), [count, table.party, subtotal, dishIds]);
  const atTable = headcount(table.party);

  useEffect(() => {
    backRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // One fit: that's the choice. Several: keep the diner's pick if it still fits, otherwise none yet.
  const choice: SweetOption | null =
    d.mode === "one" ? d.fitting[0] : d.mode === "many" ? d.fitting.find((o) => o.dishId === picked) ?? null : null;

  const add = (o: SweetOption) => {
    const id = `sweets-${o.dishId}-${o.portions}-${table.rounds.length}`;
    const r = addLines([{ dishId: o.dishId, qty: o.portions, price: o.price }], {
      id,
      title: `${o.portions} × ${o.name} (${pieces(o.pieces)})`,
      course: "dessert",
    });
    if (!r.ok) {
      showToast(r.problem === "price" ? `The price of ${o.name} has changed. Check it before adding.` : r.problem === "duplicate" ? "Already added." : `${o.name} isn't available right now.`);
      return;
    }
    showToast(`Added ${portions(o.portions)} of ${o.name}`, () => undo());
    onClose();
  };

  const line = (o: SweetOption) => `${o.name} · ${portions(o.portions)} · ${pieces(o.pieces)} · ${money(o.add)}`;
  const impact = (o: SweetOption) => (o.left === null ? `${money(o.total)} total` : `${money(o.total)} total · ${money(o.left)} left`);

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet sweets" role="dialog" aria-modal="true" aria-labelledby="sweets-title">
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="sweets-title">Dessert for {count}</h2>
          <button ref={backRef} className="link" onClick={onClose}>Close</button>
        </div>

        <div className="qty-row">
          <span>
            One piece each{atTable && atTable !== count ? <span className="muted small"> · {atTable} at the table</span> : null}
          </span>
          <div className="stepper" role="group" aria-label="How many want dessert">
            <button type="button" aria-label="One fewer" disabled={count <= 1} onClick={() => setCount((c) => Math.max(1, c - 1))}>−</button>
            <span aria-live="polite">{count}</span>
            <button type="button" aria-label="One more" disabled={count >= 40} onClick={() => setCount((c) => Math.min(40, c + 1))}>+</button>
          </div>
        </div>

        <div className="sweets-body" aria-live="polite">
          {d.options.length === 0 && <p className="muted">None of the desserts that come in pieces suit everyone at the table today. The full dessert menu is still open.</p>}

          {d.mode === "one" && choice && (
            <div className="sweets-lead">
              <p className="pick-name">{line(choice)}</p>
              <p className="small">
                {choice.spare ? `One each, with ${word(choice.spare)} spare.` : "One each."}{" "}
                Food total would be {money(choice.total)}.
              </p>
            </div>
          )}

          {d.mode === "many" && (
            <>
              <p className="small">{d.cap === null ? `Each gives everyone a piece.` : `${d.fitting.length === 2 ? "Both" : "These"} fit for ${word(count)}.`}</p>
              <div role="radiogroup" aria-label="Which dessert">
                {d.fitting.map((o) => (
                  <label key={o.dishId} className="pick sweets-option">
                    <span className="pick-main">
                      <span className="pick-title">
                        <input type="radio" name="sweet" checked={picked === o.dishId} onChange={() => setPicked(o.dishId)} />
                        <span className="pick-name">{line(o)}</span>
                      </span>
                      <span className="pick-meta">{DISH_BY_ID[o.dishId]?.desc}{o.spare ? ` ${word(o.spare)[0].toUpperCase()}${word(o.spare).slice(1)} spare.` : ""}</span>
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}

          {d.mode === "none" && d.options.length > 0 && (
            <p className="small">
              Nothing here fits the {money(d.cap ?? 0)} food budget for {word(count)}. You can change the count, browse the dessert menu, or skip dessert.
            </p>
          )}

          {d.over.length > 0 && d.mode !== "none" && (
            <p className="muted small">{d.over.map((o) => `${o.name} would be ${money(o.over)} over.`).join(" ")}</p>
          )}
        </div>

        <div className="plan-actions">
          {choice ? (
            <>
              <p className="tiny">{impact(choice)}</p>
              <button className="primary block" type="button" onClick={() => add(choice)}>Add {portions(choice.portions)} · {money(choice.add)}</button>
            </>
          ) : d.mode === "many" ? (
            <p className="tiny">Pick one to see what it leaves.</p>
          ) : null}
          <button className="secondary block" type="button" onClick={() => { declineOffer("dessert"); onClose(); }}>No dessert for now</button>
        </div>
      </div>
    </div>
  );
}
