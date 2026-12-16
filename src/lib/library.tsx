"use client";
// The components the model is allowed to use. Every number on screen comes from the menu data
// here in the browser; the model only chooses dish ids, quantities and short words.
import { createLibrary, defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import { useEffect, useId, useState } from "react";
import { z } from "zod/v4";
import { DISH_BY_ID, type Dish } from "../data/menu";
import { eaters, headcount, suits } from "./party";
import {
  BillSplitProps, CourseProps, DESCRIPTIONS, DishPickProps, MealPlanProps, NoteProps, RefineProps,
  ShareMapProps, ShareRowProps,
} from "./spec";
import { dropPick, planStore, planTotal, setPick, useParty, usePicks, useTray } from "./stores";

export const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export function DietMark({ dish }: { dish: Dish }) {
  const nonveg = dish.diet !== "veg";
  return (
    <span className={`diet-mark ${nonveg ? "nonveg" : "veg"}`} aria-label={nonveg ? (dish.diet === "egg" ? "Contains egg" : "Non-vegetarian") : "Vegetarian"}>
      <span />
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  if (!level) return null;
  return <span className="spice" aria-label={`Spice ${level} of 3`}>{"●".repeat(level)}<span className="dim">{"●".repeat(3 - level)}</span></span>;
}

function renderList(value: unknown, renderNode: (v: unknown) => React.ReactNode) {
  if (!Array.isArray(value)) return null;
  return value.map((v, i) => <div key={i} className="contents">{renderNode(v)}</div>);
}

const DishPick = defineComponent({
  name: "DishPick",
  description: DESCRIPTIONS.DishPick,
  props: DishPickProps,
  component: function DishPickView({ props }) {
    const key = useId();
    const party = useParty();
    const options = [props.dishId, ...(props.swaps ?? [])].filter((id, i, all) => DISH_BY_ID[id] && all.indexOf(id) === i);
    const [index, setIndex] = useState(0);
    const [qty, setQty] = useState(Math.max(1, Math.round(props.qty || 1)));
    const dishId = options[index] ?? options[0];
    const dish = dishId ? DISH_BY_ID[dishId] : undefined;

    useEffect(() => setQty(Math.max(1, Math.round(props.qty || 1))), [props.qty]);
    useEffect(() => {
      if (!dish) return;
      setPick(key, dish.id, qty);
      return () => dropPick(key);
    }, [key, dish, qty]);

    if (!dish) return null; // an id that is not on the menu never reaches the guest
    const who = party ? eaters(dish, party) : [];
    return (
      <div className="pick">
        <div className="pick-main">
          <div className="pick-title">
            <DietMark dish={dish} />
            <span className="pick-name">{dish.name}</span>
            {dish.signature && <span className="badge">House</span>}
            <Spice level={dish.spice} />
          </div>
          <div className="pick-why">{props.forWho ? <strong>{props.forWho}. </strong> : null}{props.why}</div>
          <div className="tags">{who.map((w) => <span key={w} className="tag">{w}</span>)}<span className="tag ghost">serves {dish.serves}</span></div>
        </div>
        <div className="pick-side">
          <div className="price">{rupees(dish.price * qty)}</div>
          <div className="stepper" role="group" aria-label={`Plates of ${dish.name}`}>
            <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="One less">−</button>
            <span>{qty}</span>
            <button onClick={() => setQty(qty + 1)} aria-label="One more">+</button>
          </div>
          {options.length > 1 && (
            <button className="swap" onClick={() => setIndex((index + 1) % options.length)}>
              Swap for {DISH_BY_ID[options[(index + 1) % options.length]].name}
            </button>
          )}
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

const ShareRow = defineComponent({
  name: "ShareRow",
  description: DESCRIPTIONS.ShareRow,
  props: ShareRowProps,
  component: function ShareRowView({ props }) {
    const picks = usePicks();
    const planned = new Set(Object.values(picks).map((p) => p.dishId));
    // Checked in code: the model's list is only shown where the menu data agrees.
    const ok = [...planned].map((id) => DISH_BY_ID[id]).filter((d) => d && suits(d, props.diet));
    const claimed = (props.dishIds ?? []).filter((id) => planned.has(id) && DISH_BY_ID[id] && !suits(DISH_BY_ID[id], props.diet));
    return (
      <div className="share-row">
        <div className="share-group">{props.group}</div>
        <div className="share-dishes">
          {ok.length ? ok.map((d) => <span key={d.id} className="chip small">{d.name}</span>) : <span className="warn">Nothing planned fits yet. Ask your server.</span>}
          {claimed.length > 0 && <span className="warn">Not marked {props.diet} on our menu: {claimed.map((id) => DISH_BY_ID[id].name).join(", ")}. Check with your server.</span>}
        </div>
      </div>
    );
  },
});

const ShareMap = defineComponent({
  name: "ShareMap",
  description: DESCRIPTIONS.ShareMap,
  props: ShareMapProps(ShareRow.ref),
  component: ({ props, renderNode }) => (
    <section className="card share">
      <h3>Who eats what</h3>
      {renderList(props.rows, renderNode)}
    </section>
  ),
});

const BillSplit = defineComponent({
  name: "BillSplit",
  description: DESCRIPTIONS.BillSplit,
  props: BillSplitProps,
  component: function BillSplitView({ props }) {
    const party = useParty();
    const total = planTotal(usePicks());
    const people = party ? headcount(party) : 1;
    const adults = party ? Math.max(1, people - party.kids) : people;
    const kidsFree = props.mode === "kids-free" && party && party.kids > 0;
    const each = total / Math.max(1, kidsFree ? adults : people);
    const budget = party?.budget ?? null;
    const pct = budget ? Math.min(100, (total / budget) * 100) : 0;
    return (
      <section className="card bill">
        <div className="bill-row"><span>Food total</span><strong>{rupees(total)}</strong></div>
        <div className="bill-row"><span>{kidsFree ? `Each of ${adults} adults` : `Each of ${people}`}</span><strong>{rupees(each)}</strong></div>
        {budget ? (
          <div className="budget">
            <div className={`bar ${total > budget ? "over" : ""}`}><span style={{ width: `${pct}%` }} /></div>
            <div className="muted">{total > budget ? `${rupees(total - budget)} over your ${rupees(budget)}` : `${rupees(budget - total)} left of ${rupees(budget)}`}</div>
          </div>
        ) : null}
        <div className="muted small">Before taxes and service. Changes as you edit plates.</div>
      </section>
    );
  },
});

const Note = defineComponent({
  name: "Note",
  description: DESCRIPTIONS.Note,
  props: NoteProps,
  component: ({ props }) => {
    // Allergy notes always end with the same reminder, whatever the model wrote.
    const text = props.kind === "allergy" && !/server|staff/i.test(props.text ?? "") ? `${props.text} Please confirm with your server.` : props.text;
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
    return (
      <div className="refine">
        {(props.options ?? []).slice(0, 4).map((o) => (
          <button key={o} className="chip" disabled={streaming} onClick={() => trigger(o)}>{o}</button>
        ))}
      </div>
    );
  },
});

const Section = z.union([Course.ref, ShareMap.ref, BillSplit.ref, Note.ref, Refine.ref]);

const MealPlan = defineComponent({
  name: "MealPlan",
  description: DESCRIPTIONS.MealPlan,
  props: MealPlanProps(Section),
  component: function MealPlanView({ props, renderNode }) {
    const tray = useTray();
    const streaming = useIsStreaming();
    const [added, setAdded] = useState(false);
    return (
      <article className="plan">
        <header>
          <h2>{props.title}</h2>
          {props.summary && <p>{props.summary}</p>}
        </header>
        {renderList(props.sections, renderNode)}
        <button
          className="primary wide"
          disabled={streaming}
          onClick={() => {
            tray.add(Object.values(planStore.get()), props.title);
            setAdded(true);
          }}
        >
          {added ? "Added. Add again" : "Add this plan to our order"}
        </button>
      </article>
    );
  },
});

export const tableLibrary = createLibrary({
  root: "MealPlan",
  components: [MealPlan, Course, DishPick, ShareMap, ShareRow, BillSplit, Note, Refine],
});
