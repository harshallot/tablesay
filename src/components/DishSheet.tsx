"use client";
// "What is this?": one dish. Price beside the name, one quiet line of facts, the description, and a
// preparation request that stays on the plate it was made for. Loaded only when a row is opened.
import { useEffect, useRef, useState } from "react";
import { DISH_BY_ID, jainOk, jainVersion, regularVersion } from "@/data/menu";
import { openHold } from "@/lib/hold";
import { addProblemText } from "@/lib/addProblem";
import { ALLERGEN_WORDS } from "@/lib/i18n";
import { useLang, useStrings } from "@/lib/useLang";
import { addBar, addLines, toggleShortlist, undo, undoRound, useTable, type Prep } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { Heart } from "./icons";
import { DietMark, money } from "./marks";
import { Photo } from "./Photo";

export interface DishSaved { id: string; dishId: string; qty: number; prep: Prep | null }

export default function DishSheet({ dishId: openedId, prep: initialPrep = null, onClose, onSaved }: { dishId: string; prep?: Prep | null; onClose: () => void; onSaved?: (s: DishSaved) => void }) {
  // The sheet can move to the other dish in a family (regular and its listed Jain version) without closing.
  const [dishId, setDishId] = useState(openedId);
  const d = DISH_BY_ID[dishId];
  const table = useTable();
  const t = useStrings();
  const lang = useLang();
  const [qty, setQty] = useState(1);
  const [editQty, setEditQty] = useState(false);
  const [prep, setPrep] = useState<Prep | null>(() => (d && initialPrep === "vegan" && d.vegan === "on_request" ? "vegan" : null));
  const closeRef = useRef<HTMLButtonElement>(null);
  // One opening of the sheet is one add: a second tap, or a tap after a slow close, can't add the plate twice.
  const openId = useRef(`dish-${openedId}-${Date.now().toString(36)}`);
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
  const change = prep === "vegan" ? d.veganChange : null;
  const offers: Prep[] = d.vegan === "on_request" ? ["vegan"] : [];
  // The other dish in this dish's family: the Jain version of a regular dish, or the regular one of a Jain dish.
  const sibling = jainOk(d) ? regularVersion(d) : jainVersion(d);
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
      if (r.problem === "diet" && r.rule) {
        onClose();
        return openHold({ dishId: d.id, qty, rule: r.rule });
      }
      return showToast(r.problem === "held" ? t.allergyHeld(word(held[0])) : addProblemText(r));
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

        {sibling && sibling.id !== d.id && (
          <p className="small">
            <button type="button" className="link small" onClick={() => { setDishId(sibling.id); setPrep(null); setQty(1); openId.current = `dish-${sibling.id}-${Date.now().toString(36)}`; }}>
              {jainOk(sibling) ? `Also on the Jain menu: ${sibling.name} · ${money(sibling.price)}` : `Regular version: ${sibling.name} · ${money(sibling.price)}`}
            </button>
            {!sibling.available && <span className="muted"> (sold out)</span>}
          </p>
        )}
        {offers.length > 0 && !prep && d.available && (
          <div className="prep-links">
            {offers.map((p) => (
              <button key={p} className="link small" onClick={() => setPrep(p)}>{t.requestVegan}</button>
            ))}
          </div>
        )}
        {prep && (
          <div className="prep-box">
            <div className="prep-head">
              <b>{t.veganRequested}</b>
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
