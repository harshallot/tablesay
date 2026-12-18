"use client";
// Full-screen views meant to be handed across the table. Staff text stays in English, the restaurant's
// working language; a line in the guest's language says what is happening.
import { useEffect, useRef } from "react";
import { DISH_BY_ID, RESTAURANT } from "@/data/menu";
import { ALLERGEN_WORDS, strings, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/useLang";
import { foodTotal, prepNote, useTable } from "@/lib/table";
import { money } from "./marks";

function useEscape(onClose: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return ref;
}

/** The order as staff need it: dish, count, the requested preparation and the food subtotal. No names or splits. */
export function ServerView({ onClose }: { onClose: () => void }) {
  const lang = useLang();
  const t = strings(lang);
  const table = useTable();
  const back = useEscape(onClose);
  const food = foodTotal(table);
  return (
    <div className="sheet-backdrop staff-backdrop">
      <div className="sheet full staff" role="dialog" aria-modal="true" aria-labelledby="staff-title" lang="en">
        <div className="sheet-head">
          <button ref={back} className="link" onClick={onClose} lang={lang}>← {t.backToOrder}</button>
          <span className="table-chip">Table {table.table}</span>
        </div>
        <h2 id="staff-title">For your server</h2>
        <p className="muted small">{RESTAURANT.name} · Table {table.table}{table.party.total ? ` · ${table.party.total} guests` : ""}</p>
        <ul className="staff-lines">
          {table.lines.map((l) => {
            const d = DISH_BY_ID[l.dishId];
            if (!d) return null;
            const note = prepNote(l.dishId, l.prep);
            return (
              <li key={l.key}>
                <div className="staff-line"><b>{l.qty} × {d.name}</b><span className="num">{money(d.price * l.qty)}</span></div>
                {d.pieces ? <div className="small muted">{d.pieces * l.qty} pieces{l.qty > 1 ? ` in ${l.qty} portions` : ""}</div> : null}
                {note && <div className="staff-prep">{note}. Requested, kitchen to confirm.</div>}
              </li>
            );
          })}
        </ul>
        <div className="staff-line total"><span>Food subtotal</span><b className="num">{money(food)}</b></div>
        <p className="note" lang={lang}>{t.serverGuide}</p>
      </div>
    </div>
  );
}

/** A guest's allergy question, written so staff can check it with the kitchen. */
export function AllergyQuestion({ allergens, dishIds, onClose }: { allergens: string[]; dishIds: string[]; onClose: () => void }) {
  const lang = useLang();
  const t = strings(lang);
  const en = strings("en");
  const back = useEscape(onClose);
  const word = (a: string, l: Lang) => ALLERGEN_WORDS[l][a] ?? a;
  const names = dishIds.map((id) => DISH_BY_ID[id]?.name).filter(Boolean).join(" and ") || "the dishes they choose";
  const enA = allergens.map((a) => word(a, "en")).join(" and ");
  const guestA = allergens.map((a) => word(a, lang)).join(" and ");
  return (
    <div className="sheet-backdrop staff-backdrop">
      <div className="sheet full staff" role="dialog" aria-modal="true" aria-labelledby="ask-title">
        <div className="sheet-head">
          <button ref={back} className="link" onClick={onClose}>← {t.back}</button>
          <span className="table-chip">{t.table(RESTAURANT.defaultTable)}</span>
        </div>
        <p className="kicker">{t.showYourServer}</p>
        <h2 id="ask-title" lang="en" className="staff-question">{en.staffQuestion(enA, names)}</h2>
        {lang !== "en" && <p className="staff-guest">{t.staffQuestion(guestA, names)}</p>}
        <p className="note">{t.guestNote}</p>
      </div>
    </div>
  );
}
