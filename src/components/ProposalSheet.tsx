"use client";
// One proposal for one request: the dishes the diner named, editable, and the ideas they asked for beside
// them, starting at zero. Portions and the total follow every tap; nothing reaches the draft until the one
// Add button, which saves the chosen lines once as a round. After saving, the receipt offers Review, Undo,
// Edit round and the next course. Protein ideas appear only when protein was asked for, scoped to who asked.
import { useCallback, useMemo, useRef, useState } from "react";
import { DISH_BY_ID, jainOk } from "@/data/menu";
import { addLines, askServer, foodTotal, getTable, replaceRound, setParty, undoRound, useTable, type AddRequest } from "@/lib/table";
import { headcount } from "@/lib/party";
import { correctItems, type ItemMatch } from "@/lib/orderText";
import { readRequest, suggestFor, type Request, type Scope } from "@/lib/request";
import { coverage, groupPicks, liveCatalog, proteinLabel, type ProteinCatalog } from "@/lib/proteinData";
import { addProblemText } from "@/lib/addProblem";
import { useAmountCue, useEnterCue } from "@/lib/motion/feedback";
import { mark } from "@/lib/telemetry";
import { Qty } from "./Qty";
import { DietMark, money } from "./marks";
import { Arrow, Biceps } from "./icons";
import { SoloProtein } from "./SoloProtein";

const rid = () => Math.random().toString(36).slice(2, 8);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Who the ideas are for, in plain words. A count appears only when someone said it. */
export function scopeLabel(s: Scope | null, people: number | null): string | null {
  if (!s) return null;
  if (s.kind === "subset") return s.of ? `For ${s.n} of ${s.of}` : `For ${s.n} of you`;
  if (s.kind === "self") return s.inGroup ? "Just for you" : null;
  return s.n ?? people ? `For all ${s.n ?? people}` : "For the table";
}

/** Pieces of the chosen countable starters shared among the people they are for. */
export function shareLine(pieces: number, people: number | null): string | null {
  if (!pieces || !people) return null;
  const each = Math.floor(pieces / people);
  const extra = pieces - each * people;
  if (!each) return `${pieces} pieces for ${people}: fewer than one each`;
  return `${pieces} pieces · ${each} each${extra ? ` + ${extra} extra` : ""}`;
}

/** A short heading for the ideas, from what was asked. */
function ideasTitle(r: Request): string {
  const a = r.advice;
  if (!a) return "Ideas";
  if (r.protein && r.protein.kind !== "general") return a.course === "main" ? "High-protein mains" : "High-protein starters";
  const words = [a.mild ? "Mild" : null, a.craving.includes("crispy") ? "crispy" : null, a.craving.includes("smoky") ? "smoky" : null, a.craving.includes("creamy") ? "creamy" : null].filter(Boolean) as string[];
  if (words.length) return words.map((w, i) => (i ? w : w[0].toUpperCase() + w.slice(1))).join(" & ");
  if (a.fresh) return "Something new";
  return a.course === "main" ? "Mains to try" : a.course === "dessert" ? "Something sweet" : a.course === "drink" ? "Drinks" : "Starters to try";
}

/** A short reason line from the dish's textures, or the start of its description. */
function whyLine(d: { textures?: string[]; desc?: string }): string {
  return (d.textures ?? []).slice(0, 2).map((x) => x.replace(/-/g, " ")).join(", ") || (d.desc ?? "").split(".")[0];
}

export default function ProposalSheet({ text, onClose, onReview, onMains, onMenu, onDish, catalog }: {
  text: string;
  onClose: () => void;
  onReview: () => void;
  onMains: () => void;
  onMenu: () => void;
  onDish: (id: string) => void;
  /** Protein evidence. Today's menu by default; tests pass isolated samples. */
  catalog?: ProteinCatalog;
}) {
  const table = useTable();
  const meal = useRef(table.session);
  const cat = useMemo(() => catalog ?? liveCatalog(), [catalog]);
  const [said, setSaid] = useState(text);
  const req = useMemo(() => readRequest(said, getTable().party), [said]);
  const [items, setItems] = useState<ItemMatch[]>(() => req.items);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [people, setPeople] = useState<number | null>(() => req.people ?? (headcount(table.party) || null));
  const [hideIdeas, setHideIdeas] = useState(false);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [phase, setPhase] = useState<"edit" | "saving" | "saved" | "error">("edit");
  const [problem, setProblem] = useState<string | null>(null);
  const [roundId, setRoundId] = useState(() => `prop-${rid()}`);
  const [savedOnce, setSavedOnce] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [change, setChange] = useState("");
  const [asked, setAsked] = useState<string[]>([]);
  const busy = useRef(false);

  // A new reading (an edited request) starts the proposal again from what was said.
  const [lastReq, setLastReq] = useState(req);
  if (lastReq !== req) {
    setLastReq(req);
    setItems(req.items);
    setSkipped([]);
    setSel({});
    setHideIdeas(false);
    if (req.people) setPeople(req.people);
  }

  const protein = req.protein && !req.noProtein ? req.protein : null;
  const proteinState = protein ? coverage(cat) : "none";
  const groupProtein = protein && protein.kind === "group";
  const soloProtein = protein && protein.kind === "solo";
  const a = req.advice;
  const picks = useMemo(() => {
    if (!a || hideIdeas) return [];
    if (groupProtein || soloProtein) {
      if (proteinState === "none" || soloProtein) return [];
      const subsetVeg = a.veg || (req.scope?.kind !== "subset" && table.party.allVeg);
      return groupPicks(cat, { course: a.course, veg: subsetVeg, jain: a.jain, exclude: items.map((i) => i.dishId ?? ""), perServingMin: protein?.perServingMin ?? null });
    }
    return suggestFor(req, getTable().party, items.map((i) => i.dishId ?? ""));
  }, [a, hideIdeas, groupProtein, soloProtein, proteinState, req, cat, items, protein, table.party.allVeg]);

  const named = items.filter((i) => i.dishId && !i.conflict && !i.skipped && i.qty > 0);
  const held = items.filter((i) => i.dishId && i.conflict && !i.skipped);
  const missing = req.unknown.filter((u) => !skipped.includes(u));
  // A whole-order cap ("Max ₹560 total") leaves room for ideas only after the dishes they named.
  const cap = req.read.budget && !req.read.perPerson ? req.read.budget : null;
  const namedTotal = named.reduce((t, i) => t + DISH_BY_ID[i.dishId!].price * i.qty, 0);
  const room = cap === null ? null : cap - namedTotal;
  // A dish already chosen stays on screen even when it no longer fits, so nothing disappears silently.
  const shown = room === null ? picks : picks.filter((id) => (sel[id] ?? 0) > 0 || (DISH_BY_ID[id]?.price ?? cat.dishes.find((d) => d.id === id)?.price ?? Infinity) <= room);
  // Every staged choice counts, whether it came from a card, a meal or a side.
  const info = (id: string) => DISH_BY_ID[id] ?? cat.dishes.find((d) => d.id === id);
  const chosen = Object.keys(sel).filter((id) => (sel[id] ?? 0) > 0 && info(id));
  const adds: AddRequest[] = [
    ...named.map((i) => ({ dishId: i.dishId!, qty: i.qty, price: DISH_BY_ID[i.dishId!].price, note: i.note ?? null })),
    ...chosen.map((id) => ({ dishId: id, qty: sel[id], price: info(id)!.price })),
  ];
  const round = adds.reduce((t, x) => t + (x.price ?? 0) * x.qty, 0);
  const drinks = adds.filter((x) => info(x.dishId)?.course === "drink").reduce((t, x) => t + x.qty, 0);
  const plates = adds.reduce((t, x) => t + x.qty, 0) - drinks;
  const existing = savedOnce ? foodTotal(table) - round : foodTotal(table);
  // Pieces only from countable starters chosen here, shared among the people these ideas are for.
  const scopePeople = req.scope?.kind === "subset" ? req.scope.n : people;
  const pieces = chosen.reduce((t, id) => t + (info(id)?.pieces ?? 0) * sel[id], 0);
  const share = shareLine(pieces, scopePeople);

  const totalRef = useAmountCue<HTMLSpanElement>(round);
  const receiptRef = useEnterCue<HTMLHeadingElement>(phase === "saved" ? roundId : null);

  const setLine = (n: number, q: number) => setItems((xs) => xs.map((x, k) => (k === n ? { ...x, qty: q } : x)));
  const setPick = (id: string, q: number) => setSel((s) => ({ ...s, [id]: q }));

  // The band under "You asked for" counts only what they named; ideas are counted in the button.
  const namedDrinks = named.filter((i) => DISH_BY_ID[i.dishId!].course === "drink").reduce((t, i) => t + i.qty, 0);
  const namedPlates = named.reduce((t, i) => t + i.qty, 0) - namedDrinks;
  const namedLabel = [namedDrinks ? plural(namedDrinks, "drink") : null, namedPlates ? plural(namedPlates, "plate") : null].filter(Boolean).join(" + ");
  const label = [drinks ? plural(drinks, "drink") : null, plates ? plural(plates, "plate") : null].filter(Boolean).join(" + ");
  const blocked = missing.length > 0 || held.length > 0;

  /** The one write. A second tap while saving, or a replay of the same round, adds nothing. */
  const save = useCallback(() => {
    if (busy.current || !adds.length || blocked) return;
    busy.current = true;
    setPhase("saving");
    mark("add-tap");
    const title = adds.map((x) => `${x.qty} × ${info(x.dishId)?.name}`).join(", ");
    const r = savedOnce ? replaceRound(roundId, adds) : addLines(adds, { id: roundId, title, course: "proposal", meal: meal.current });
    busy.current = false;
    if (r.ok || (!r.ok && r.problem === "duplicate")) {
      // People said in this request become the table's count once they save with it.
      const p = getTable().party;
      if (people && !headcount(p)) setParty({ ...p, total: people });
      setSavedOnce(true);
      setPhase("saved");
      setProblem(null);
      mark("committed");
      return;
    }
    setProblem(addProblemText(r));
    setPhase("error");
  }, [adds, blocked, roundId, savedOnce, people]);

  const undoSave = () => {
    undoRound(roundId);
    // The choices stay on screen; the next save is a new round.
    setSavedOnce(false);
    setRoundId(`prop-${rid()}`);
    setPhase("edit");
  };

  /** "Make it three chaas", "just the drinks", "we're five": changes only the part it names. */
  const applyChange = (s: string) => {
    const t = s.trim();
    if (!t) return;
    setChange("");
    if (/\b(just|only|sirf)\s+(the\s+)?drinks?\b|\bno starters?\b|\bstarters? (nahi|nahin|mat)\b/i.test(t)) {
      setHideIdeas(true);
      setSel({});
      return;
    }
    const r2 = readRequest(t, getTable().party);
    if (r2.people && !r2.items.length) { setPeople(r2.people); return; }
    if (r2.advice && !r2.items.length) { setSaid(`${said}. ${t}`); return; }
    setItems((xs) => correctItems(xs, t));
  };

  if (table.session !== meal.current) {
    // The table was reset elsewhere: this proposal belongs to a meal that no longer exists.
    return (
      <div className="sheet-backdrop" onClick={onClose}>
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Table reset" onClick={(e) => e.stopPropagation()}>
          <h2>This table was reset</h2>
          <p className="note">Nothing from that request was saved.</p>
          <button type="button" className="btn-talk" onClick={onClose}>OK</button>
        </div>
      </div>
    );
  }

  if (phase === "saved") {
    const tableTotal = foodTotal(getTable());
    return (
      <div className="sheet-backdrop">
        <div className="sheet full proposal" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
          <h2 id="receipt-title" className="receipt-title" tabIndex={-1} ref={receiptRef}>Saved to your draft</h2>
          <p className="note">Show your server to place the order.</p>
          <div className="slip" role="status">
            <ul className="slip-lines">
              {adds.map((x) => <li key={x.dishId}><span>{x.qty} × {info(x.dishId)?.name}</span><b>{money((x.price ?? 0) * x.qty)}</b></li>)}
            </ul>
            <p className="slip-total"><span>This round</span><b>{money(round)}</b></p>
            {tableTotal !== round && <p className="slip-sub"><span>Table so far</span><b>{money(tableTotal)}</b></p>}
          </div>
          <div className="receipt-actions">
            <button type="button" className="btn-talk" onClick={onReview}>Review order</button>
            <button type="button" className="btn-type" onClick={() => setPhase("edit")}>Edit round</button>
            <button type="button" className="link" onClick={undoSave}>Undo</button>
          </div>
          {DISH_BY_ID[adds[0]?.dishId]?.course !== "main" && (
            <div className="receipt-next">
              <button type="button" className="btn-type" onClick={onMains}>Explore mains</button>
              <button type="button" className="link" onClick={onClose}>Decide later</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const scope = protein ? scopeLabel(req.scope, people) : null;
  const ideaHeading = a && !hideIdeas ? ideasTitle(req) : null;

  return (
    <div className="sheet-backdrop">
      <div className="sheet full proposal" role="dialog" aria-modal="true" aria-label="Your request">
        <div className="sheet-head">
          <span />
          <button type="button" className="link" onClick={onClose}>Back to menu</button>
        </div>

        {(named.length > 0 || held.length > 0 || missing.length > 0 || items.some((i) => i.dishId && i.qty === 0)) && (
          <section className="asked" aria-labelledby="asked-title">
            <p className="tag" id="asked-title">You asked for</p>
            {items.map((i, n) => {
              if (!i.dishId || i.skipped) return null;
              const d = DISH_BY_ID[i.dishId];
              if (i.conflict) {
                return (
                  <div key={n} className="asked-line held">
                    <p><b>{d.name}</b> · {i.conflict.text}</p>
                    {i.conflict.alt && <button type="button" className="btn-type btn-small" onClick={() => setItems((xs) => xs.map((x, k) => (k === n ? { ...x, dishId: i.conflict!.alt, conflict: null } : x)))}>Use {DISH_BY_ID[i.conflict.alt]?.name}</button>}
                    <button type="button" className="link" onClick={() => setItems((xs) => xs.map((x, k) => (k === n ? { ...x, skipped: true } : x)))}>Skip</button>
                  </div>
                );
              }
              return (
                <div key={n} className="asked-line">
                  <div>
                    <p className="asked-name"><DietMark dish={d} /> {d.name}{i.note ? <span className="tiny"> · {i.note}</span> : null}</p>
                    <p className="tiny muted">{money(d.price)} each</p>
                  </div>
                  <Qty value={i.qty} min={0} max={20} addLabel="Add" label={d.name} onChange={(q) => setLine(n, q)} />
                </div>
              );
            })}
            {missing.map((u) => (
              <div key={u} className="asked-line held" role="group" aria-label={`${u} is not on today's menu`}>
                <p><b>{u}</b> isn&apos;t on today&apos;s menu.</p>
                <div className="row-actions">
                  <button type="button" className="btn-type btn-small" onClick={() => { setEditing(true); setDraftText(said); }}>Edit</button>
                  <button type="button" className="btn-type btn-small" onClick={() => setSkipped((s) => [...s, u])}>Skip</button>
                  <button type="button" className="link" onClick={() => { const q = `Do you have ${u}?`; if (askServer(q).ok) setAsked((x) => [...x, u]); setSkipped((s) => [...s, u]); }}>Ask my server</button>
                </div>
              </div>
            ))}
            {asked.length > 0 && <p className="tiny muted" role="status">Your server will see: {asked.map((u) => `Do you have ${u}?`).join(" ")}</p>}
            {named.length > 0 && <p className="asked-sum"><span>{namedLabel}</span><b>{money(namedTotal)}</b></p>}
          </section>
        )}

        {ideaHeading && (
          <section className="ideas" aria-labelledby="ideas-title">
            <div className="ideas-head">
              <h2 id="ideas-title" className="display">{protein && protein.kind !== "general" && <Biceps size={24} />}{ideaHeading}</h2>
              {!protein && people !== null && (
                <Qty value={people} min={1} max={20} addLabel={null} label="guests" unit={people === 1 ? "guest" : "guests"} onChange={setPeople} />
              )}
            </div>
            {scope && <p className="scope-tag">{scope}</p>}
            {soloProtein ? (
              <SoloProtein catalog={cat} target={protein!.target} veg={Boolean(a?.veg)} jain={Boolean(a?.jain)} cap={req.read.ownBudget ?? req.read.budget} said={said} onAdd={() => {}} sel={sel} setSel={setSel} onMenu={onMenu} />
            ) : shown.length ? (
              <div className="pair">
                {shown.map((id) => {
                  const d = info(id);
                  if (!d) return null;
                  const q = sel[id] ?? 0;
                  const pl = proteinLabel(cat, id);
                  const sh = d.pieces && scopePeople ? shareLine(d.pieces, scopePeople) : null;
                  return (
                    <article key={id} className={q > 0 ? "pair-card picked" : "pair-card"} aria-label={d.name}>
                      <p className="pair-price"><DietMark dish={d} /> {money(d.price)}</p>
                      <h3><button type="button" className="link-plain" onClick={() => onDish(id)}>{d.name}</button></h3>
                      <p className="pair-why">{whyLine(d)}</p>
                      {protein && pl && <p className="protein-label"><Biceps /> {pl}</p>}
                      {d.pieces ? <p className="pair-pieces"><b>{d.pieces} pieces / plate</b>{sh && !protein ? <span>{sh.replace(/^\d+ pieces · /, "")}</span> : null}</p> : <p className="pair-pieces"><b>{("portion" in d && d.portion) || "1 plate"}</b></p>}
                      <Qty value={q} min={0} max={9} addLabel="Choose" label={d.name} onChange={(n) => setPick(id, n)} />
                    </article>
                  );
                })}
              </div>
            ) : picks.length && cap !== null ? (
              <div className="advice">
                <strong>{picks.length === 1 ? "This option doesn't" : "None of these options"} fit {money(cap)} with {named.length ? "what you asked for" : "this order"}.</strong>
                <span>Your other choices are ready to add, and you can change the amount in Change something.</span>
              </div>
            ) : protein && proteinState === "none" ? (
              <div className="advice">
                <strong>We don&apos;t have verified high-protein options for this menu yet.</strong>
                <span>{named.length ? "Your other choices are ready to add." : "You can still browse the full menu."}</span>
                <button type="button" className="link" onClick={onMenu}>Browse the menu</button>
              </div>
            ) : (
              <div className="advice">
                <strong>Nothing on today&apos;s menu fits that{a?.jain ? " for Jain diners" : ""}.</strong>
                <button type="button" className="link" onClick={onMenu}>Browse the menu</button>
              </div>
            )}
            {picks.length > 0 && !soloProtein && (
              <div className="advice" aria-live="polite">
                {chosen.length ? (
                  <>
                    <strong>{share ?? `${plural(chosen.reduce((t, id) => t + sel[id], 0), "plate")} chosen`}</strong>
                    {share && a?.course === "starter" && <span>Having mains? This could be enough.</span>}
                  </>
                ) : (
                  <>
                    <strong>{a?.course === "starter" ? `Any starters${scopePeople ? ` for ${scopePeople}` : ""}?` : "Which sounds good?"}</strong>
                    <span>{named.length ? `Choose a plate or just add the ${drinks && !plates ? "drinks" : "dishes"}.` : "Choose a plate to see your total."}</span>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        <details className="your-request">
          <summary>Your request</summary>
          <p>“{said}”</p>
          {editing ? (
            <form onSubmit={(e) => { e.preventDefault(); if (draftText.trim()) { setSaid(draftText.trim()); setEditing(false); } }}>
              <label className="sr-only" htmlFor="edit-req">Edit your request</label>
              <input id="edit-req" className="text" value={draftText} onChange={(e) => setDraftText(e.target.value)} />
              <button type="submit" className="btn-type btn-small">Update</button>
              <button type="button" className="link" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : (
            <button type="button" className="link" onClick={() => { setDraftText(said); setEditing(true); }}>Edit request</button>
          )}
          <form className="change-form" onSubmit={(e) => { e.preventDefault(); applyChange(change); }}>
            <label className="sr-only" htmlFor="change-req">Change something</label>
            <input id="change-req" className="text" value={change} onChange={(e) => setChange(e.target.value)} placeholder="Change something, like “make it three chaas”" enterKeyHint="send" />
            <button type="submit" className="btn-type btn-small" aria-label="Change" disabled={!change.trim()}><Arrow /></button>
          </form>
        </details>

        <footer className="sheet-foot">
          {problem && <p className="note" role="alert">{problem} Your choices are still here.</p>}
          {missing.length > 0 && <p className="tiny" role="status">Choose Edit, Skip or Ask my server for {missing.join(", ")} first.</p>}
          <button type="button" className="btn-talk wide" disabled={!adds.length || blocked || phase === "saving"} onClick={save}>
            {adds.length ? <>{phase === "error" ? "Retry" : savedOnce ? "Update" : "Add"} {label} · <span ref={totalRef}>{money(round)}</span></> : "Choose something to add"}
          </button>
          {existing > 0 && adds.length > 0 && <p className="tiny muted">Table total after this: {money(existing + round)}</p>}
          <p className="tiny muted center">Review with your server before ordering.</p>
        </footer>
      </div>
    </div>
  );
}

/** A dish fits a Jain subset only when the kitchen lists its Jain version. Kept for callers that filter. */
export const jainFits = (id: string) => Boolean(DISH_BY_ID[id] && jainOk(DISH_BY_ID[id]));
