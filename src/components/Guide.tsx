"use client";
// The guide: one request, one view, one main action. The phone reads the request, works out the dishes
// and the action from the menu, and asks the server to arrange the view. Adding always goes through the
// table's checked add, once per proposal.
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DISH_BY_ID, MENU } from "@/data/menu";
import { ALLERGEN_WORDS, getLang, strings, type Lang } from "@/lib/i18n";
import { useLang } from "@/lib/useLang";
import { composable, localCompose, validateProgram } from "@/lib/guide/compose";
import { GuideContext, guideLibrary, metaLine } from "@/lib/guide/library";
import { guideSchema } from "@/lib/guide/serverLibrary";
import { buildIndex, EMPTY_GUIDE, normalize, readDishes, type GuideState } from "@/lib/guide/state";
import { computeTurn, type Action, type Turn } from "@/lib/guide/turn";
import { addLines, foodTotal, getRound, getTable, undoRound, useTable, type Prep } from "@/lib/table";
import { asksForItems } from "@/lib/orderText";
import { Check } from "./icons";
import { DietMark, money } from "./marks";
import { AllergyQuestion } from "./StaffView";

const INDEX = buildIndex(MENU);
const CLIENT_TIMEOUT_MS = 12000;
// The guide remembers the table's context (people, limits) while the page is open, for this meal only:
// "Start a new table" (here or in another tab) clears it at once.
let remembered: { meal: string; state: GuideState } | null = null;
const PIECE_EACH = /\b(ek[- ]ek|one each|a piece each|one piece each|piece each|ek piece|one piece)\b/;
const SWEET_IDS = new Set(MENU.filter((d) => d.course === "dessert" && typeof d.pieces === "number" && d.pieces > 0).map((d) => d.id));

type View = { program: string | null; source: "generated" | "local" | "fallback" | null; loading: boolean };
/** What one add saved, read back from the table's own round so the card shows what the order holds. */
type Added = { id: string; text: string; canUndo: boolean };

export default function Guide({ initialText, onClose, onOpenDish, onPlan, onSweets, onViewOrder, covered = false, saved = null }: {
  initialText?: string;
  /** A dish sheet opened from the guide sits on top: the guide stays mounted, keeps its view, and ignores keys. */
  covered?: boolean;
  /** The add made in that dish sheet, shown here once it closes. */
  saved?: { id: string; dishId: string; qty: number; prep: Prep | null } | null;
  onViewOrder?: () => void;
  onSweets?: (dishIds: string[]) => void;
  onClose: () => void;
  onOpenDish: (id: string, prep?: "jain" | "vegan") => void;
  onPlan: (text: string) => void;
}) {
  const lang = useLang();
  const t = strings(lang);
  const table = useTable();
  const draft = useMemo(() => table.lines.map((l) => ({ dishId: l.dishId, prep: l.prep ?? null })), [table.lines]);
  const [state, setState] = useState<GuideState>(() => ({ ...(remembered?.meal === getTable().session ? remembered.state : EMPTY_GUIDE), lang: getLang() }));
  const [view, setView] = useState<View>({ program: null, source: null, loading: false });
  const [text, setText] = useState("");
  const [qty, setQty] = useState<number | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  const saving = useRef(false);
  const meal = useRef(getTable().session);
  const [asking, setAsking] = useState(false);
  const latest = useRef(0);
  const backRef = useRef<HTMLButtonElement>(null);
  const turn = useMemo(() => computeTurn(state, draft), [state, draft]);

  useEffect(() => {
    if (covered) return;
    if (!added) backRef.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose, covered]); // eslint-disable-line react-hooks/exhaustive-deps
  // A plate added in the dish sheet opened from here: the guide shows it saved instead of an empty card.
  const seenSaved = useRef<string | null>(null);
  useEffect(() => {
    if (!saved || seenSaved.current === saved.id) return;
    seenSaved.current = saved.id;
    setAdded({ id: saved.id, text: t.addedToOrder, canUndo: true });
  }, [saved, t]);
  useEffect(() => {
    remembered = { meal: getTable().session, state };
  }, [state]);

  /** Show this request's view: the phone's own at once if no model is needed, otherwise ask the server. */
  const apply = useCallback(async (next: GuideState) => {
    latest.current = next.seq;
    setState(next);
    setQty(null);
    setAdded(null);
    const nextTurn = computeTurn(next, draft);
    const local = localCompose(nextTurn, next.lang);
    if (!composable(nextTurn) || !local) {
      setView({ program: null, source: null, loading: false });
      return;
    }
    setView({ program: null, source: null, loading: true });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT_MS);
    let program = local;
    let source: View["source"] = "local";
    try {
      // Only the understood request goes to the server: no typed words, no names.
      const { lang: l, people, goal, budget, mild, allergens, scope, focus, kinds, seen, widen, seq } = next;
      const res = await fetch("/api/guide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: { lang: l, people, goal, budget, mild, allergens, scope, focus, kinds, seen, widen, seq } }),
        signal: ctrl.signal,
      });
      const body = (await res.json()) as { program?: string | null; source?: View["source"]; seq?: number };
      if (latest.current !== next.seq || body.seq !== next.seq) return; // a newer request has taken over
      // Checked again here against this phone's menu and request, whatever the server said.
      if (body.program) {
        const checked = validateProgram(body.program, nextTurn, guideSchema);
        if (checked.ok) {
          program = checked.program;
          source = body.source === "generated" ? "generated" : "local";
        }
      }
    } catch {
      if (latest.current !== next.seq) return;
    } finally {
      clearTimeout(timer);
    }
    setView({ program, source, loading: false });
  }, [draft]);

  const submit = useCallback((raw: string) => {
    const said = raw.trim();
    if (!said) return;
    const next = normalize(said, { ...state, lang: getLang() }, INDEX);
    if (next.unsupported) {
      // Not a language we read yet: keep what the table told us, add nothing, and offer the ways in that work.
      latest.current = next.seq;
      setState(next);
      setAdded(null);
      setView({ program: null, source: null, loading: false });
      return;
    }
    // "Gulab Jamun ya Rasmalai? Bas ek-ek piece." Named desserts sold by the piece, one each: the same
    // dessert decision the tap path opens, scoped to the dishes they named. Computed on this phone.
    if (onSweets && PIECE_EACH.test(said.toLowerCase())) {
      const named = next.focus.filter((id) => SWEET_IDS.has(id));
      if (named.length) {
        setText("");
        onSweets(named);
        return;
      }
    }
    // A dish that isn't on today's menu ("one paneer tikka masala, two garlic naan"): the list view says so
    // and offers the closest dish or Skip before anything is added, instead of quietly dropping or swapping it.
    const tb = getTable();
    if (next.goal === "plan" || readDishes(said, INDEX).unknown.length > 0 || asksForItems(said, Boolean(tb.proposal && tb.proposal.meal === tb.session))) {
      onPlan(said);
      return;
    }
    setText("");
    void apply(next);
  }, [state, apply, onPlan]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (initialText) submit(initialText);
  }, [initialText, submit]);

  const step = (patch: Partial<GuideState>) => void apply({ ...state, ...patch, seq: state.seq + 1, direct: [] });

  const commit = (a: Extract<Action, { kind: "add" }>, n: number | null) => {
    if (saving.current) return; // a second tap while the first is saving
    saving.current = true;
    setTimeout(() => { saving.current = false; }, 400);
    const adds = a.adds.map((x, i) => ({ dishId: x.dishId, qty: i === 0 && n ? n : x.qty, prep: x.prep, price: x.price }));
    const id = n && n !== a.adds[0].qty ? `${a.id}.q${n}` : a.id;
    const r = addLines(adds, { id, title: adds.map((x) => `${x.qty} × ${DISH_BY_ID[x.dishId].name}`).join(", "), course: "guide", held: turn.held.map((h) => h.dishId), meal: meal.current });
    // Success is read from the saved round, so a repeat of an add that already went in still shows it saved.
    if (r.ok || (r.problem === "duplicate" && getRound(id))) return setAdded({ id, text: t.addedToOrder, canUndo: true });
    const name = r.dishId ? DISH_BY_ID[r.dishId]?.name ?? "" : "";
    setAdded({
      id,
      canUndo: false,
      text: r.problem === "duplicate" ? t.alreadyAdded : r.problem === "price" ? t.priceChanged(name) : r.problem === "unavailable" || r.problem === "unknown" ? t.unavailable(name) : t.checkKitchen,
    });
  };

  const chips: { key: string; label: string; clear: Partial<GuideState> }[] = [];
  if (state.people) chips.push({ key: "p", label: t.people(state.people), clear: { people: null } });
  if (state.budget) chips.push({ key: "b", label: t.upTo(state.budget), clear: { budget: null } });
  if (state.mild) chips.push({ key: "m", label: t.mild, clear: { mild: false } });
  for (const a of state.allergens) chips.push({ key: `a-${a}`, label: t.allergy(ALLERGEN_WORDS[lang][a] ?? a), clear: { allergens: state.allergens.filter((x) => x !== a) } });

  const ctx = useMemo(() => ({ turn, lang, onView: (id: string) => onOpenDish(id) }), [turn, lang, onOpenDish]);
  const nothing = state.seq > 0 && !view.loading && !view.program && turn.action.kind === "menu";

  return (
    <div className="sheet-backdrop" aria-hidden={covered || undefined} {...(covered ? { inert: true } : {})}>
      <div className="sheet full guide-sheet" role="dialog" aria-modal={!covered} aria-label={t.helpTitle}>
        <div className="sheet-head">
          <button ref={backRef} className="link" onClick={onClose} tabIndex={covered ? -1 : undefined}>← {t.menu}</button>
        </div>

        {chips.length > 0 && (
          <div className="context-chips" aria-label={t.forN(state.people ?? 0)}>
            {chips.map((c) => (
              <button key={c.key} className="chip small removable" onClick={() => step(c.clear)} aria-label={t.removeContext(c.label)}>
                {c.label} <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}

        <div className="decision" aria-live="polite" aria-busy={view.loading}>
          {state.unsupported && (
            <section className="hold">
              <h2>{t.unsupportedTitle}</h2>
              <p>{t.unsupportedBody}</p>
              <div className="note-actions">
                <button type="button" className="secondary" onClick={() => { setText(""); document.getElementById("guide-ask")?.focus(); }}>{t.typeAgain}</button>
                <button type="button" className="secondary" onClick={onClose}>{t.viewFullMenu}</button>
              </div>
            </section>
          )}
          {!state.unsupported && view.loading && (
            <>
              <p className="muted small">{t.thinking}</p>
              <div className="skeleton" style={{ height: 180 }} />
            </>
          )}
          {!state.unsupported && !view.loading && view.program && (
            <GuideContext.Provider value={ctx}>
              <Renderer key={`${state.seq}-${lang}`} response={view.program} library={guideLibrary} isStreaming={false} />
            </GuideContext.Provider>
          )}
          {!state.unsupported && turn.goal === "direct" && turn.direct.length > 0 && <DirectLines turn={turn} lang={lang} qty={qty} onQty={setQty} />}
          {turn.goal === "allergy" && (
            <section className="hold">
              <h2>{t.checkKitchen}</h2>
              {turn.held.map((h) => (
                <p key={h.dishId}>{t.allergyLead(h.allergens.map((a) => ALLERGEN_WORDS[lang][a] ?? a).join(", "), DISH_BY_ID[h.dishId].name)}</p>
              ))}
              <p>{t.allergyBody}</p>
            </section>
          )}
          {turn.held.length > 0 && turn.goal !== "allergy" && (
            <p className="note allergy">{turn.held.map((h) => t.allergyLead(h.allergens.map((a) => ALLERGEN_WORDS[lang][a] ?? a).join(", "), DISH_BY_ID[h.dishId].name)).join(" ")} {t.allergyBody}</p>
          )}
          {turn.missing.length > 0 && <p className="note">{turn.missing.map((id) => t.unavailable(DISH_BY_ID[id]?.name ?? id)).join(" ")}</p>}
          {turn.inDraft.length > 0 && <p className="note">{t.inOrderAlready(turn.inDraft.map((id) => DISH_BY_ID[id].name).join(", "))}</p>}
          {nothing && <p className="muted">{t.nothingFound}</p>}
        </div>

        {!view.loading && !state.unsupported && (
          <ActionArea
            turn={turn}
            state={state}
            lang={lang}
            qty={qty}
            added={added}
            onCommit={commit}
            onUndo={() => { if (added) undoRound(added.id); setAdded(null); }}
            onViewOrder={onViewOrder}
            onStep={step}
            onOpenDish={onOpenDish}
            onAsk={() => setAsking(true)}
            onMenu={onClose}
            onPlan={() => onPlan("")}
          />
        )}

        {view.source && !view.loading && <p className="planned-by">{view.source === "generated" ? t.arrangedAI : t.arrangedLocal}</p>}

        <form className="ask-box" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
          <label className="sr-only" htmlFor="guide-ask">{t.askPlaceholder}</label>
          <input id="guide-ask" className="text" value={text} onChange={(e) => setText(e.target.value)} placeholder={t.askPlaceholder} maxLength={300} enterKeyHint="send" autoComplete="off" />
          <button className="primary" type="submit" disabled={!text.trim()}>{t.ask}</button>
        </form>
      </div>
      {asking && <AllergyQuestion allergens={state.allergens} dishIds={turn.allowed} onClose={() => setAsking(false)} />}
    </div>
  );
}

function DirectLines({ turn, lang, qty, onQty }: { turn: Turn; lang: Lang; qty: number | null; onQty: (n: number) => void }) {
  const t = strings(lang);
  const [editing, setEditing] = useState(false);
  return (
    <section className="direct">
      {turn.direct.map((l, i) => {
        const d = DISH_BY_ID[l.dishId];
        const n = i === 0 && qty ? qty : l.qty;
        return (
          <div key={l.dishId} className="direct-line">
            <div className="focus-title">
              <h3><DietMark dish={d} /> {n} × {d.name}</h3>
              <span className="price">{money(d.price * n)}</span>
            </div>
            <p className="focus-meta">{t.each(n, d.price)} · {metaLine(d, lang)}</p>
            {l.prep && <p className="focus-meta">{l.prep === "jain" ? t.jainRequested : t.veganRequested}{(l.prep === "jain" ? d.jainChange : d.veganChange) ? `: ${l.prep === "jain" ? d.jainChange : d.veganChange}` : ""}</p>}
            <p className="focus-taste">{d.desc}</p>
            {i === 0 && turn.direct.length === 1 && (editing ? (
              <div className="stepper" role="group" aria-label={t.quantity}>
                <button onClick={() => onQty(Math.max(1, n - 1))} aria-label="−1">−</button>
                <span className="num" aria-live="polite">{n}</span>
                <button onClick={() => onQty(Math.min(40, n + 1))} aria-label="+1">+</button>
              </div>
            ) : (
              <button className="link small" onClick={() => setEditing(true)}>{t.changeQty}</button>
            ))}
          </div>
        );
      })}
    </section>
  );
}

function ActionArea(p: {
  turn: Turn; state: GuideState; lang: Lang; qty: number | null; added: Added | null;
  onCommit: (a: Extract<Action, { kind: "add" }>, n: number | null) => void; onUndo: () => void; onViewOrder?: () => void;
  onStep: (patch: Partial<GuideState>) => void; onOpenDish: (id: string, prep?: "jain" | "vegan") => void;
  onAsk: () => void; onMenu: () => void; onPlan: () => void;
}) {
  const { turn, state, lang } = p;
  const t = strings(lang);
  const a = turn.action;
  const name = (id: string) => DISH_BY_ID[id]?.name ?? id;
  const foot = (s: string) => <p className="tiny muted center">{s}</p>;

  if (p.added) return <SavedCard added={p.added} lang={lang} onUndo={p.onUndo} onViewOrder={p.onViewOrder} onMenu={p.onMenu} />;

  if (a.kind === "add") {
    const n = p.qty ?? a.adds[0].qty;
    const total = a.adds.reduce((sum, x, i) => sum + x.price * (i === 0 ? n : x.qty), 0);
    let label: string;
    let note: string;
    if (turn.goal === "tasting") {
      label = a.only && a.adds.length === 1 ? t.addOnly(name(a.adds[0].dishId), total) : t.addTheN(a.adds.length, total);
      const left = turn.tasting?.left;
      note = a.only ? `${t.orderUnchanged} ${t.keepBrowsing}` : left && left > 0 ? t.budgetLeft(left) : t.notSent;
    } else if (turn.goal === "direct") {
      label = a.adds.length === 1 && n > 1 ? t.addN(n, total) : a.adds.length === 1 ? t.addPlate(n, a.adds[0].prep, total) : t.addTheN(a.adds.length, total);
      note = t.notSent;
    } else {
      label = t.addOne(total);
      note = t.notSent;
    }
    return (
      <div className="actions">
        {turn.more.includes("widen") && (
          <div className="question">
            <p>{t.widenAsk}</p>
            <button className="link small" onClick={() => p.onStep({ widen: true })}>{t.widenLink}</button>
          </div>
        )}
        <button className="primary wide" onClick={() => p.onCommit(a, p.qty)}>{label}</button>
        {foot(note)}
      </div>
    );
  }

  if (a.kind === "compare") {
    return (
      <div className="actions">
        <div className="link-row">
          {turn.more.includes("another") && <button className="link" onClick={() => p.onStep({ seen: [...state.seen, turn.lead!] })}>{t.seeAnother}</button>}
          {turn.more.includes("add-one") && turn.lead && (
            <button className="link" onClick={() => p.onCommit({ kind: "add", id: `g${state.seq}-${turn.lead}.1.r`, adds: [{ dishId: turn.lead!, qty: 1, prep: null, price: DISH_BY_ID[turn.lead!].price }], total: DISH_BY_ID[turn.lead!].price, only: false }, null)}>{t.addToOrder}</button>
          )}
        </div>
        <button className="primary wide" onClick={() => p.onStep({ goal: "compare", focus: a.dishIds })}>{t.compareWith(name(a.dishIds[1]))}</button>
        {foot(t.justBrowsing)}
      </div>
    );
  }

  if (a.kind === "inspect") {
    return (
      <div className="actions">
        <p className="small muted">{t.inspect}</p>
        <div className="row-actions">
          {a.dishIds.map((id) => <button key={id} className="secondary" onClick={() => p.onOpenDish(id)}>{t.view} {name(id)}</button>)}
        </div>
        {turn.more.includes("try-both") && (
          <button className="link wide" onClick={() => p.onStep({ goal: "tasting", focus: a.dishIds, kinds: a.dishIds.length })}>{t.tryBoth}</button>
        )}
      </div>
    );
  }

  if (a.kind === "view") {
    return (
      <div className="actions">
        <button className="primary wide" onClick={() => p.onOpenDish(a.dishId)}>{t.view} {name(a.dishId)}</button>
      </div>
    );
  }

  if (a.kind === "staff") {
    return (
      <div className="actions">
        <button className="primary wide" onClick={p.onAsk}>{t.showQuestion}</button>
        {foot(t.guestNote)}
      </div>
    );
  }

  return (
    <div className="actions">
      <button className="secondary wide" onClick={p.onMenu}>{t.menu}</button>
      <button className="link wide" onClick={p.onPlan}>{t.planInstead}</button>
    </div>
  );
}

/** After an add: what this round saved, the table's total and what to do next. Read from the table itself. */
function SavedCard({ added, lang, onUndo, onViewOrder, onMenu }: { added: Added; lang: Lang; onUndo: () => void; onViewOrder?: () => void; onMenu: () => void }) {
  const t = strings(lang);
  const table = useTable();
  const round = getRound(added.id, table);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, [added.id]);
  if (!round || !added.canUndo) {
    return (
      <div className="actions">
        <p className="note" role="status">{round ? t.addedToOrder : added.text}</p>
        <button className="secondary wide" onClick={onMenu}>{t.menu}</button>
      </div>
    );
  }
  const amount = round.adds.reduce((s, a) => s + (DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty, 0);
  return (
    <section className="saved-round" aria-labelledby={`saved-${added.id}`}>
      <h3 id={`saved-${added.id}`} ref={head} tabIndex={-1}><Check /> Saved to your table</h3>
      <ul className="saved-lines">
        {round.adds.map((a, i) => (
          <li key={i}><span>{a.qty} × {DISH_BY_ID[a.dishId]?.name}{a.prep ? ` (${a.prep === "jain" ? "Jain" : "vegan"})` : ""}</span><span className="num">{money((DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty)}</span></li>
        ))}
      </ul>
      {table.rounds.length > 1 && <p className="bill-row"><span>This round</span><strong className="num">{money(amount)}</strong></p>}
      <p className="bill-row total"><span>Table total</span><strong className="num">{money(foodTotal(table))}</strong></p>
      <p className="small">Show your server to place the order.</p>
      <div className="saved-actions">
        {onViewOrder && <button type="button" className="primary" onClick={onViewOrder}>Review order</button>}
        <button type="button" className="secondary" onClick={onMenu}>{t.menu}</button>
        <button type="button" className="link" onClick={onUndo}>{t.undo}</button>
      </div>
      <p className="sr-only" role="status">{`Saved. Table total ${money(foodTotal(table))}.`}</p>
    </section>
  );
}
