"use client";
// "Yeh kya hai?": one dish. Price beside the name, one quiet line of facts, the description, and a
// preparation request that stays on the plate it was made for. Loaded only when a row is opened.
import { useEffect, useRef, useState } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { ALLERGEN_WORDS } from "@/lib/i18n";
import { useLang, useStrings } from "@/lib/useLang";
import { addBar, addLines, toggleShortlist, undo, undoRound, useTable, type Prep } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { Heart } from "./icons";
import { DietMark, money } from "./marks";
import { Photo } from "./Photo";

export interface DishSaved { id: string; dishId: string; qty: number; prep: Prep | null }

export default function DishSheet({ dishId, prep: initialPrep = null, onClose, onSaved }: { dishId: string; prep?: Prep | null; onClose: () => void; onSaved?: (s: DishSaved) => void }) {
  const d = DISH_BY_ID[dishId];
  const table = useTable();
  const t = useStrings();
  const lang = useLang();
  const [qty, setQty] = useState(1);
  const [editQty, setEditQty] = useState(false);
  const [prep, setPrep] = useState<Prep | null>(() => (d && initialPrep && (initialPrep === "jain" ? d.jain : d.vegan) === "on_request" ? initialPrep : null));
  const closeRef = useRef<HTMLButtonElement>(null);
  // One opening of the sheet is one add: a second tap, or a tap after a slow close, can't add the plate twice.
  const openId = useRef(`dish-${dishId}-${Date.now().toString(36)}`);
  const saving = useRef(false);
  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  if (!d) return null;
  const saved = table.shortlist.includes(d.id);
  const facts = [
    d.pieces ? `${t.pieces(d.pieces)} ${t.forPeople(d.servesMin, d.servesMax)}` : `${d.portion}${d.alcohol ? "" : ` ${t.forPeople(d.servesMin, d.servesMax)}`}`,
    t.heat[d.spice],
  ].filter(Boolean).join(" · ");
  const change = prep === "jain" ? d.jainChange : prep === "vegan" ? d.veganChange : null;
  const offers: Prep[] = (["jain", "vegan"] as const).filter((p) => (p === "jain" ? d.jain : d.vegan) === "on_request");
  const word = (a: string) => ALLERGEN_WORDS[lang][a] ?? a;
  const listed = d.allergens.map(word);
  const listedText = listed.length ? listed[0][0].toUpperCase() + listed.join(", ").slice(1) : "";
  const held = table.party.allergies.map((a) => a.allergen).filter((a) => d.allergens.includes(a));

  const addIt = () => {
    if (d.alcohol) {
      for (let i = 0; i < qty; i++) addBar(d.id);
      showToast(`${qty} × ${d.name}`, () => { for (let i = 0; i < qty; i++) undo(); });
      return onClose();
    }
    if (saving.current) return;
    saving.current = true;
    // The same checked path as every other add: today's price, availability and the preparation rule.
    const id = openId.current;
    const r = addLines([{ dishId: d.id, qty, prep, price: d.price }], { id, title: `${qty} × ${d.name}`, course: "dish", held });
    if (!r.ok && r.problem !== "duplicate") {
      saving.current = false;
      return showToast(r.problem === "held" ? t.allergyHeld(word(held[0])) : t.unavailable(d.name));
    }
    // Opened from the guide, the guide shows what was saved; from the menu, a toast does.
    if (onSaved) onSaved({ id, dishId: d.id, qty, prep });
    else showToast(t.added(qty, d.name, prep ? t.prepTag[prep] : ""), () => undoRound(id));
    onClose();
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet dish-sheet" role="dialog" aria-modal="true" aria-labelledby="dish-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <button ref={closeRef} className="link" onClick={onClose}>← {d.category}</button>
          <span className="head-side">
            <button className={`icon-btn heart ${saved ? "on" : ""}`} aria-pressed={saved} aria-label={saved ? t.saved : t.save} onClick={() => toggleShortlist(d.id)}>
              <Heart on={saved} />
            </button>
            <span className="table-chip">{t.table(table.table)}</span>
          </span>
        </div>
        <Photo dishId={d.id} name={d.name} eager />
        <div className="focus-title">
          <h2 id="dish-title"><DietMark dish={d} /> {d.name}</h2>
          <span className="price big">{money(d.price)}</span>
        </div>
        <p className="focus-meta">{facts}</p>
        <p className="focus-taste">{d.desc}</p>

        {offers.length > 0 && !prep && d.available && (
          <div className="prep-links">
            {offers.map((p) => (
              <button key={p} className="link small" onClick={() => setPrep(p)}>{p === "jain" ? t.requestJain : t.requestVegan}</button>
            ))}
          </div>
        )}
        {prep && (
          <div className="prep-box">
            <div className="prep-head">
              <b>{prep === "jain" ? t.jainRequested : t.veganRequested}</b>
              <button className="link small" onClick={() => setPrep(null)}>{t.change}</button>
            </div>
            {change && <p>{change}</p>}
            <p className="small muted">{t.confirmPrep}</p>
          </div>
        )}

        <p className="small muted">{listed.length ? t.allergenLine(listedText) : t.noAllergenLine}</p>
        {held.length > 0 && <p className="note allergy">{t.allergyHeld(word(held[0]))}</p>}

        {!d.available ? (
          <p className="note">{t.notToday}</p>
        ) : held.length > 0 ? null : (
          <>
            {editQty ? (
              <div className="qty-row">
                <div className="stepper" role="group" aria-label={t.quantity}>
                  <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="−1">−</button>
                  <span className="num" aria-live="polite">{qty}</span>
                  <button onClick={() => setQty(Math.min(20, qty + 1))} aria-label="+1">+</button>
                </div>
              </div>
            ) : (
              <button className="link small" onClick={() => setEditQty(true)}>{t.changeQty}</button>
            )}
            <button className="primary wide add-main" onClick={addIt}>
              {d.alcohol ? t.addBar : t.addPlate(qty, prep, d.price * qty)}
            </button>
            <p className="tiny muted center">{prep ? t.prepNote : t.addNote}</p>
          </>
        )}
      </div>
    </div>
  );
}
