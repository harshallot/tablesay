"use client";
// The draft order: food by course, a bread tally by name, a drinkers-only bar tally, a running estimate
// and "our usual". Nothing here goes to the kitchen; the server confirms the real order.
import { useEffect, useMemo, useRef, useState } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { eachLabel } from "@/lib/allocate";
import { headcount, looksLikeBreadAsk, parseBreads } from "@/lib/party";
import {
  addDish, addName, assignBar, barTotal, clearOrder, clearReview, foodTotal, readUsual, removeBar, restoreUsual,
  dropQuestion, fixLine, lineCheck, linePrice, lineRequest, saveUsual, splitPlaced, stepLine, setLineWho, setParty, undo, useTable,
  type DraftLine, type OpResult,
} from "@/lib/table";
import { openHold } from "@/lib/hold";
import { addProblemText } from "@/lib/addProblem";
import { startFresh } from "@/lib/stores";
import { showToast } from "@/lib/toast";
import { useStrings } from "@/lib/useLang";
import { DietMark, money } from "./marks";
import { useAmountCue } from "@/lib/motion/feedback";
import { ServerView } from "./StaffView";

const GROUPS: [string, (c: string) => boolean][] = [
  ["Starters and snacks", (c) => c === "starter" || c === "snack"],
  ["Mains", (c) => c === "main" || c === "side"],
  ["Breads", (c) => c === "bread"],
  ["Drinks", (c) => c === "drink"],
  ["Desserts", (c) => c === "dessert"],
];

export default function OrderSheet({ onClose, onPlanMains, startOnServer = false }: { onClose: () => void; onPlanMains: () => void; startOnServer?: boolean }) {
  const t = useTable();
  const s = useStrings();
  const [staff, setStaff] = useState(startOnServer);
  const [breadText, setBreadText] = useState("");
  const [lastBreads, setLastBreads] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [hasUsual, setHasUsual] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const people = Math.max(1, headcount(t.party) || t.names.length || 1);
  const [splitN, setSplitN] = useState(people);
  useEffect(() => setSplitN(people), [people]);
  useEffect(() => {
    closeRef.current?.focus();
    setHasUsual(Boolean(readUsual().usual));
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const food = foodTotal(t);
  const bar = barTotal(t);
  const placed = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of splitPlaced(t).earlier) m.set(l.key, l.qty);
    return m;
  }, [t]);
  const placedQty = (l: { key: string }) => placed.get(l.key) ?? 0;
  const split = useMemo(() => splitPlaced(t), [t]);
  const newTotal = split.fresh.reduce((sum, l) => sum + linePrice(l) * l.qty, 0);
  /** A stepper or fix that didn't go in says why; a table rule opens the hold sheet. */
  const report = (r: OpResult, dishId: string) => {
    if (r.ok) return;
    if (r.problem === "diet" && r.rule) return openHold({ dishId, qty: 1, rule: r.rule });
    showToast(addProblemText(r));
  };
  /** A line that needs the diner before the server sees it: a moved price, a sold-out dish, an older Jain request. */
  const checkFor = (l: DraftLine) => {
    const c = lineCheck(l, t);
    if (!c) return null;
    const d = DISH_BY_ID[l.dishId];
    const act = (label: string, a: Parameters<typeof fixLine>[1], primary = false) => (
      <button type="button" className={primary ? "secondary small" : "link small"} onClick={() => report(fixLine(l.key, a), l.dishId)}>{label}</button>
    );
    const body =
      c.kind === "price" ? <>The price of {d.name} is now {money(c.now)} (was {money(c.was)}). {act(`Keep at ${money(c.now)}`, "reprice", true)} {act("Remove", "remove")}</>
      : c.kind === "soldout" ? <>{d.name} is sold out right now. {act("Remove", "remove", true)}</>
      : c.kind === "jain-split" ? <>An earlier version saved {l.qty} × {d.name} as Jain. Which should it be? {act(`All ${l.qty} ${DISH_BY_ID[c.jainId].name}`, "jain-all", true)} {act(`All ${l.qty} regular`, "regular-all")} {act("Remove", "remove")}</>
      : <>An earlier version asked for {d.name} as Jain, and it isn&apos;t on the Jain menu. {act("Keep it regular", "regular-all", true)} {act("Remove", "remove")}</>;
    return <p className="note line-check" role="status">{body}</p>;
  };
  const barByName = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of t.bar) if (b.who) m.set(b.who, (m.get(b.who) ?? 0) + DISH_BY_ID[b.dishId].price);
    return m;
  }, [t.bar]);
  const unassignedBar = t.bar.filter((b) => !b.who).reduce((s, b) => s + DISH_BY_ID[b.dishId].price, 0);
  const hasStarters = t.lines.some((l) => ["starter", "snack"].includes(DISH_BY_ID[l.dishId]?.course));
  const hasMains = t.lines.some((l) => DISH_BY_ID[l.dishId]?.course === "main");

  const addBreads = () => {
    const asks = parseBreads(breadText, lastBreads);
    if (!asks.length) {
      showToast("Try “One garlic naan for Harshal” or “One more naan”.");
      return;
    }
    for (const a of asks) {
      if (a.who) addName(a.who);
      addDish(a.dishId, a.qty, a.who);
    }
    setLastBreads(asks.map((a) => a.dishId));
    setBreadText("");
    const n = asks.reduce((s, a) => s + a.qty, 0);
    showToast(`${n} ${n === 1 ? "bread" : "breads"} added`, () => asks.forEach(() => undo()));
  };

  const who = (value: string | null, onChange: (v: string | null) => void, label: string) => (
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{label.startsWith("Who") ? "Not assigned" : "Table"}</option>
      {t.names.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="order-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="order-title">{s.yourOrder} · {s.table(t.table)}</h2>
          <button ref={closeRef} className="link" onClick={onClose}>Close</button>
        </div>
        {t.review.length > 0 && (
          <div className="note">
            These saved items aren&apos;t on today&apos;s menu: {t.review.join(", ")}.{" "}
            <button className="link small" onClick={clearReview}>OK</button>
          </div>
        )}
        {t.questions.length > 0 && (
          <div className="note order-questions">
            <b>For your server, not on the bill</b>
            <ul>
              {t.questions.map((q) => (
                <li key={q.id}><span>{q.text}</span> <button className="link small" onClick={() => dropQuestion(q.id)} aria-label={`Remove: ${q.text}`}>Remove</button></li>
              ))}
            </ul>
          </div>
        )}
        {(t.lines.length > 0 || t.questions.length > 0) && (
          <button className="primary wide show-server" onClick={() => setStaff(true)}>{s.showServer}</button>
        )}
        {!t.lines.length && !t.bar.length && <p className="muted">Nothing here yet. Tap + on any dish, or let us help you order.</p>}

        {split.earlier.length > 0 && (
          <h3 className="order-split"><span>New request</span><span className="num">{money(newTotal)}</span></h3>
        )}
        {split.earlier.length > 0 && !split.fresh.length && <p className="muted small">Nothing new since you ordered with your server.</p>}
        {GROUPS.map(([title, test]) => {
          // With an earlier order placed, the list shows only what is new; the earlier plates fold away below.
          const lines = t.lines.filter((l) => test(DISH_BY_ID[l.dishId]?.course ?? "") && l.qty - placedQty(l) > 0);
          if (!lines.length) return null;
          const perPerson = title === "Breads";
          return (
            <div className="order-group" key={title}>
              <h3>{title}</h3>
              {lines.map((l) => {
                const d = DISH_BY_ID[l.dishId];
                return (
                  <div className="order-line" key={l.key}>
                    <DietMark dish={d} />
                    <div>
                      <div>{d.name}</div>
                      {lineRequest(l) && <span className="line-prep">{lineRequest(l)}</span>}
                      {perPerson || l.who ? who(l.who, (v) => setLineWho(l.key, v), `For whom: ${d.name}`) : <div className="who">{d.portion}</div>}
                    </div>
                    <div className="stepper" role="group" aria-label={`${d.name} quantity`}>
                      <button onClick={() => report(stepLine(l.key, -1), l.dishId)} aria-label={`One less ${d.name}`}>−</button>
                      <span className="num">{l.qty - placedQty(l)}</span>
                      <button onClick={() => report(stepLine(l.key, 1), l.dishId)} aria-label={`One more ${d.name}`}>+</button>
                    </div>
                    <span className="price">{money(linePrice(l) * (l.qty - placedQty(l)))}</span>
                    {checkFor(l)}
                  </div>
                );
              })}
            </div>
          );
        })}
        {split.earlier.length > 0 && (
          <details className="order-earlier">
            <summary><span>Already ordered with server</span><span className="num">{money(food - newTotal)}</span></summary>
            <ul className="saved-lines">
              {split.earlier.map((l) => (
                <li key={l.key}><span>{l.qty} × {DISH_BY_ID[l.dishId]?.name}{lineRequest(l) ? <span className="muted"> · {lineRequest(l)}</span> : null}</span><span className="num">{money(linePrice(l) * l.qty)}</span></li>
              ))}
            </ul>
          </details>
        )}

        {(hasMains || hasStarters) && (
          <div className="field">
            <label htmlFor="bread-ask">Breads by name</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input id="bread-ask" className="text" value={breadText} onChange={(e) => setBreadText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addBreads()} placeholder="One garlic naan for Harshal, two butter roti for Rahul" />
              <button className="secondary" onClick={addBreads} disabled={!breadText.trim() || !looksLikeBreadAsk(breadText)}>Add</button>
            </div>
          </div>
        )}

        {hasStarters && !hasMains && (
          <button className="secondary wide" onClick={onPlanMains} style={{ marginTop: 8 }}>How hungry are you? Plan mains</button>
        )}

        {t.bar.length > 0 && (
          <div className="order-group">
            <h3>Bar tally · drinkers only</h3>
            {t.bar.map((b) => {
              const d = DISH_BY_ID[b.dishId];
              return (
                <div className="order-line" key={b.key}>
                  <DietMark dish={d} />
                  <div>
                    <div>{d.name}</div>
                    {who(b.who, (v) => assignBar(b.key, v), `Who's having the ${d.name}`)}
                  </div>
                  <button className="link small" onClick={() => removeBar(b.key)} aria-label={`Remove ${d.name}`}>Remove</button>
                  <span className="price">{money(d.price)}</span>
                </div>
              );
            })}
            {!t.names.length && <p className="small muted">Add names below to say who&apos;s having which drink.</p>}
          </div>
        )}

        <div className="field">
          <span className="label">Names (optional)</span>
          <div className="chips">
            {t.names.map((n) => <span key={n} className="chip small">{n}</span>)}
            <input className="text" style={{ width: 160, minHeight: 40, padding: "6px 12px" }} aria-label="Add a name" placeholder="Add a name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { addName(newName); setNewName(""); } }} />
          </div>
        </div>

        <div className="totals" aria-live="polite">
          {split.earlier.length > 0 && <div className="bill-row"><span>New request</span><strong>{money(newTotal)}</strong></div>}
          {split.earlier.length > 0 && <div className="bill-row"><span>Already ordered with server</span><strong>{money(food - newTotal)}</strong></div>}
          <div className="bill-row"><span>{split.earlier.length > 0 ? "Meal subtotal" : "Food"}</span><FoodTotal value={food} /></div>
          <div className="bill-row">
            <span>
              Food split evenly (estimate) between{" "}
              <span className="stepper" style={{ verticalAlign: "middle" }}>
                <button aria-label="One fewer person" onClick={() => setSplitN(Math.max(1, splitN - 1))}>−</button>
                <span className="num">{splitN}</span>
                <button aria-label="One more person" onClick={() => setSplitN(Math.min(40, splitN + 1))}>+</button>
              </span>
            </span>
            <strong>{eachLabel(food, splitN)} each</strong>
          </div>
          {t.bar.length > 0 && (
            <>
              <div className="bill-row"><span>Bar, drinkers only</span><strong>{money(bar)}</strong></div>
              {[...barByName].map(([n, v]) => <div className="bill-row small" key={n}><span>{n}&apos;s drinks</span><span className="num">{money(v)}</span></div>)}
              {unassignedBar > 0 && <div className="bill-row small warn"><span>Drinks not yet assigned</span><span className="num">{money(unassignedBar)}</span></div>}
            </>
          )}
          <div className="bill-row" style={{ borderTop: "1px solid var(--line)", marginTop: 6, paddingTop: 8 }}><span>Running estimate</span><strong>{money(food + bar)}</strong></div>
          <p className="tiny muted" style={{ margin: "6px 0 0" }}>Taxes and service charge aren&apos;t known here. The restaurant&apos;s bill is final; this is an estimate.</p>
        </div>

        <div className="field">
          <span className="label">Shared starters</span>
          <div className="counter">
            <span>Pieces a head</span>
            <span className="stepper">
              <button aria-label="Fewer pieces a head" onClick={() => setParty({ ...t.party, piecesEach: Math.max(1, t.party.piecesEach - 1) })}>−</button>
              <span className="num">{t.party.piecesEach}</span>
              <button aria-label="More pieces a head" onClick={() => setParty({ ...t.party, piecesEach: Math.min(8, t.party.piecesEach + 1) })}>+</button>
            </span>
          </div>
          <p className="tiny muted">Used when we count plates for a round. Portions vary by dish.</p>
        </div>

        <div className="row-actions">
          <button className="secondary" disabled={!t.lines.length} onClick={() => { const n = saveUsual(); showToast(n ? "Saved as our usual. Drinks with alcohol aren't saved." : "Couldn't save on this phone."); setHasUsual(n > 0); }}>Save as our usual</button>
          <button className="secondary" disabled={!hasUsual} onClick={() => { const r = restoreUsual(); showToast(r.added ? "Our usual is in the order" : "Our usual is already in this order", r.added ? () => undo() : undefined); }}>Add our usual</button>
        </div>
        {(t.lines.length > 0 || t.bar.length > 0) && (
          <button className="link wide" onClick={() => { clearOrder(); showToast("Order cleared", () => undo()); }}>Clear the order</button>
        )}
        <button className="link wide" onClick={() => { startFresh(); onClose(); showToast("New table. Everything from before is cleared.", () => undo()); }}>Start a new table</button>
        <p className="tiny muted" style={{ textAlign: "center" }}>This is a draft on this phone. Show it to your server to place the order.</p>
      </div>
      {staff && <div onClick={(e) => e.stopPropagation()}><ServerView onClose={() => setStaff(false)} /></div>}
    </div>
  );
}

/** The food total: exact at once, with a light cue on the changed figure only. */
function FoodTotal({ value }: { value: number }) {
  const ref = useAmountCue<HTMLElement>(value);
  return <strong ref={ref}>{money(value)}</strong>;
}
