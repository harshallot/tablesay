"use client";
// One request, one decision. The phone works out what the guest is after and shows its own arrangement at
// once; a model may then arrange the same pieces differently, checked before it is shown. Every add is the
// table's checked add with its own action id. Back returns to the previous decision where it was left.
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DISH_BY_ID } from "@/data/menu";
import { decide, readAsk, routeFor, type Decision, type Read } from "@/lib/ask/decide";
import { acceptReply, briefOf, localAsk, SHAPES } from "@/lib/ask/compose";
import { AskContext, askLibrary, type AskActions } from "@/lib/ask/library";
import { askSchema } from "@/lib/ask/serverLibrary";
import { addProblemText } from "@/lib/addProblem";
import { openHold } from "@/lib/hold";
import { addLines, askServer as keepQuestion, foodTotal, getTable, setParty, undoRound, useTable } from "@/lib/table";
import { showToast } from "@/lib/toast";
import { mark } from "@/lib/telemetry";
import { money } from "./marks";

const CLIENT_TIMEOUT_MS = 11000;
type Entry = { read: Read; d: Decision; program: string; source: "local" | "generated"; seq: number; scroll: number; saved: Record<string, string>; seen: string[] };

/** A redacted trace of what was shown: kind, pieces and where they came from. Never the guest's words. */
function trace(kind: string, source: string, components: string[]) {
  try {
    const k = "tablesay:ask-trace";
    const all = JSON.parse(sessionStorage.getItem(k) ?? "[]") as unknown[];
    all.push({ at: Date.now(), kind, source, components });
    sessionStorage.setItem(k, JSON.stringify(all.slice(-30)));
  } catch {
    /* tracing is optional */
  }
}

const componentsOf = (program: string) => [...program.matchAll(/=\s*([A-Z][A-Za-z]+)\(/g)].map((m) => m[1]).filter((n) => n !== "Decision");

export default function AskSheet({ text, onClose, onOpenDish, onPlanner, onServer, onBrowse, onOrder }: {
  text: string;
  onClose: () => void;
  onOpenDish: (id: string) => void;
  onPlanner: (text: string, course?: "starters" | "mains") => void;
  onServer: () => void;
  onBrowse: () => void;
  onOrder: () => void;
}) {
  const table = useTable();
  const meal = useRef(table.session);
  const seqRef = useRef(0);
  const [stack, setStack] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const top = stack[stack.length - 1] ?? null;
  const food = foodTotal(table);

  /** Asks a model to arrange a decision; a reply for an older request or meal is ignored. */
  const generate = useCallback(async (d: Decision, seq: number) => {
    if (!SHAPES[d.kind].generate) return;
    setLoading(true);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT_MS);
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ brief: briefOf(d, seq) }), signal: ctrl.signal });
      if (!res.ok) return;
      const verdict = acceptReply(await res.json().catch(() => null), { seq, latest: seqRef.current, mealAtSend: meal.current, mealNow: getTable().session, d, schema: askSchema });
      if (!verdict.ok) {
        trace(d.kind, verdict.category === "stale" || verdict.category === "meal" ? "local" : "rejected", verdict.category === "stale" || verdict.category === "meal" ? componentsOf(localAsk(d)) : []);
        return;
      }
      const checked = verdict;
      trace(d.kind, "generated", checked.components);
      setStack((s) => s.map((e) => (e.seq === seq ? { ...e, program: checked.program, source: "generated" } : e)));
    } catch {
      /* the phone's own arrangement stays */
    } finally {
      clearTimeout(timer);
      // A slow reply for an earlier request must not clear the spinner of the current one.
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  const push = useCallback((read: Read, seen: string[] = []) => {
    const t = getTable();
    const startersNow = t.lines.reduce((n, l) => n + (DISH_BY_ID[l.dishId]?.course === "starter" ? (DISH_BY_ID[l.dishId].pieces ?? 0) * l.qty : 0), 0);
    const d = decide(read, { party: t.party, subtotal: foodTotal(t), seen, startersNow });
    const seq = ++seqRef.current;
    if (d.kind === "allergy" && d.allergy) {
      // The diner's own words set an active restriction and a question for staff; both survive a switch to the menu.
      const have = new Set(t.party.allergies.map((x) => x.allergen));
      const add = d.allergy.allergens.filter((a) => !have.has(a)).map((a) => ({ allergen: a, count: 1 }));
      if (add.length) setParty({ ...t.party, allergies: [...t.party.allergies, ...add] });
      keepQuestion(d.allergy.question);
    }
    const program = localAsk(d);
    setStack((s) => [...s.map((e) => (e === s[s.length - 1] ? { ...e, scroll: bodyRef.current?.scrollTop ?? 0 } : e)), { read, d, program, source: "local", seq, scroll: 0, saved: {}, seen }]);
    if (!SHAPES[d.kind].generate) trace(d.kind, "local", componentsOf(program));
    void generate(d, seq);
  }, [generate]);

  /** Any typed follow-up goes through the same routing as the home screen. */
  const submit = useCallback((words: string) => {
    const w = words.trim();
    if (!w) return;
    const read = readAsk(w, getTable().party);
    if (routeFor(read) === "planner") return onPlanner(w);
    setInput("");
    push(read);
  }, [onPlanner, push]);

  useEffect(() => {
    if (!stack.length) submit(text);
    // Once per opening: the text is the request that opened this sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new table, here or in another tab, ends this decision: nothing from the old meal is shown or saved.
  useEffect(() => {
    if (table.session !== meal.current) onClose();
  }, [table.session, onClose]);
  useEffect(() => {
    document.getElementById("ask-headline")?.focus({ preventScroll: true });
    if (bodyRef.current && top) bodyRef.current.scrollTop = top.scroll;
  }, [top?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  const back = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));

  const actions: AskActions | null = useMemo(() => {
    if (!top) return null;
    const markSaved = (key: string, id: string) => setStack((s) => s.map((e) => (e.seq === top.seq ? { ...e, saved: { ...e.saved, [key]: id } } : e)));
    const redo = (patch: Partial<Read>, seen: string[] = []) => push({ ...top.read, ...patch }, seen);
    return {
      saved: top.saved,
      add: (adds, key) => {
        if (top.saved[key]) return;
        const id = `ask-${top.seq}-${key}-${meal.current}`;
        mark("add-tap", "ask");
        const title = adds.map((a) => `${a.qty} × ${DISH_BY_ID[a.dishId].name}`).join(", ");
        const r = addLines(adds.map((a) => ({ dishId: a.dishId, qty: a.qty, price: DISH_BY_ID[a.dishId].price })), { id, title, course: "ask", meal: meal.current });
        if (r.ok || r.problem === "duplicate") {
          markSaved(key, id);
          showToast(`${title} added`, () => {
            undoRound(id);
            setStack((s) => s.map((e) => (e.seq === top.seq ? { ...e, saved: Object.fromEntries(Object.entries(e.saved).filter(([k]) => k !== key)) } : e)));
          });
        } else if (r.problem === "diet" && r.rule) openHold({ dishId: r.dishId ?? adds[0].dishId, qty: adds[0].qty, rule: r.rule });
        else showToast(addProblemText(r));
      },
      open: onOpenDish,
      refine: (o) => {
        if (o === "mild") redo({ mild: true });
        else if (o === "veg") redo({ veg: true });
        else if (o === "smaller") redo({ craving: [...new Set([...top.read.craving, "light"])] });
        else if (o === "under-300") redo({ budget: 300 });
        else redo({}, [...top.seen, ...(top.d.shortlist?.items.map((i) => i.dishId) ?? [])]);
      },
      choose: (o) => {
        if (o === "meal") return onPlanner("");
        push({ ...readAsk(o === "crispy" ? "something crispy" : "something to drink", getTable().party), people: top.read.people });
      },
      setGoal: (g) => redo({ protein: { grams: g } }),
      setCount: (n) => redo({ people: n }),
      askServer: (text) => {
        keepQuestion(text);
        markSaved("service-question", "1");
      },
      showServer: onServer,
      edit: () => {
        setInput(top.read.said);
        inputRef.current?.focus();
      },
      browse: onBrowse,
      helpChoose: () => push({ ...readAsk("surprise me"), people: top.read.people }),
      search: (words) => push({ ...readAsk(words, getTable().party), people: top.read.people }),
    };
  }, [top, push, onOpenDish, onPlanner, onServer, onBrowse]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full ask-sheet" role="dialog" aria-modal="true" aria-labelledby="ask-headline" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          {stack.length > 1 ? <button type="button" className="link" onClick={back}>← Back</button> : <span />}
          <button type="button" className="link" onClick={onClose}>Back to menu</button>
        </div>
        <div className="ask-body" ref={bodyRef}>
          {top && (
            <p className="small muted ask-said">
              You asked: “{top.read.said}” <button type="button" className="link small" onClick={() => actions?.edit()}>Edit</button>
            </p>
          )}
          {top && actions && (
            <AskContext.Provider value={{ d: top.d, act: actions }}>
              <Renderer key={top.seq + top.source} response={top.program} library={askLibrary} isStreaming={false} />
            </AskContext.Provider>
          )}
          {loading && top && SHAPES[top.d.kind].generate && <p className="tiny muted" aria-live="polite">Arranging this for you…</p>}
        </div>
        <form className="ask-form" onSubmit={(e) => { e.preventDefault(); submit(input); }}>
          <label htmlFor="ask-more" className="sr-only">Ask something else</label>
          <input id="ask-more" ref={inputRef} className="text" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something else" enterKeyHint="send" autoComplete="off" />
          <button type="submit" className="secondary" disabled={!input.trim()}>Ask</button>
        </form>
        <div className="ask-foot">
          <button type="button" className="link" onClick={onBrowse}>Full menu</button>
          {food > 0 && <button type="button" className="link" onClick={onOrder}>Your order · {money(food)}</button>}
        </div>
      </div>
    </div>
  );
}
