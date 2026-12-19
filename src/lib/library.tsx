"use client";
// The components the model may use. The model chooses dish ids and short words; every plate count,
// share, price and split on screen is worked out here from the menu data.
import { createLibrary, defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod/v4";
import { DietMark, Heat, money } from "@/components/marks";
import { DISH_BY_ID, jainOk, type Dish } from "../data/menu";
import { blocked, budgetLeft, eachLabel, withPrep } from "./allocate";
import { allergyGuests, headcount, suitsLabel } from "./party";
import {
  BillSplitProps, CourseProps, DESCRIPTIONS, DishPickProps, MealPlanProps, NoteProps, RefineProps,
  ShareMapProps, ShareRowProps,
} from "./spec";
import { clearOverrides, dropPick, hasOverrides, matchPicks, restorePicks, setOverride, setPick, snapshotPicks, usePicks, usePlanContext, usePlanLines, type Picks } from "./stores";
import { addLines, declineOffer, foodTotal, getRound, lineRequest, replaceRound, roundPlates, roundTotal, undoRound, useTable } from "./table";
import { useTapGuard } from "./tapGuard";
import { pieceLine } from "./shareCopy";
import { Check } from "@/components/icons";

function renderList(value: unknown, renderNode: (v: unknown) => React.ReactNode) {
  if (!Array.isArray(value)) return null;
  return value.map((v, i) => <div key={i} className="contents">{renderNode(v)}</div>);
}

const amount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** A swap never takes a dish away from the diners it fed: a Jain pick swaps only for a Jain dish, a veg pick for a veg dish. */
export function keepsDiet(from: Dish | undefined, to: Dish, party: { jain: number; veg: number; vegan: number }): boolean {
  if (!from || from.id === to.id) return true;
  if (party.jain > 0 && jainOk(from) && !jainOk(to)) return false;
  if ((party.veg > 0 || party.jain > 0) && from.veg === "yes" && to.veg !== "yes") return false;
  if (party.vegan > 0 && from.vegan === "yes" && to.vegan !== "yes") return false;
  return true;
}

const DishPick = defineComponent({
  name: "DishPick",
  description: DESCRIPTIONS.DishPick,
  props: DishPickProps,
  component: function DishPickView({ props }) {
    const key = useId();
    const ctx = usePlanContext();
    // Only ids the server offered for this round, on today's menu, with no alcohol and no known conflict.
    const options = [props.dishId, ...(props.swaps ?? [])].filter(
      (id, i, all) =>
        typeof id === "string" && DISH_BY_ID[id] && all.indexOf(id) === i && !DISH_BY_ID[id].alcohol &&
        (!ctx || (ctx.allowed.has(id) && !blocked(DISH_BY_ID[id], ctx.party) && keepsDiet(DISH_BY_ID[props.dishId], DISH_BY_ID[id], ctx.party))),
    );
    const [index, setIndex] = useState(0);
    const override = usePicks()[key]?.override ?? null;
    const dish = options[index % Math.max(1, options.length)] ? DISH_BY_ID[options[index % options.length]] : undefined;
    const each = Boolean(dish && (dish.course === "bread" || dish.sharing === "individual"));
    const hint = Math.max(1, Math.min(40, Math.round(Number(props.qty) || 1)));
    const { qty } = usePlanLines();
    const set = (n: number) => setOverride(key, n, qty);

    useEffect(() => {
      if (dish) setPick(key, { dishId: dish.id, hint, each });
      else dropPick(key);
    }, [key, dish, hint, each]);
    useEffect(() => () => dropPick(key), [key]);

    if (!dish) return null; // an id that isn't on the menu, or isn't allowed, never reaches the table
    const n = override ?? qty[key] ?? (each ? hint : 1);
    if (n === 0 && override === null) return null; // the same dish named twice
    const next = options.length > 1 ? DISH_BY_ID[options[(index + 1) % options.length]] : null;
    return (
      <div className="pick">
        <div className="pick-main">
          <div className="pick-title">
            <DietMark dish={dish} />
            <span className="pick-name">{dish.name}</span>
            <Heat dish={dish} />
          </div>
          <div className="pick-meta">
            {dish.portion}
            {/* Who it suits comes from the same rules as the filters, never from the model's words. */}
            {ctx ? ` · ${suitsLabel(dish, ctx.party)}` : ""}
          </div>
          {props.why && <div className="pick-why">{props.why}</div>}
          {ctx && ctx.party.vegan > 0 && dish.vegan === "on_request" && <div className="pick-prep">Vegan on request{dish.veganChange ? `: ${dish.veganChange}` : ""}</div>}
          {next && (
            <button className="link small" onClick={() => setIndex(index + 1)}>
              Swap for {next.name}
            </button>
          )}
        </div>
        <div className="pick-side">
          <div className="price num">{money(dish.price * n)}</div>
          <div className="stepper" role="group" aria-label={`Plates of ${dish.name}`}>
            <button onClick={() => set(n - 1)} disabled={n === 0} aria-label={`One less ${dish.name}`}>−</button>
            <span className="num" aria-live="polite">{n}</span>
            <button onClick={() => set(n + 1)} aria-label={`One more ${dish.name}`}>+</button>
          </div>
          {override === null && !each ? <span className="muted tiny">counted for your table</span> : n === 0 ? <span className="muted tiny">left out</span> : null}
        </div>
      </div>
    );
  },
});

const Course = defineComponent({
  name: "Course",
  description: DESCRIPTIONS.Course,
  props: CourseProps(DishPick.ref),
  component: ({ props, renderNode }) => (
    <section className="course">
      <h3>{props.name}</h3>
      <div className="picks">{renderList(props.picks, renderNode)}</div>
    </section>
  ),
});

// Rows are part of the contract so the model can describe the groups, but the screen draws the shares
// from the plates actually in the plan, so a wrong row can never mislead the table.
const ShareRow = defineComponent({
  name: "ShareRow",
  description: DESCRIPTIONS.ShareRow,
  props: ShareRowProps,
  component: () => null,
});

const ShareMap = defineComponent({
  name: "ShareMap",
  description: DESCRIPTIONS.ShareMap,
  props: ShareMapProps(ShareRow.ref),
  component: function ShareMapView() {
    const { shared } = usePlanLines();
    const ctx = usePlanContext();
    if (!shared || !ctx || !shared.byKind.length) return null;
    const each = ctx.party.piecesEach;
    const eaters = Math.max(0, headcount(ctx.party) - allergyGuests(ctx.party));
    const allPieces = shared.lines.every((l) => DISH_BY_ID[l.dishId]?.pieces && !shared.estimate);
    return (
      <section className="card share">
        <h3>Who eats what</h3>
        {shared.byKind.map((b) => (
          <div className="share-row" key={b.kind.key}>
            <div className="share-group">{b.kind.label}</div>
            <div className="share-dishes">
              {b.shares.length ? (
                b.shares.map((s) => (
                  <span key={s.dishId} className="chip small">
                    {amount(s.amount)} {s.unit === "pieces" ? (s.amount === 1 ? "piece" : "pieces") : s.amount === 1 ? "serving" : "servings"} {DISH_BY_ID[s.dishId].name}
                  </span>
                ))
              ) : (
                <span className="warn">Nothing here suits this group yet.</span>
              )}
              {b.got > 0 && b.got < b.need - 0.001 && <span className="warn">A little short. Add a plate if they're hungry.</span>}
            </div>
          </div>
        ))}
        {shared.dishes.some((d) => d.spare >= 1) && (
          <p className="small">
            Spare:{" "}
            {shared.dishes.filter((d) => d.spare >= 1).map((d) => `${amount(d.spare)} ${d.unit === "pieces" ? (d.spare === 1 ? "piece" : "pieces") : "servings"} ${DISH_BY_ID[d.dishId].name}`).join(", ")}
.
          </p>
        )}
        <p className="muted small">
          {allPieces ? pieceLine(shared.totalPieces, each, eaters) : "Plates without a piece count are estimated from how many they serve."}{" "}
          You can change {amount(each)} a head in the order summary.
        </p>
      </section>
    );
  },
});

const BillSplit = defineComponent({
  name: "BillSplit",
  description: DESCRIPTIONS.BillSplit,
  props: BillSplitProps,
  component: function BillSplitView() {
    const ctx = usePlanContext();
    const { total, shared } = usePlanLines();
    const table = useTable();
    if (!ctx) return null;
    const people = shared?.people || headcount(ctx.party) || 1;
    const spent = table.rounds.reduce((s, r) => s + r.adds.reduce((t, a) => t + (DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty, 0), 0);
    const left = budgetLeft(ctx.party, spent);
    const pct = left ? Math.min(100, (total / Math.max(1, left)) * 100) : 0;
    return (
      <section className="card bill">
        <div className="bill-row"><span>This round</span><strong className="num">{money(total)}</strong></div>
        <div className="bill-row"><span>About each, for {people}</span><strong className="num">{eachLabel(total, people)}</strong></div>
        {left !== null && (
          <div className="budget">
            <div className={`bar ${total > left ? "over" : ""}`}><span style={{ width: `${pct}%` }} /></div>
            <div className="muted small">
              {ctx.checking ? "Checking the budget…" : total > left ? `${money(total - left)} over the ${money(left)} you set${ctx.party.budgetScope === "meal" && spent ? " for the rest of the meal" : ""}` : `${money(left - total)} left of ${money(left)}`}
            </div>
          </div>
        )}
        <div className="muted small">An estimate before taxes. The restaurant's bill is final.</div>
      </section>
    );
  },
});

const Note = defineComponent({
  name: "Note",
  description: DESCRIPTIONS.Note,
  props: NoteProps,
  component: ({ props }) => {
    const raw = String(props.text ?? "").replace(/<[^>]*>/g, "").replace(/https?:\/\/\S+/g, "").slice(0, 220);
    if (!raw.trim()) return null;
    // Listed Jain dishes need no preparation check, so a model's Jain-preparation note is never shown.
    if (props.kind === "jain" || /\bjain\b.*\b(on request|confirm|preparation|change)/i.test(raw)) return null;
    // Allergy notes always end with the kitchen check, whatever the model wrote.
    const text = props.kind === "allergy" && !/kitchen|server|staff/i.test(raw) ? `${raw} The kitchen must confirm.` : raw;
    return <div className={`note ${props.kind}`}>{text}</div>;
  },
});

const Refine = defineComponent({
  name: "Refine",
  description: DESCRIPTIONS.Refine,
  props: RefineProps,
  component: function RefineView({ props }) {
    const trigger = useTriggerAction();
    const streaming = useIsStreaming();
    const ctx = usePlanContext();
    return (
      <div className="refine" aria-label="Change this round">
        {(props.options ?? []).filter((o) => typeof o === "string" && o.length <= 40).slice(0, 3).map((o) => (
          <button key={o} className="chip" disabled={streaming || ctx?.checking} onClick={() => trigger(o)}>{o}</button>
        ))}
      </div>
    );
  },
});

const Section = z.union([Course.ref, ShareMap.ref, BillSplit.ref, Note.ref, Refine.ref]);

const COURSE_WORD: Record<string, [string, string]> = { starters: ["starter plate", "starter plates"], mains: ["main course plate", "main course plates"] };
const addProblem = (problem: string, dishId?: string) => {
  const name = dishId ? DISH_BY_ID[dishId]?.name ?? "A dish" : "A dish";
  if (problem === "unavailable" || problem === "unknown") return `${name} isn't on today's menu any more. Swap it or set it to 0, then try again.`;
  if (problem === "price") return `The price of ${name} has changed. Check the new price, then try again.`;
  if (problem === "held") return `${name} is on hold for an allergy at the table. Ask your server first.`;
  if (problem === "prep") return `The kitchen can't make ${name} that way. Change it, then try again.`;
  return "This round wasn't saved. Your plan is still here.";
};

const MealPlan = defineComponent({
  name: "MealPlan",
  description: DESCRIPTIONS.MealPlan,
  props: MealPlanProps(Section),
  component: function MealPlanView({ props, renderNode }) {
    const ctx = usePlanContext();
    const streaming = useIsStreaming();
    const { lines, total, shared } = usePlanLines();
    const edited = hasOverrides(usePicks());
    const table = useTable(); // the saved round and the table total come from the order itself
    const round = ctx ? getRound(ctx.roundId, table) : null;
    const [editing, setEditing] = useState(false);
    const [snap, setSnap] = useState<Picks | null>(null);
    const [error, setError] = useState("");
    const [said, setSaid] = useState("");
    const saving = useRef(false);
    const headRef = useRef<HTMLHeadingElement>(null);
    const { arm, guard } = useTapGuard();
    const plates = lines.reduce((s, l) => s + l.qty, 0);
    const busy = streaming || Boolean(ctx?.checking);
    const kept = ctx ? allergyGuests(ctx.party) : 0;
    const uncovered = shared?.uncovered ?? [];
    const saved = Boolean(round) && !editing;
    const title = String(props.title ?? "this round").slice(0, 60);

    // Focus the saved summary once, when the round is saved or updated, so a screen reader hears it once.
    useEffect(() => {
      if (saved && said) headRef.current?.focus();
    }, [saved, said]);

    // Plates shared out to Jain or vegan diners go in as their own lines, with the kitchen's change.
    const adds = () => (shared ? withPrep(lines, shared) : lines.map((l) => ({ ...l, prep: null })))
      .map((l) => ({ dishId: l.dishId, qty: l.qty, prep: l.prep ?? null, who: null, price: DISH_BY_ID[l.dishId]?.price }));
    /** One tap, one save: a second tap while this one runs does nothing, and the round id stops a second copy. */
    const once = (f: () => void) => {
      if (saving.current) return;
      saving.current = true;
      try { f(); } finally { setTimeout(() => { saving.current = false; }, 350); }
    };
    const add = () => once(() => {
      if (!ctx) return;
      const r = addLines(adds(), { id: ctx.roundId, title, course: ctx.course });
      if (r.ok || r.problem === "duplicate") {
        arm();
        setError("");
        setSaid(`${plates} ${COURSE_WORD[ctx.course][plates === 1 ? 0 : 1]} saved.`);
      } else setError(addProblem(r.problem, r.dishId));
    });
    const update = () => once(() => {
      if (!ctx) return;
      const r = replaceRound(ctx.roundId, adds());
      if (r.ok || r.problem === "unchanged") {
        arm();
        setEditing(false);
        setSnap(null);
        setError("");
        setSaid(r.ok ? "Order updated." : "Nothing changed.");
      } else setError(addProblem(r.problem, r.dishId));
    });
    const startEdit = () => {
      if (!round) return;
      setSnap(snapshotPicks());
      matchPicks(round.adds);
      setSaid("");
      setError("");
      arm();
      setEditing(true);
    };
    const cancel = () => {
      if (snap) restorePicks(snap);
      setSnap(null);
      setError("");
      arm();
      setEditing(false);
      setSaid("No changes made.");
    };
    const undoIt = () => {
      if (!ctx) return;
      const r = undoRound(ctx.roundId);
      setSaid(r === "reverted" ? "Change undone." : r === "removed" ? "" : said);
    };

    const savedTotal = round ? roundTotal(round) : 0;
    const delta = total - savedTotal;
    const course = ctx?.course ?? "starters";
    const nextKind = course === "starters" ? "mains" : "desserts";
    const nextOffered = Boolean(ctx?.onNextCourse) && !table.declined.includes(`next-${nextKind}`) &&
      !(nextKind === "mains" && table.rounds.some((r) => r.course === "mains"));

    return (
      <article className="plan" aria-busy={busy}>
        <header hidden={saved}>
          <h2>{title}</h2>
          {props.summary && <p>{String(props.summary).slice(0, 200)}</p>}
        </header>
        {/* Kept mounted while saved: the plan's picks live in these sections, and Edit round brings them back. */}
        <div hidden={saved}>{renderList(props.sections, renderNode)}</div>
        {!saved && !busy && uncovered.length > 0 && <div className="note budget">Nothing in this round suits {uncovered.map((k) => k.label).join(" and ")} yet. Swap a dish or ask your server.</div>}
        {!saved && !busy && kept > 0 && (
          <div className="note allergy">
            {kept === 1 ? "The guest" : `The ${kept} guests`} with an allergy aren't counted in this round. Our allergen notes aren't verified, so please ask the kitchen what they can eat.
          </div>
        )}
        <p className="sr-only" role="status">{said}</p>
        {ctx && saved && round && (
          <>
            <section className="saved-round" aria-labelledby={`saved-${ctx.roundId}`}>
              <h3 id={`saved-${ctx.roundId}`} ref={headRef} tabIndex={-1}>
                <Check /> {roundPlates(round)} {COURSE_WORD[course][roundPlates(round) === 1 ? 0 : 1]} saved
              </h3>
              <ul className="saved-lines">
                {round.adds.map((a, i) => (
                  <li key={`${a.dishId}-${a.prep ?? ""}-${i}`}>
                    <span>{a.qty} × {DISH_BY_ID[a.dishId]?.name}{lineRequest(a) ? <span className="line-prep">{lineRequest(a)}</span> : null}</span>
                    <span className="num">{money((DISH_BY_ID[a.dishId]?.price ?? 0) * a.qty)}</span>
                  </li>
                ))}
              </ul>
              {table.rounds.length > 1 && <p className="bill-row"><span>This round</span><strong className="num">{money(savedTotal)}</strong></p>}
              <p className="bill-row total"><span>Table total</span><strong className="num">{money(foodTotal(table))}</strong></p>
              <p className="small">Show your server to place the order.</p>
              <div className="saved-actions" {...guard}>
                {ctx.onReviewOrder && <button type="button" className="primary" onClick={ctx.onReviewOrder}>Review order</button>}
                <button type="button" className="secondary" onClick={startEdit}>Edit round</button>
                <button type="button" className="link" onClick={undoIt}>Undo</button>
              </div>
            </section>
            {nextOffered && (
              <section className="next-course">
                <h3>{nextKind === "mains" ? "Ready for mains?" : "Something sweet after?"}</h3>
                <div className="saved-actions" {...guard}>
                  <button type="button" className="secondary" onClick={() => ctx.onNextCourse!(nextKind)}>{nextKind === "mains" ? "Explore mains" : "See desserts"}</button>
                  <button type="button" className="link" onClick={() => { declineOffer(`next-${nextKind}`); ctx.onLater?.(); }}>We&apos;ll decide later</button>
                </div>
              </section>
            )}
          </>
        )}
        {ctx && !saved && (
          <div className={editing && round ? "plan-actions editing" : "plan-actions"} {...guard}>
            {error && <p className="note" role="alert">{error}</p>}
            {editing && round ? (
              <>
                <button type="button" className="primary wide" disabled={busy || plates === 0} onClick={update}>
                  {plates === 0 ? "Set at least one plate" : delta === 0 ? "Update order" : `Update order · ${delta > 0 ? "+" : "−"}${money(Math.abs(delta))}`}
                </button>
                <button type="button" className="secondary wide" onClick={cancel}>Cancel</button>
                <p className="muted tiny">Saved now: {roundPlates(round)} {roundPlates(round) === 1 ? "plate" : "plates"} · {money(savedTotal)}. Update replaces this round only.</p>
              </>
            ) : (
              <>
                <button type="button" className="primary wide" disabled={busy || plates === 0} onClick={add}>
                  {busy ? (ctx.checking ? "Checking the budget…" : "Planning…") : error ? `Retry · ${money(total)}` : `Add ${plates} ${plates === 1 ? "plate" : "plates"} to the order · ${money(total)}`}
                </button>
                {edited && !busy && <button className="link small wide" onClick={clearOverrides}>Rebalance for the table</button>}
                <p className="muted tiny">This saves to your table&apos;s draft. Nothing goes to the kitchen until your server places it.</p>
              </>
            )}
          </div>
        )}
      </article>
    );
  },
});

export const tableLibrary = createLibrary({
  root: "MealPlan",
  components: [MealPlan, Course, DishPick, ShareMap, ShareRow, BillSplit, Note, Refine],
});

