"use client";
// Help us order: one note (spoken, typed or tapped) becomes an editable summary, at most one small
// question, then a round planned with OpenUI. Loaded only when someone asks for help.
import { Renderer } from "@openuidev/react-lang";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Allergen } from "@/data/types";
import { DISH_BY_ID } from "@/data/menu";
import { eligible, type RoundCourse } from "@/lib/candidates";
import { tableLibrary } from "@/lib/library";
import { localPlan } from "@/lib/localPlanner";
import { countProblems, headcount, parseNote, readyToPlan, restCount, summary, type Party } from "@/lib/party";
import { FALLBACK_MARK } from "@/lib/planWire";
import { PlanContext, planStore, type PlanContextValue } from "@/lib/stores";
import { getTable, roundAdded, setParty, useTable } from "@/lib/table";

const ALLERGY_CHIPS: [Allergen, string][] = [["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["milk", "Milk"], ["wheat", "Gluten"], ["crustacean", "Shellfish"], ["egg", "Egg"]];
const BUDGETS: [number | null, string][] = [[null, "No limit"], [800, "₹800"], [1500, "₹1,500"], [3000, "₹3,000"]];
const SCALE = { light: 0.75, regular: 1, hungry: 1.3 } as const;
const WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const word = (n: number) => WORDS[n] ?? String(n);

function Counter({ label, value, set, min = 0, max = 30, hint }: { label: string; value: number; set: (n: number) => void; min?: number; max?: number; hint?: string }) {
  return (
    <div className="counter">
      <span>
        {label}
        {hint && <span className="tiny muted"> · {hint}</span>}
      </span>
      <span className="stepper" role="group" aria-label={label}>
        <button aria-label={`Fewer: ${label}`} onClick={() => set(Math.max(min, value - 1))}>−</button>
        <span className="num" aria-live="polite">{value}</span>
        <button aria-label={`More: ${label}`} onClick={() => set(Math.min(max, value + 1))}>+</button>
      </span>
    </div>
  );
}

interface Props { initialText?: string; course?: RoundCourse; onClose: () => void; onKuchBhi: () => void }

export default function Planner({ initialText = "", course: startCourse, onClose, onKuchBhi }: Props) {
  const table = useTable();
  const [text, setText] = useState(initialText);
  const [party, setP] = useState<Party>(() => {
    const base = getTable().party;
    const p = initialText ? parseNote(initialText, base) : base;
    return startCourse === "mains" ? { ...p, course: "mains" } : p;
  });
  const [someoneElse, setSomeoneElse] = useState(false);
  const [response, setResponse] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [planner, setPlanner] = useState<"model" | "built-in" | "">("");
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [roundId, setRoundId] = useState("");
  const [planNo, setPlanNo] = useState(0);
  const [ask, setAsk] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const prevRound = useRef<string>("");

  const course: RoundCourse = party.course === "mains" ? "mains" : "starters";
  const ready = readyToPlan(party);
  const problems = countProblems(party);
  const needsScope = Boolean(party.budget && party.budgetScope === null);
  const needsHunger = course === "mains" && !party.hunger;

  useEffect(() => {
    if (initialText && parseNote(initialText).kuchBhi) onKuchBhi();
    else if (!initialText) textRef.current?.focus();
    return () => abortRef.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const update = (p: Party) => {
    setP(p);
    setParty(p); // remembered for the table, so the order sheet and the next round see it
  };
  const readNote = () => {
    if (!text.trim()) return;
    const p = parseNote(text, party);
    if (p.kuchBhi && headcount(p) === 0) {
      update(p);
      onKuchBhi();
      return;
    }
    update(p);
  };

  const spent = table.rounds.reduce((s, r) => s + r.adds.reduce((t, a) => t + (DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty, 0), 0);

  const run = useCallback(async (forParty: Party, asks: string[]) => {
    abortRef.current?.abort(); // a newer ask always wins over a stale answer
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const c: RoundCourse = forParty.course === "mains" ? "mains" : "starters";
    const exclude: string[] = [];
    const liked = getTable().shortlist;
    const previousPlan = asks.length ? response ?? "" : "";
    if (roundId && roundAdded(roundId)) prevRound.current = roundId;
    const id = `${c}-${Date.now().toString(36)}`;
    planStore.set({});
    setRoundId(id);
    setFollowUps(asks);
    setError("");
    setStreaming(true);
    setPlanner("");
    setResponse("");
    setPlanNo((n) => n + 1);
    const local = () => {
      setAllowed(new Set(eligible(forParty, c, exclude).map((d) => d.id)));
      setPlanner("built-in");
      setResponse(localPlan(forParty, asks, { course: c, exclude, liked, previousRounds: spent }));
    };
    requestAnimationFrame(() => planRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ party: forParty, followUps: asks, course: c, exclude, liked, previousRounds: spent, previousPlan }),
        signal: ctrl.signal,
      }).catch((e) => {
        if ((e as Error).name === "AbortError") throw e;
        return null;
      });
      if (abortRef.current !== ctrl) return;
      if (!res || !res.ok || !res.body) {
        local(); // no server (a static preview) or the planner is down: plan on this phone
        return;
      }
      const ids = (res.headers.get("x-candidates") ?? "").split(",").filter((x) => DISH_BY_ID[x]);
      setAllowed(new Set(ids.length ? ids : eligible(forParty, c, exclude).map((d) => d.id)));
      setPlanner(res.headers.get("x-planner") === "model" ? "model" : "built-in");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let out = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (abortRef.current !== ctrl) return;
        out += dec.decode(value, { stream: true });
        const cut = out.indexOf(FALLBACK_MARK);
        if (cut >= 0) {
          // The model stopped halfway; the server sent its built-in plan instead.
          setPlanner("built-in");
          setResponse(out.slice(cut + FALLBACK_MARK.length));
        } else setResponse(out);
      }
      if (abortRef.current !== ctrl) return;
      // If none of the model's dishes were usable (unknown ids, nothing allowed), use the built-in plan.
      setTimeout(() => {
        if (abortRef.current === ctrl && Object.keys(planStore.get()).length === 0) local();
      }, 60);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setError("The planner didn't answer, so we planned this on your phone.");
        local();
      }
    } finally {
      if (abortRef.current === ctrl) setStreaming(false);
    }
  }, [response, roundId, spent]);

  const plan = () => {
    const p = text.trim() && text.trim() !== party.note ? parseNote(text, party) : party;
    update(p);
    if (!readyToPlan(p).ok) return;
    run(p, []);
  };
  const refine = (t: string) => {
    if (!t.trim()) return;
    run(party, [...followUps, t.trim()].slice(-5));
    setAsk("");
  };

  const ctx: PlanContextValue = useMemo(
    () => ({ party, allowed, roundId, course: course === "mains" ? "mains" : "starters", scale: SCALE[party.hunger ?? "regular"], checking: streaming && Boolean(party.budget) }),
    [party, allowed, roundId, course, streaming],
  );

  const rest = restCount(party);
  const question = (() => {
    if (ready.ask === "people") return (
      <div className="question">
        <h3>How many of you?</h3>
        <Counter label="People" value={headcount(party)} min={0} set={(n) => update({ ...party, total: n })} />
      </div>
    );
    if (ready.ask === "overlap") return (
      <div className="question">
        <h3>{problems[0] ?? `Are the ${word(party.jain + party.vegan)} ${party.jain ? "Jain" : "vegan"} part of the ${word(party.veg)} veg?`}</h3>
        <div className="chips">
          <button className="chip" onClick={() => update({ ...party, overlapAsk: false })}>Yes, part of them</button>
          <button className="chip" onClick={() => update({ ...party, overlapAsk: false, veg: party.veg + party.jain + party.vegan, total: party.total !== null ? Math.max(party.total, party.veg + party.jain + party.vegan) : null })}>No, they&apos;re extra</button>
        </div>
      </div>
    );
    if (ready.ask === "others") return (
      <div className="question">
        <h3>And the other {word(rest)}?</h3>
        <div className="chips" role="group" aria-label={`What the other ${rest} eat`}>
          <button className="chip" aria-pressed={false} onClick={() => update({ ...party, others: "both" })}>Chicken &amp; veg</button>
          <button className="chip" aria-pressed={false} onClick={() => update({ ...party, others: "chicken" })}>Chicken only</button>
          <button className="chip" aria-pressed={someoneElse} onClick={() => setSomeoneElse(true)}>Something else</button>
        </div>
        {someoneElse && (
          <div style={{ marginTop: 10 }}>
            <Counter label="Of them, eat chicken only" value={rest - party.mixedBoth} max={rest} set={(n) => update({ ...party, others: "mixed", mixedBoth: rest - n })} />
            <p className="tiny muted">The rest share veg and chicken. For anything else, tell your server.</p>
          </div>
        )}
      </div>
    );
    if (needsScope) return (
      <div className="question">
        <h3>Is ₹{party.budget!.toLocaleString("en-IN")} for {course === "mains" ? "the mains" : "the starters"} or the whole meal?</h3>
        <div className="chips">
          <button className="chip" onClick={() => update({ ...party, budgetScope: "round" })}>{course === "mains" ? "The mains" : "Just starters"}</button>
          <button className="chip" onClick={() => update({ ...party, budgetScope: "meal" })}>Whole meal</button>
        </div>
      </div>
    );
    if (needsHunger) return (
      <div className="question">
        <h3>Aur kitni bhook hai?</h3>
        <div className="chips">
          {(["light", "regular", "hungry"] as const).map((h) => (
            <button key={h} className="chip" onClick={() => update({ ...party, hunger: h })}>{h === "light" ? "Light" : h === "regular" ? "Regular" : "Hungry"}</button>
          ))}
        </div>
      </div>
    );
    return null;
  })();

  const canPlan = ready.ok && !needsScope && !needsHunger && headcount(party) > 0;
  const prevAdded = prevRound.current && roundAdded(prevRound.current);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full" role="dialog" aria-modal="true" aria-labelledby="planner-title" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="planner-title">{course === "mains" ? "Plan the mains" : "Help us order"}</h2>
          <button className="link" onClick={onClose}>Back to menu</button>
        </div>

        <div className="field">
          <label htmlFor="note">Who&apos;s eating, and what are you in the mood for?</label>
          <textarea id="note" ref={textRef} rows={2} value={text} onChange={(e) => setText(e.target.value)} onBlur={readNote}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); readNote(); } }}
            placeholder="Six of us, two veg. Starters first." />
        </div>

        <div className="summary" aria-live="polite">
          <div className="small muted" style={{ marginBottom: 6 }}>{summary(party) || "Tap to tell us, or type above."}</div>
          <Counter label="People" value={headcount(party)} set={(n) => update({ ...party, total: n, veg: Math.min(party.veg, n) })} />
          <Counter label="Veg" hint="Jain and vegan included" value={party.veg} max={headcount(party) || 30} set={(n) => update({ ...party, veg: n, jain: Math.min(party.jain, n), vegan: Math.min(party.vegan, n), overlapAsk: false })} />
          <Counter label="Jain" hint="part of veg" value={party.jain} max={party.veg} set={(n) => update({ ...party, jain: n, overlapAsk: false })} />
          <Counter label="Vegan" hint="part of veg" value={party.vegan} max={party.veg} set={(n) => update({ ...party, vegan: n, overlapAsk: false })} />
          <div className="field">
            <span className="label">This round</span>
            <div className="chips">
              <button className="chip" aria-pressed={course === "starters"} onClick={() => update({ ...party, course: "starters" })}>Starters</button>
              <button className="chip" aria-pressed={course === "mains"} onClick={() => update({ ...party, course: "mains" })}>Mains</button>
            </div>
          </div>
          <div className="field">
            <span className="label">Budget</span>
            <div className="chips">
              {BUDGETS.map(([b, l]) => (
                <button key={l} className="chip" aria-pressed={party.budget === b} onClick={() => update({ ...party, budget: b, budgetScope: b ? party.budgetScope : null })}>{l}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">Heat</span>
            <div className="chips">
              {(["any", "mild", "hot"] as const).map((s) => (
                <button key={s} className="chip" aria-pressed={party.spice === s} onClick={() => update({ ...party, spice: s })}>{s === "any" ? "Any" : s === "mild" ? "Mild" : "Spicy"}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label">Allergies at the table</span>
            <div className="chips">
              {ALLERGY_CHIPS.map(([a, l]) => {
                const on = party.allergies.some((x) => x.allergen === a);
                return (
                  <button key={a} className="chip" aria-pressed={on} onClick={() => update({ ...party, allergies: on ? party.allergies.filter((x) => x.allergen !== a) : [...party.allergies, { allergen: a, count: 1 }] })}>{l}</button>
                );
              })}
            </div>
            {party.allergies.length > 0 && <p className="tiny muted">We leave out dishes our notes link to these, but the notes aren&apos;t verified. The kitchen has to confirm food for that guest, so nothing is added for them automatically.</p>}
          </div>
        </div>

        {question}

        <button className="primary wide" disabled={!canPlan || streaming} onClick={plan}>
          {streaming ? "Planning…" : response ? `Plan ${course} again` : `Plan ${course}`}
        </button>
        <button className="link wide" onClick={onKuchBhi}>Kuch bhi? Tum hi decide karo</button>

        <div ref={planRef} style={{ scrollMarginTop: 12 }}>
          {error && <p className="note">{error}</p>}
          {response !== null && (
            <>
              {prevAdded ? <p className="note">Your earlier round is already in the order. Adding this one adds more plates.</p> : null}
              {followUps.length > 0 && <p className="small muted">You asked: {followUps.join(" → ")}</p>}
              {streaming && !response && (
                <div aria-live="polite">
                  <p className="small muted">{party.budget ? "Planning, then checking the budget…" : "Planning your round…"}</p>
                  <div className="skeleton" /><div className="skeleton" />
                </div>
              )}
              <PlanContext.Provider value={ctx}>
                <Renderer
                  key={planNo}
                  response={response}
                  library={tableLibrary}
                  isStreaming={streaming}
                  onAction={(ev) => {
                    if (ev.type === "continue_conversation") refine(ev.humanFriendlyMessage);
                  }}
                />
              </PlanContext.Provider>
              {!streaming && response && (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input className="text" value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.key === "Enter" && refine(ask)} placeholder="Change something, like “no prawns”" aria-label="Change the round" />
                  <button className="secondary" onClick={() => refine(ask)} disabled={!ask.trim()}>Change</button>
                </div>
              )}
              {planner && !streaming && (
                <p className="planned-by">{planner === "model" ? "Planned with AI from today's menu. Counts and prices are worked out on your phone." : "Planned by our built-in planner from today's menu. No AI used."}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
