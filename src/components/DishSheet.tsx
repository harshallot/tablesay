"use client";
// "Yeh kya hai?": one dish, in full. Loaded only when a row is opened.
import { useEffect, useRef, useState } from "react";
import { DISH_BY_ID, SPICE_LABEL, type Dish } from "@/data/menu";
import { addBar, addDish, toggleShortlist, undo, useTable } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { Heart } from "./icons";
import { DietMark, money } from "./marks";
import { Photo } from "./Photo";

const ALLERGEN_NAMES: Record<string, string> = { milk: "milk", wheat: "wheat", soy: "soy", egg: "egg", tree_nut: "tree nuts", mustard: "mustard", sesame: "sesame", peanut: "peanut", fish: "fish", crustacean: "shellfish", barley: "barley", gluten: "gluten", mollusc: "molluscs", celery: "celery", sulphite: "sulphites" };

function dietLines(d: Dish): string[] {
  const out: string[] = [];
  out.push(d.veg === "yes" ? "Veg" : d.veg === "no" ? (d.ingredient === "egg" ? "Non-veg (egg)" : "Non-veg") : "Veg status not listed. Ask your server.");
  if (d.jain === "yes") out.push("Jain as served");
  else if (d.jain === "on_request") out.push(`Jain on request${d.jainChange ? `: ${d.jainChange}` : ""}`);
  if (d.vegan === "yes") out.push("Vegan as served");
  else if (d.vegan === "on_request") out.push(`Vegan on request${d.veganChange ? `: ${d.veganChange}` : ""}`);
  return out;
}

export default function DishSheet({ dishId, onClose }: { dishId: string; onClose: () => void }) {
  const d = DISH_BY_ID[dishId];
  const table = useTable();
  const [qty, setQty] = useState(1);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  if (!d) return null;
  const saved = table.shortlist.includes(d.id);
  const serves = d.servesMin === d.servesMax ? `${d.servesMin}` : `${d.servesMin}–${d.servesMax}`;
  const pairs = d.pairs.map((id) => DISH_BY_ID[id]).filter((p) => p && !p.alcohol);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="dish-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="dish-title" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><DietMark dish={d} /> {d.name}</h2>
          <button ref={closeRef} className="link" onClick={onClose}>Close</button>
        </div>
        <Photo dishId={d.id} name={d.name} eager />
        <p style={{ margin: "0 0 8px", lineHeight: 1.45 }}>{d.desc}</p>
        <div className="facts">
          <div className="fact"><b>Price</b><span className="num">{money(d.price)}</span></div>
          <div className="fact"><b>Portion</b>{d.portion}</div>
          <div className="fact"><b>Heat</b>{d.spice === "n/a" ? "Not listed" : SPICE_LABEL[d.spice]}</div>
          <div className="fact"><b>{d.alcohol ? "For" : "Serves"}</b>{d.alcohol ? "Drinkers only" : `${serves} ${d.servesMax === 1 ? "person" : "people"}`}</div>
        </div>
        <div className="fact" style={{ marginBottom: 8 }}>
          <b>Diet</b>
          {dietLines(d).map((l) => <div key={l}>{l}</div>)}
        </div>
        <p className="small muted">
          {d.allergens.length
            ? `Our notes list ${d.allergens.map((a) => ALLERGEN_NAMES[a] ?? a).join(", ")}. These notes aren't verified, so please check with the kitchen for any allergy.`
            : "No allergen notes for this dish. That doesn't mean it's free of anything, so please check with the kitchen for any allergy."}
        </p>
        {pairs.length > 0 && (
          <div className="field">
            <span className="label">Goes well with</span>
            <div className="chips">{pairs.map((p) => <span key={p.id} className="chip small">{p.name}</span>)}</div>
          </div>
        )}
        {!d.available ? (
          <p className="note">Not available today.</p>
        ) : (
          <>
            <div className="qty-row">
              <div className="stepper" role="group" aria-label="How many">
                <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="One less">−</button>
                <span className="num" aria-live="polite">{qty}</span>
                <button onClick={() => setQty(Math.min(20, qty + 1))} aria-label="One more">+</button>
              </div>
              <span className="price">{money(d.price * qty)}</span>
            </div>
            <div className="row-actions">
              <button className={`secondary ${saved ? "heart on" : ""}`} aria-pressed={saved} onClick={() => toggleShortlist(d.id)} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                <span style={{ width: 20, height: 20, display: "inline-flex" }}><Heart on={saved} /></span> {saved ? "Saved" : "Save idea"}
              </button>
              <button
                className="primary"
                onClick={() => {
                  if (d.alcohol) for (let i = 0; i < qty; i++) addBar(d.id);
                  else addDish(d.id, qty);
                  showToast(d.alcohol ? `${qty} × ${d.name} added to the bar tally` : `${qty} × ${d.name} added`, () => {
                    for (let i = 0; i < (d.alcohol ? qty : 1); i++) undo();
                  });
                  onClose();
                }}
              >
                {d.alcohol ? "Add to bar tally" : `Add ${qty}`}
              </button>
            </div>
            <p className="tiny muted" style={{ textAlign: "center" }}>Adds to your draft order. Your server takes the real order.</p>
          </>
        )}
      </div>
    </div>
  );
}
