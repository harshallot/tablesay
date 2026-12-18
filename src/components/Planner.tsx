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
import { countProblems, headcount, othersOpen, parseNote, relaxRule, readyToPlan, restCount, summary, type Party } from "@/lib/party";
import { applyParty, correctItems, itemsTotal as sumItems, keepAsServed, mergeDiet, pickOption, placedClaim, readDiet, readOrderItems, sameItems, settledItems, skipItem, unsettled, useAlternative, useFitting } from "@/lib/orderText";
import { Check, Pencil } from "./icons";
import { money } from "./marks";
import { FALLBACK_MARK } from "@/lib/planWire";
import { PlanContext, planStore, type PlanContextValue } from "@/lib/stores";
import { useTapGuard } from "@/lib/tapGuard";
import { mark } from "@/lib/telemetry";
import { addLines, addRound, foodTotal, getRound, getTable, lineRequest, markPlaced, roundAdded, setParty, setProposal, splitPlaced, undoRound, unplacedCourses, useTable } from "@/lib/table";
import { canRetry, problemText, useVoiceNote } from "@/lib/useVoiceNote";
import { intentToParty, matchItems, type ItemMatch, type VoiceIntent } from "@/lib/voiceIntent";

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

interface Props { initialText?: string; course?: RoundCourse; voice?: VoiceIntent; voiceMs?: number; onClose: () => void; onKuchBhi: () => void; onReviewOrder?: () => void; onDesserts?: () => void }

/** The deck needs to know who can eat what, but not how many people there are. */
const deckReady = (p: Party) => {
  const a = readyToPlan(p).ask;
  return a === null || a === "people" || a === "total";
};
const sumLines = (ls: { dishId: string; qty: number }[]) => ls.reduce((t, l) => t + (DISH_BY_ID[l.dishId]?.price ?? 0) * l.qty, 0);
const recentBreads = () => getTable().lines.map((l) => l.dishId).filter((id) => /naan|roti|paratha|chapati|pav|dosa/.test(id));
/** Every dish named in what they typed, read whole against today's menu. Who is eating is read separately. */
const typedItems = (text: string): ItemMatch[] => readOrderItems(text, recentBreads());

const newItemsId = () => `items-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
type Placed = "starters" | "mains" | "all" | null;

/** "We already ordered the starters": which earlier plates that means, or null to ask when it could be either round. */
function placedFrom(said: string, earlier: Placed): { course: Placed; ask: boolean } {
  const c = placedClaim(said);
  if (!c.claimed) return { course: earlier, ask: false };
  const open = unplacedCourses();
  if (c.course) return { course: c.course, ask: false };
  if (open.length <= 1) return { course: open[0] ?? null, ask: false };
  return { course: null, ask: true };
}

function start(initialText: string, voice: VoiceIntent | undefined, startCourse: RoundCourse | undefined) {
  const table = getTable();
  const base = table.party;
  let p = voice ? intentToParty(voice, base) : initialText ? parseNote(initialText, base) : base;
  if (startCourse === "mains") p = { ...p, course: "mains" };
  const said = voice ? voice.transcript : initialText;
  // One editable list per meal: a list still waiting for Add (typed at home, in Ask or here, in this tab or
  // another) is picked up and changed, never replaced by a second one.
  const pending = table.proposal && table.proposal.meal === table.session ? table.proposal : null;
  // Who is eating and what they named are both kept: "We are 2 vegetarians. 1 dal tadka, 2 butter naan" sets the
  // party and lists every dish, not just the breads. "Jain" and "no garlic" go with the dish they were said for.
  const fresh = voice ? matchItems(voice.items, recentBreads()) : initialText ? typedItems(initialText) : [];
  let items: ItemMatch[];
  let id = pending?.id ?? newItemsId();
  if (pending && said) {
    const changed = correctItems(pending.items, said, recentBreads());
    items = mergeDiet(sameItems(changed, pending.items) && voice && fresh.length ? [...pending.items, ...readDiet(fresh, said, p)] : changed, said, p);
    id = newItemsId();
  } else items = pending ? pending.items : readDiet(fresh, said, p);
  const placed = placedFrom(said, (pending?.placedCourse as Placed) ?? null);
  return { p, items, id, from: pending?.from ?? said, placed };
}

export default function Planner({ initialText = "", course: startCourse, voice, voiceMs, onClose, onKuchBhi, onReviewOrder, onDesserts }: Props) {
  const table = useTable();
  const { arm: armItems, guard: itemsGuard } = useTapGuard();
  const first = useRef<ReturnType<typeof start> | null>(null);
  if (!first.current) first.current = start(initialText, voice, startCourse);
  const [text, setText] = useState(initialText);
  const [party, setP] = useState<Party>(first.current.p);
  const [items, setItems] = useState<ItemMatch[]>(first.current.items);
  const [itemsId, setItemsId] = useState(first.current.id);
  /** The meal this planner was opened for. A save after a new table was started is refused. */
  const meal = useRef(getTable().session);
  const [placedFor, setPlacedFor] = useState<Placed>(first.current.placed.course);
  const [placedAsk, setPlacedAsk] = useState(first.current.placed.ask);
  const [itemsNote, setItemsNote] = useState("");
  const [itemsDone, setItemsDone] = useState("");
  const [itemsError, setItemsError] = useState("");
  const [itemsAsk, setItemsAsk] = useState("");
  /** The request the items came from, kept as said so it can be edited. */
  const [itemsFrom, setItemsFrom] = useState(first.current.from);
  const itemsSaving = useRef(false);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(!initialText && !voice && !getTable().party.note);
  const [extras, setExtras] = useState(false);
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
  const askRef = useRef<HTMLDivElement>(null);
  const prevRound = useRef<string>("");

  const course: RoundCourse = party.course === "mains" ? "mains" : "starters";
  const ready = readyToPlan(party);
  const problems = countProblems(party);
  const needsScope = Boolean(party.budget && party.budgetScope === null);
  const needsHunger = course === "mains" && !party.hunger;

  useEffect(() => {
    const p = first.current!.p;
    if (initialText || voice) setParty(p); // the note's facts are the table's now, as if tapped
    if (voiceMs !== undefined) performance.mark?.("voice-summary-shown");
    if (p.kuchBhi && (initialText || voice) && deckReady(p) && !first.current!.items.length) onKuchBhi();
    else if (editing) textRef.current?.focus();
    return () => abortRef.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const update = (p: Party, nextItems?: ItemMatch[]) => {
    setP(p);
    setParty(p); // remembered for the table, so the order sheet and the next round see it
    // Every dish on the list is checked again against who is eating, unless it is already saved.
    if (nextItems) setItems(applyParty(nextItems, p));
    else if (!getRound(itemsId)) setItems((prev) => (prev.length ? applyParty(prev, p) : prev));
  };
  /** After a note or an answer: Kuch bhi goes to the deck as soon as we know who can eat what. */
  const settle = (p: Party) => {
    update(p);
    if (p.kuchBhi && deckReady(p) && !response) onKuchBhi();
    else requestAnimationFrame(() => askRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  const showItems = (list: ItemMatch[], from: string) => {
    setItems(list);
    setItemsDone("");
    setItemsError("");
    setItemsNote("");
    setItemsFrom(from);
    setItemsId(newItemsId());
  };
  const notePlaced = (said: string) => {
    const pl = placedFrom(said, placedFor);
    setPlacedFor(pl.course);
    setPlacedAsk(pl.ask);
  };
  const closeEditor = () => {
    setEditing(false);
    requestAnimationFrame(() => pencilRef.current?.focus()); // back to the pencil that opened it
  };
  const applyNote = () => {
    const t = text.trim();
    if (!t) return;
    // The whole request again: dishes and who is eating are both read from it.
    const p = parseNote(t, party);
    const list = readDiet(typedItems(t), t, p);
    if (list.length) showItems(list, t);
    notePlaced(t);
    closeEditor();
    settle(p);
  };
  /** A follow-up about the named dishes changes only the lines it names. */
  const correct = () => {
    const t = itemsAsk.trim();
    if (!t) return;
    const p0 = parseNote(t, party);
    const p = summary(p0) !== summary(party) ? { ...p0, note: party.note } : party;
    const next = mergeDiet(correctItems(items, t, recentBreads()), t, p);
    setItemsDone("");
    setItemsError("");
    setItemsAsk("");
    notePlaced(t);
    // Nothing it could place: the list stays as it was, editable, and says so.
    if (sameItems(next, items) && p === party && !placedClaim(t).claimed) return setItemsNote("I couldn't tell which dish to change, so your list is the same. Try a dish name, like “Kadai Paneer instead of Paneer Butter Masala”.");
    setItemsNote("");
    setItemsId(newItemsId());
    if (p !== party) update(p, next);
    else setItems(next);
  };
  const heard = (v: VoiceIntent) => {
    setText(v.transcript);
    const p = intentToParty(v, party);
    const list = readDiet(matchItems(v.items, recentBreads()), v.transcript, p);
    // A spoken change to the list on screen changes only what it names, the same as typing it.
    if (items.length && !getRound(itemsId)) {
      const changed = mergeDiet(correctItems(items, v.transcript, recentBreads()), v.transcript, p);
      if (!sameItems(changed, items)) {
        setItems(changed);
        setItemsId(newItemsId());
      } else if (list.length) showItems(list, v.transcript);
    } else if (list.length) showItems(list, v.transcript);
    notePlaced(v.transcript);
    setEditing(false);
    if (p !== party) settle(p);
  };
  const mic = useVoiceNote({ context: course === "mains" ? (items.length ? "breads" : "mains") : table.rounds.length ? "topup" : "table", onIntent: heard });
  const pending = Boolean(text.trim()) && text.trim() !== party.note;

  // The list waiting for Add is kept with the meal, so Ask at home, a reload or another tab sees the same one.
  useEffect(() => {
    if (getRound(itemsId)) return;
    setProposal(items.length ? { id: itemsId, from: itemsFrom, items, placedCourse: placedFor } : null, meal.current);
  }, [items, itemsId, itemsFrom, placedFor]);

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
    const p = pending ? parseNote(text, party) : party;
    update(p);
    if (!readyToPlan(p).ok) return;
    run(p, []);
  };
  const refine = (t: string) => {
    if (!t.trim()) return;
    run(party, [...followUps, t.trim()].slice(-5));
    setAsk("");
  };

  /** "Explore mains": the next course in one tap. Party, diet groups, notes, budget and saved rounds all stay. */
  const nextCourse = useCallback((next: "mains" | "desserts") => {
    if (next === "desserts") return onDesserts?.();
    abortRef.current?.abort();
    planStore.set({});
    setResponse(null);
    setRoundId("");
    setFollowUps([]);
    setItems([]);
    update({ ...party, course: "mains", hunger: null, kuchBhi: false });
    requestAnimationFrame(() => {
      askRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      questionRef.current?.focus();
    });
  }, [party, onDesserts]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx: PlanContextValue = useMemo(
    () => ({
      party, allowed, roundId, course: course === "mains" ? "mains" : "starters", scale: SCALE[party.hunger ?? "regular"], checking: streaming && Boolean(party.budget),
      onReviewOrder, onNextCourse: nextCourse, onLater: onClose,
    }),
    [party, allowed, roundId, course, streaming, onReviewOrder, nextCourse, onClose],
  );

  const rest = restCount(party);
  const chip = (label: string, act: () => void, key?: string) => (
    <button key={key ?? label} type="button" className="chip" aria-pressed={false} onClick={act}>{label}</button>
  );
  const question = (() => {
    if (ready.ask === "people") return (
      <div className="question">
        <h3>How many of you?</h3>
        <Counter label="People" value={headcount(party)} min={0} set={(n) => update({ ...party, total: n })} />
      </div>
    );
    if (ready.ask === "total") return (
      <div className="question">
        <h3>Is that everyone, {word(headcount(party))} of you?</h3>
        <div className="chips">
          {chip(`Yes, ${headcount(party)}`, () => settle({ ...party, total: headcount(party) }))}
          {chip("There are more", () => update({ ...party, total: headcount(party) + 1 }))}
        </div>
      </div>
    );
    if (ready.ask === "overlap") return (
      <div className="question">
        <h3>{problems[0] ?? `Are the ${word(party.jain + party.vegan)} ${party.jain ? "Jain" : "vegan"} part of the ${word(party.veg)} veg?`}</h3>
        <div className="chips">
          {chip("Yes, part of them", () => settle({ ...party, overlapAsk: false }))}
          {chip("No, they're extra", () => settle({ ...party, overlapAsk: false, veg: party.veg + party.jain + party.vegan, total: party.total !== null ? Math.max(party.total, party.veg + party.jain + party.vegan) : null }))}
        </div>
      </div>
    );
    if (ready.ask === "others") return (
      <div className="question">
        <h3>And the other {word(rest)}?</h3>
        <div className="chips" role="group" aria-label={`What the other ${rest} eat`}>
          {chip("Chicken & veg", () => settle({ ...party, others: "both", eatsChicken: true }))}
          {chip("Chicken only", () => settle({ ...party, others: "chicken", eatsChicken: true }))}
          <button type="button" className="chip" aria-pressed={someoneElse} onClick={() => setSomeoneElse(true)}>Something else</button>
        </div>
        {someoneElse && (
          <div style={{ marginTop: 10 }}>
            <Counter label="Of them, eat chicken only" value={rest - party.mixedBoth} max={rest} set={(n) => update({ ...party, others: "mixed", mixedBoth: rest - n })} />
            <p className="tiny muted">The rest share veg and chicken. For anything else, tell your server.</p>
          </div>
        )}
      </div>
    );
    if (ready.ask === "sharing") return (
      <div className="question">
        <h3>Chicken waale paneer bhi khaayenge?</h3>
        <div className="chips">
          {chip("Haan, dono", () => settle({ ...party, others: "both" }))}
          {chip("Sirf chicken", () => settle({ ...party, others: "chicken" }))}
        </div>
      </div>
    );
    if (othersOpen(party) && ready.ok) return (
      // Optional: the plan below already works for everyone. A tap adds dishes for the others.
      <div className="question optional">
        <h3>Something for the other {word(rest)}?</h3>
        <div className="chips" role="group" aria-label={`What the other ${rest} eat`}>
          {chip("Chicken & veg", () => settle({ ...party, others: "both", eatsChicken: true }))}
          {chip("Chicken only", () => settle({ ...party, others: "chicken", eatsChicken: true }))}
        </div>
      </div>
    );
    if (needsScope) return (
      <div className="question">
        <h3>Is ₹{party.budget!.toLocaleString("en-IN")} for {course === "mains" ? "the mains" : "the starters"} or the whole meal?</h3>
        <div className="chips">
          {chip(course === "mains" ? "The mains" : "Just starters", () => settle({ ...party, budgetScope: "round" }))}
          {chip("Whole meal", () => settle({ ...party, budgetScope: "meal" }))}
        </div>
      </div>
    );
    if (needsHunger) return (
      <div className="question">
        <h3>Aur kitni bhook hai?</h3>
        <div className="chips">
          {(["light", "regular", "hungry"] as const).map((h) => chip(h === "light" ? "Light" : h === "regular" ? "Regular" : "Hungry", () => settle({ ...party, hunger: h }), h))}
        </div>
      </div>
    );
    return null;
  })();

  const canPlan = ready.ok && !needsScope && !needsHunger && headcount(party) > 0;
  const prevAdded = prevRound.current && roundAdded(prevRound.current);
  const line = summary(party);

  // Dishes someone named ("One paneer tikka masala, two garlic naan"): shown as heard, settled, added once.
  const ready_ = settledItems(items);
  const itemsSum = sumItems(items);
  const portions = ready_.reduce((t, i) => t + i.qty, 0);
  const savedItems = getRound(itemsId, table);
  // Once a round is saved the screen is about that round: no second people control, no appetite question,
  // no regenerate box. Planning again stays one quiet button beside the pencil.
  const roundSaved = Boolean(roundId && roundAdded(roundId));
  const questionShown = items.length > 0 || roundSaved || (editing && ready.ask === "people") ? null : question;
  const split = splitPlaced(table);
  /** "Not for a Jain diner", "Someone eats non-veg": the dish stays as served and the party is corrected. */
  const keepLine = (n: number) => {
    const i = items[n];
    const kept = keepAsServed(items, n);
    if (i.conflict?.kind === "jain" && i.diet?.jain === "party") return update(relaxRule(party, "jain"), kept);
    if (i.conflict?.kind === "veg") return update(relaxRule(party, "veg"), kept);
    setItems(kept);
  };
  const addItems = () => {
    if (itemsSaving.current || unsettled(items) || !ready_.length) return;
    itemsSaving.current = true;
    mark("add-tap", "proposal");
    try {
      const r = addLines(ready_.map((i) => ({ dishId: i.dishId!, qty: i.qty, who: i.person, price: DISH_BY_ID[i.dishId!].price, prep: i.prep ?? null, note: i.note ?? null })), {
        id: itemsId,
        title: ready_.length === 1 ? DISH_BY_ID[ready_[0].dishId!].name : `${ready_.length} dishes`,
        // Curries, breads and rice are a mains round, so the table isn't invited to "Explore mains" again.
        course: course === "mains" || ready_.some((i) => ["main", "bread", "side"].includes(DISH_BY_ID[i.dishId!].course)) ? "mains" : "extras",
        meal: meal.current,
      });
      if (r.ok || (r.problem === "duplicate" && getRound(itemsId))) {
        // "We already ordered the starters with our server": marked after the add, as its own step, so
        // undoing these dishes leaves the earlier plates marked as ordered.
        if (r.ok && placedFor) markPlaced(placedFor, itemsId);
        armItems();
        setItemsError("");
        setItemsDone(`${ready_.length} ${ready_.length === 1 ? "dish" : "dishes"} saved.`);
        mark("receipt", "proposal");
      } else {
        const name = r.dishId ? DISH_BY_ID[r.dishId]?.name : "A dish";
        setItemsError(r.problem === "stale" ? "A new table was started, so this list wasn't saved." : r.problem === "unavailable" || r.problem === "unknown" ? `${name} isn't on today's menu any more. Nothing was saved.` : r.problem === "price" ? `The price of ${name} changed. Nothing was saved.` : "These weren't saved. Your list is still here.");
      }
    } finally {
      setTimeout(() => { itemsSaving.current = false; }, 350);
    }
  };
  const itemsCard = items.length > 0 && (
    <div className="question items-preview" {...itemsGuard}>
      {savedItems ? (
        <>
          <h3 tabIndex={-1} ref={(el) => { if (el && itemsDone) el.focus(); }}><Check /> {savedItems.adds.length} {savedItems.adds.length === 1 ? "dish" : "dishes"} saved</h3>
          <ul className="items-list">
            {savedItems.adds.map((a, n) => {
              const req = lineRequest(a);
              return (
                <li key={n}>
                  <span>{a.qty} × {DISH_BY_ID[a.dishId]?.name}{req && <span className="line-prep">{req}</span>}</span>
                  <span className="num">{money((DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty)}</span>
                </li>
              );
            })}
          </ul>
          {split.earlier.length > 0 ? (
            <>
              <p className="bill-row"><span>New request</span><strong className="num">{money(sumLines(split.fresh))}</strong></p>
              <p className="bill-row"><span>Already ordered with server</span><span className="num">{money(sumLines(split.earlier))}</span></p>
              <p className="bill-row total"><span>Meal subtotal</span><strong className="num">{money(foodTotal(table))}</strong></p>
            </>
          ) : (
            <p className="bill-row total"><span>Table total</span><strong className="num">{money(foodTotal(table))}</strong></p>
          )}
          <p className="small">Show your server to place the order.</p>
          <div className="saved-actions">
            {onReviewOrder && <button type="button" className="primary" onClick={onReviewOrder}>Review order</button>}
            {savedItems.course === "mains" && onDesserts && !table.rounds.some((r) => r.course === "dessert") && (
              <button type="button" className="secondary" onClick={() => nextCourse("desserts")}>Add dessert</button>
            )}
            <button type="button" className="link" onClick={() => { undoRound(itemsId); setItemsDone(""); }}>Undo</button>
          </div>
          <p className="sr-only" role="status">{itemsDone}</p>
        </>
      ) : (
        <>
          <h3>Add these?</h3>
          {itemsFrom && <p className="tiny muted">From “{itemsFrom.slice(0, 140)}” <button type="button" className="link small" onClick={() => { setText(itemsFrom); setEditing(true); requestAnimationFrame(() => textRef.current?.focus()); }}>Edit request</button></p>}
          <ul className="items-list">
            {items.map((i, n) => {
              const d = i.dishId ? DISH_BY_ID[i.dishId] : null;
              const alt = i.alt ? DISH_BY_ID[i.alt] : null;
              if (i.skipped) return <li key={n} className="muted"><span>{i.qty} × {d?.name ?? i.phrase}: skipped</span></li>;
              const req = d && !i.conflict ? lineRequest({ dishId: d.id, prep: i.prep, note: i.note }) : null;
              const fit = i.conflict?.alt ? DISH_BY_ID[i.conflict.alt] : null;
              return (
                <li key={n}>
                  {d && i.conflict ? (
                    <div className="missing">
                      <p><strong>{i.qty} × {d.name}</strong> is on hold. {i.conflict.text}</p>
                      <div className="chips">
                        {fit && <button type="button" className="chip" onClick={() => setItems(useFitting(items, n))}>Use {fit.name}{i.conflict.altPrep ? " (Jain)" : ""} · {money(fit.price * i.qty)}</button>}
                        <button type="button" className="chip" onClick={() => setItems(skipItem(items, n))}>Skip this item</button>
                        <button type="button" className="chip" onClick={() => keepLine(n)}>{i.conflict.keepLabel}</button>
                      </div>
                    </div>
                  ) : d ? (
                    <>
                      <span>
                        {i.qty} × {d.name}{i.insteadOf ? <span className="muted"> · instead of {i.insteadOf}</span> : null}{i.person ? ` · ${i.person}` : ""}
                        {req && <span className="line-prep">{req}</span>}
                      </span>
                      <span className="num">{money(d.price * i.qty)}</span>
                    </>
                  ) : i.missing ? (
                    <div className="missing">
                      <p><strong>{i.qty} × {i.phrase}</strong> isn&apos;t on today&apos;s menu.</p>
                      <div className="chips">
                        {alt && <button type="button" className="chip" onClick={() => setItems(useAlternative(items, n))}>Use {alt.name} · {money(alt.price * i.qty)}</button>}
                        <button type="button" className="chip" onClick={() => setItems(skipItem(items, n))}>Skip this item</button>
                      </div>
                    </div>
                  ) : (
                    <div className="missing">
                      <p>Which one for “{i.phrase}”?</p>
                      <div className="chips">
                        {i.options.map((id) => (
                          <button key={id} type="button" className="chip" onClick={() => setItems(pickOption(items, n, id))}>{DISH_BY_ID[id].name} · {money(DISH_BY_ID[id].price * i.qty)}</button>
                        ))}
                        <button type="button" className="chip" onClick={() => setItems(skipItem(items, n))}>Skip this item</button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {placedAsk && (
            <div className="missing">
              <p>Which plates did you already order with your server?</p>
              <div className="chips">
                {unplacedCourses().map((c) => (
                  <button key={c} type="button" className="chip" onClick={() => { setPlacedFor(c); setPlacedAsk(false); }}>{c === "starters" ? "The starters" : "The mains"}</button>
                ))}
                <button type="button" className="chip" onClick={() => { setPlacedFor("all"); setPlacedAsk(false); }}>Everything so far</button>
              </div>
            </div>
          )}
          {placedFor && !placedAsk && <p className="tiny muted">Your earlier {placedFor === "all" ? "plates" : placedFor} will show as already ordered with your server.</p>}
          {itemsNote && <p className="note" role="status">{itemsNote}</p>}
          {itemsError && <p className="note" role="alert">{itemsError}</p>}
          <div className="note-actions">
            <button type="button" className="primary" disabled={!ready_.length || unsettled(items) || placedAsk} onClick={addItems}>
              {unsettled(items) ? "Choose above to add" : `${itemsError ? "Retry" : "Add"} ${ready_.length} ${ready_.length === 1 ? "dish" : "dishes"} · ${money(itemsSum)}`}
            </button>
            <button type="button" className="secondary" onClick={() => { setItems([]); setPlacedFor(null); setPlacedAsk(false); }}>Not now</button>
          </div>
          {ready_.length > 1 && <p className="tiny muted">{ready_.length} dishes, {portions} portions. Prices from today&apos;s menu.</p>}
          <form className="change-row" onSubmit={(e) => { e.preventDefault(); correct(); }}>
            <label className="sr-only" htmlFor="items-change">Change these dishes</label>
            <input id="items-change" className="text" value={itemsAsk} onChange={(e) => setItemsAsk(e.target.value)} placeholder="Change something, like “3 garlic naan”" />
            <button type="submit" className="secondary" disabled={!itemsAsk.trim()}>Change</button>
          </form>
        </>
      )}
    </div>
  );

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full" role="dialog" aria-modal="true" aria-labelledby="planner-title" data-voice-ms={voiceMs} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 id="planner-title">{course === "mains" ? "Plan the mains" : "Help us order"}</h2>
          <button type="button" className="link" onClick={onClose}>Back to menu</button>
        </div>

        <div className="summary-line">
          <p className={line ? "said" : "said muted"} aria-live="polite">{line || "Tell us who's eating."}{pending && !editing ? " (not updated yet)" : ""}</p>
          <button type="button" ref={pencilRef} className="icon-btn edit-pencil" aria-label="Edit table details" aria-expanded={editing} aria-controls="planner-edit" onClick={() => (editing ? closeEditor() : setEditing(true))}>
            <Pencil />
          </button>
        </div>
        {party.allergies.length > 0 && <p className="tiny muted">Our allergen notes aren&apos;t verified. The kitchen has to confirm food for that guest, so nothing is added for them automatically.</p>}

        <div ref={askRef} style={{ scrollMarginTop: 12 }}>
          {itemsCard}
          <div ref={questionRef} tabIndex={-1} className="question-slot">{questionShown}</div>
        </div>

        {editing && (
          <div id="planner-edit" className="summary">
            <form onSubmit={(e) => { e.preventDefault(); applyNote(); }}>
              <label htmlFor="note" className="label">What you said</label>
              <textarea id="note" ref={textRef} rows={2} value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); applyNote(); } }}
                placeholder={course === "mains" ? "Mains light rakhna. Harshal ko ek garlic naan." : "Six of us, two veg. Starters first."} />
              {pending && <p className="tiny muted">The summary updates when you use this note.</p>}
              <div className="note-actions">
                <button type="submit" className="primary" disabled={!text.trim()}>Use this note</button>
                {mic.enabled && (mic.phase === "ready" || mic.phase === "empty" || mic.phase === "failed") && (
                  <button type="button" className="secondary" onClick={() => void mic.start()}>Tap to talk</button>
                )}
                {mic.phase === "starting" && <button type="button" className="secondary" onClick={mic.cancel}>Starting mic… Cancel</button>}
                {mic.phase === "recording" && <button type="button" className="primary" onClick={mic.done}>Done · 0:{String(mic.seconds).padStart(2, "0")}</button>}
                {mic.phase === "sending" && <span className="small">Making sense of it…</span>}
                {mic.phase === "held" && <button type="button" className="secondary" onClick={mic.sendHeld}>Use this voice note</button>}
              </div>
              {mic.phase === "empty" && <p className="tiny">Didn&apos;t catch that. Try again or type.</p>}
              {mic.phase === "failed" && (
                <p className="tiny">{problemText(mic.problem)} {canRetry(mic.problem) && mic.hasClip() && <button type="button" className="link small" onClick={mic.retry}>Retry note</button>}</p>
              )}
            </form>
            <Counter label="People" value={headcount(party)} set={(n) => update({ ...party, total: n, veg: Math.min(party.veg, n) })} />
            <Counter label="Veg" hint="Jain and vegan included" value={party.veg} max={headcount(party) || 30} set={(n) => update({ ...party, veg: n, jain: Math.min(party.jain, n), vegan: Math.min(party.vegan, n), overlapAsk: false })} />
            <Counter label="Jain" hint="part of veg" value={party.jain} max={party.veg} set={(n) => update({ ...party, jain: n, overlapAsk: false })} />
            <Counter label="Vegan" hint="part of veg" value={party.vegan} max={party.veg} set={(n) => update({ ...party, vegan: n, overlapAsk: false })} />
            <div className="field">
              <span className="label">This round</span>
              <div className="chips">
                <button type="button" className="chip" aria-pressed={course === "starters"} onClick={() => update({ ...party, course: "starters" })}>Starters</button>
                <button type="button" className="chip" aria-pressed={course === "mains"} onClick={() => update({ ...party, course: "mains" })}>Mains</button>
                {course === "mains" && (
                  <button type="button" className="chip" aria-pressed={party.riceLater} onClick={() => update({ ...party, riceLater: !party.riceLater })}>Rice later</button>
                )}
              </div>
            </div>
            <button type="button" className="link small" aria-expanded={extras} onClick={() => setExtras(!extras)}>
              {extras ? "Hide budget, heat and allergies" : "Budget, heat and allergies"}
            </button>
            {extras && (
              <>
                <div className="field">
                  <span className="label">Budget</span>
                  <div className="chips">
                    {BUDGETS.map(([b, l]) => (
                      <button key={l} type="button" className="chip" aria-pressed={party.budget === b} onClick={() => update({ ...party, budget: b, budgetScope: b ? party.budgetScope : null })}>{l}</button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span className="label">Heat</span>
                  <div className="chips">
                    {(["any", "mild", "hot"] as const).map((sp) => (
                      <button key={sp} type="button" className="chip" aria-pressed={party.spice === sp} onClick={() => update({ ...party, spice: sp })}>{sp === "any" ? "Any" : sp === "mild" ? "Mild" : "Spicy"}</button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span className="label">Allergies at the table</span>
                  <div className="chips">
                    {ALLERGY_CHIPS.map(([a, l]) => {
                      const on = party.allergies.some((x) => x.allergen === a);
                      return (
                        <button key={a} type="button" className="chip" aria-pressed={on} onClick={() => update({ ...party, allergies: on ? party.allergies.filter((x) => x.allergen !== a) : [...party.allergies, { allergen: a, count: 1 }] })}>{l}</button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Named dishes go straight to Add, so there is nothing to plan beside them. */}
        {items.length === 0 && (
          <div className="plan-start">
            {/* Once a plan is on screen, its Add is the main action and planning again is the quieter one. */}
            <button type="button" className={response ? "secondary wide" : "primary wide"} disabled={!canPlan || streaming} onClick={plan}>
              {streaming ? "Planning…" : response ? `Plan ${course} again` : `Plan ${course}`}
            </button>
            {!roundSaved && (
              <button type="button" className="link wide" onClick={() => settle({ ...party, kuchBhi: true })}>
                Kuch bhi? You decide.
              </button>
            )}
          </div>
        )}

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
              {!streaming && response && !roundSaved && (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input className="text" value={ask} onChange={(e) => setAsk(e.target.value)} onKeyDown={(e) => e.key === "Enter" && refine(ask)} placeholder="Change something, like “no prawns”" aria-label="Change the round" />
                  <button type="button" className="secondary" onClick={() => refine(ask)} disabled={!ask.trim()}>Change</button>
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
