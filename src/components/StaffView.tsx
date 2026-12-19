"use client";
// Full-screen views meant to be handed across the table. Staff text stays in English, the restaurant's
// working language; a line in the guest's language says what is happening.
import { useEffect, useRef } from "react";
import { DISH_BY_ID, RESTAURANT } from "@/data/menu";
import { ALLERGEN_WORDS, strings, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/useLang";
import { foodTotal, getTable, lineCheck, linePrice, lineRequest, prepNote, splitPlaced, useTable, type DraftLine } from "@/lib/table";
import { money } from "./marks";
import { mark } from "@/lib/telemetry";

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

function StaffLines({ lines }: { lines: DraftLine[] }) {
  return (
    <ul className="staff-lines">
      {lines.map((l) => {
        const d = DISH_BY_ID[l.dishId];
        if (!d) return null;
        const kitchen = prepNote(l.dishId, l.prep);
        const asked = lineRequest(l);
        return (
          <li key={l.key}>
            <div className="staff-line"><b>{l.qty} × {d.name}</b><span className="num">{money(linePrice(l) * l.qty)}</span></div>
            {d.pieces && d.pieces > 1 ? <div className="small muted">{d.pieces * l.qty} pieces{l.qty > 1 ? ` in ${l.qty} portions` : ""}</div> : null}
            {asked && <div className="staff-prep">{asked}.{kitchen && l.prep ? ` ${kitchen}.` : ""}</div>}
            {lineCheck(getTable().lines.find((x) => x.key === l.key) ?? l) && <div className="staff-prep">The guest still has to confirm this line.</div>}
          </li>
        );
      })}
    </ul>
  );
}
const sum = (lines: DraftLine[]) => lines.reduce((t, l) => t + linePrice(l) * l.qty, 0);

/**
 * The order as staff need it: dish, count, the requested preparation and the food subtotal. No names or splits.
 * When the table said they already ordered some of it with their server, the new request comes first and the
 * earlier plates sit folded underneath, so nothing is ordered twice. Opening this screen sends nothing.
 */
export function ServerView({ onClose }: { onClose: () => void }) {
  const lang = useLang();
  const t = strings(lang);
  const table = useTable();
  const back = useEscape(onClose);
  const food = foodTotal(table);
  const { fresh, earlier } = splitPlaced(table);
  useEffect(() => mark("server-view"), []);
  return (
    <div className="sheet-backdrop staff-backdrop">
      <div className="sheet full staff" role="dialog" aria-modal="true" aria-labelledby="staff-title" lang="en">
        <div className="sheet-head">
          <button ref={back} className="link" onClick={onClose} lang={lang}>← {t.backToOrder}</button>
          <span className="table-chip">Table {table.table}</span>
        </div>
        <h2 id="staff-title">For your server</h2>
        <p className="muted small">{RESTAURANT.name} · Table {table.table}{table.party.total ? ` · ${table.party.total} guests` : ""}</p>
        {table.questions.length > 0 && (
          // Questions sit above the order and outside the priced list: they are never billed.
          <div className="staff-questions">
            <h3>The table asks</h3>
            <ul>{table.questions.map((q) => <li key={q.id}>{q.text}</li>)}</ul>
          </div>
        )}
        {earlier.length > 0 ? (
          <>
            <h3 className="staff-section"><span>New request</span><span className="num">{money(sum(fresh))}</span></h3>
            {fresh.length ? <StaffLines lines={fresh} /> : <p className="muted small">Nothing new since the last order.</p>}
            <details className="staff-earlier">
              <summary><span>Already ordered with server</span><span className="num">{money(sum(earlier))}</span></summary>
              <StaffLines lines={earlier} />
            </details>
            <div className="staff-line total"><span>Meal subtotal</span><b className="num">{money(food)}</b></div>
          </>
        ) : (
          <>
            <StaffLines lines={table.lines} />
            <div className="staff-line total"><span>Food subtotal</span><b className="num">{money(food)}</b></div>
          </>
        )}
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
