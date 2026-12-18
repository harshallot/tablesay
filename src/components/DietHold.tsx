"use client";
// A tapped dish the table's own rule doesn't allow. Nothing was added: the diner picks a dish that fits,
// says the rule doesn't cover everyone (then the dish goes in), or leaves it. Same sheet from every add path.
import { useEffect, useRef } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { closeHold, useHold } from "@/lib/hold";
import { eligibleSwaps } from "@/lib/orderText";
import { relaxRule } from "@/lib/party";
import { addOne, getTable, setParty, undo } from "@/lib/table";
import { addProblemText } from "@/lib/addProblem";
import { showToast } from "@/lib/toast";
import { DietMark, money } from "./marks";

export function DietHold() {
  const hold = useHold();
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (hold) firstRef.current?.focus();
  }, [hold]);
  if (!hold) return null;
  const d = DISH_BY_ID[hold.dishId];
  if (!d) return null;
  const swaps = eligibleSwaps(d.id, hold.rule);
  const add = (dishId: string) => {
    const r = addOne(dishId, hold.qty);
    closeHold();
    if (r.ok) showToast(`${DISH_BY_ID[dishId].name} added`, () => undo());
    else showToast(addProblemText(r));
  };
  const relax = () => {
    // The table's description is corrected first, as its own step; then the dish goes in.
    setParty(relaxRule(getTable().party, hold.rule));
    add(d.id);
  };
  const why = hold.rule === "jain" ? `Your table said everyone is Jain. ${d.name} isn't on the Jain menu.` : `Your table said everyone eats veg. ${d.name} isn't vegetarian.`;
  return (
    <div className="sheet-backdrop" onClick={closeHold}>
      <div className="sheet hold-sheet" role="dialog" aria-modal="true" aria-labelledby="hold-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <h2 id="hold-title">{d.name} wasn&apos;t added</h2>
        <p>{why}</p>
        {swaps.length > 0 && (
          <ul className="hold-swaps">
            {swaps.map((id, k) => {
              const x = DISH_BY_ID[id];
              return (
                <li key={id}>
                  <button ref={k === 0 ? firstRef : undefined} type="button" className="secondary wide hold-swap" onClick={() => add(id)}>
                    <span><DietMark dish={x} /> Add {x.name}</span>
                    <span className="price">{money(x.price * hold.qty)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button ref={swaps.length ? undefined : firstRef} type="button" className="link" onClick={relax}>
          {hold.rule === "jain" ? `One of us isn't Jain. Add ${d.name}` : `Someone eats non-veg. Add ${d.name}`}
        </button>
        <button type="button" className="link" onClick={closeHold}>Skip it</button>
      </div>
    </div>
  );
}
