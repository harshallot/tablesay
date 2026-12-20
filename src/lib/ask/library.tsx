"use client";
// The decision view's pieces. A model may choose and order them; every name, price, count, share, budget
// figure and warning inside comes from the menu and the decision worked out on this phone. Presentation is
// plain and replaceable: each piece reads the decision from context and calls back for every action.
import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { createContext, useContext } from "react";
import { z } from "zod/v4";
import { DietMark, money } from "@/components/marks";
import { DISH_BY_ID } from "../../data/menu";
import type { Decision } from "./decide";
import {
  ASK_DESCRIPTIONS as D, AllergyNoteProps, AnswerProps, BudgetNoteProps, ChoicesProps, CompareProps, DecisionProps, GoalPickerProps,
  RecoveryProps, RefineProps, ServiceNoteProps, ShortlistProps,
} from "./spec";

/** What the pieces can do. Every action is the app's: a piece never saves anything by itself. */
export interface AskActions {
  /** Proposes plates for the diner to confirm with its own Add. Returns nothing: the sheet shows the result. */
  add: (adds: { dishId: string; qty: number }[], key: string) => void;
  open: (dishId: string) => void;
  refine: (option: Decision["refine"][number]) => void;
  choose: (option: "crispy" | "meal" | "drink") => void;
  setGoal: (grams: number | null) => void;
  setCount: (n: number) => void;
  askServer: (text: string) => void;
  showServer: () => void;
  edit: () => void;
  browse: () => void;
  helpChoose: () => void;
  /** Runs a short request through the same reader, as if typed ("paneer starters"). */
  search: (text: string) => void;
  /** Keys of adds already saved in this view, so their buttons read as done. */
  saved: Record<string, string>;
}

export const AskContext = createContext<{ d: Decision; act: AskActions } | null>(null);
const useAsk = () => useContext(AskContext);

const REFINE_LABEL: Record<Decision["refine"][number], string> = { mild: "Milder", veg: "Veg only", "under-300": "Under ₹300", smaller: "Smaller portion", more: "Show more" };

function AddButton({ dishId, qty, k, label }: { dishId: string; qty: number; k: string; label?: string }) {
  const a = useAsk();
  if (!a) return null;
  const d = DISH_BY_ID[dishId];
  const done = a.act.saved[k];
  return (
    <button type="button" className={done ? "secondary small done" : "secondary small"} aria-pressed={Boolean(done)} disabled={Boolean(done)} onClick={() => a.act.add([{ dishId, qty }], k)}>
      {done ? "Added" : label ?? (qty > 1 ? `Add ${qty} plates · ${money(d.price * qty)}` : `Add ${money(d.price)}`)}
    </button>
  );
}

const Answer = defineComponent({
  name: "Answer",
  description: D.Answer,
  props: AnswerProps,
  component: function AnswerView() {
    const a = useAsk();
    const ans = a?.d.answer;
    if (!a || !ans) return null;
    return (
      <section className="ask-answer">
        {ans.same && ans.rows.length > 1 && <p className="ask-lead-line">All {ans.rows.length}: {ans.same}.</p>}
        <ul className="ask-rows">
          {ans.rows.map((r) => {
            const d = DISH_BY_ID[r.dishId];
            return (
              <li key={r.dishId}>
                <button type="button" className="link ask-name" onClick={() => a.act.open(d.id)}><DietMark dish={d} /> {d.name}</button>
                <span className="ask-value">{r.value}</span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  },
});

const Shortlist = defineComponent({
  name: "Shortlist",
  description: D.Shortlist,
  props: ShortlistProps,
  component: function ShortlistView({ props }) {
    const a = useAsk();
    if (!a) return null;
    const ids = (Array.isArray(props.dishIds) ? props.dishIds : []).filter((id: string) => a.d.allowed.includes(id) && DISH_BY_ID[id]).slice(0, 3);
    const info = new Map((a.d.shortlist?.items ?? []).map((i) => [i.dishId, i]));
    const people = a.d.people;
    return (
      <ul className="ask-list">
        {ids.map((id: string) => {
          const d = DISH_BY_ID[id];
          const i = info.get(id);
          const share = i && people && i.each !== null ? (i.each > 0 ? `For ${people}: ${i.each} each${i.left ? `, ${i.left} extra` : ""}` : `${d.pieces} pieces, fewer than ${people}`) : null;
          return (
            <li key={id} className="ask-item">
              <div className="ask-item-head">
                <button type="button" className="link ask-name" onClick={() => a.act.open(id)}><DietMark dish={d} /> {d.name}</button>
                <span className="price">{money(d.price)}</span>
              </div>
              {i?.reason && <p className="small muted">{i.reason}</p>}
              {share && <p className="small">{share}</p>}
              <AddButton dishId={id} qty={1} k={`one-${id}`} />
            </li>
          );
        })}
      </ul>
    );
  },
});

const Compare = defineComponent({
  name: "Compare",
  description: D.Compare,
  props: CompareProps,
  component: function CompareView({ props }) {
    const a = useAsk();
    const c = a?.d.compare;
    if (!a || !c) return null;
    const ids = (Array.isArray(props.dishIds) ? props.dishIds : []).filter((id: string) => a.d.allowed.includes(id) && DISH_BY_ID[id]).slice(0, 3);
    const opt = new Map((c.options ?? []).map((o) => [o.dishId, o]));
    const counts = [2, 3, 4, 5, 6, 8].filter((n) => n !== c.count);
    return (
      <section className="ask-compare">
        {c.options && <p className="small">{c.each === 1 ? "One piece each" : `${c.each} pieces each`} for {c.count} {c.count === 1 ? "person" : "people"}.</p>}
        <ul className="ask-list">
          {ids.map((id: string) => {
            const d = DISH_BY_ID[id];
            const o = opt.get(id);
            return (
              <li key={id} className="ask-item">
                <div className="ask-item-head">
                  <button type="button" className="link ask-name" onClick={() => a.act.open(id)}><DietMark dish={d} /> {d.name}</button>
                  <span className="price">{money(o ? o.add : d.price)}</span>
                </div>
                <p className="small muted">{o ? `${o.portions} ${o.portions === 1 ? "plate" : "plates"} · ${o.pieces} pieces${o.spare ? ` · ${o.spare} extra` : ""}` : d.pieces ? `${d.pieces} pieces · ${d.portion}` : d.portion}</p>
                {o && o.left !== null && <p className={o.fits ? "small" : "small warn"}>{o.fits ? `Fits your budget, ${money(o.left)} left` : `Over your budget by ${money(o.over)}`}</p>}
                {(!o || o.fits) && <AddButton dishId={id} qty={o ? o.portions : 1} k={`cmp-${id}-${o?.portions ?? 1}`} />}
              </li>
            );
          })}
        </ul>
        {c.options && (
          <p className="small">
            Not everyone? Dessert for{" "}
            {counts.map((n) => <button key={n} type="button" className="chip" onClick={() => a.act.setCount(n)}>{n}</button>)}
          </p>
        )}
      </section>
    );
  },
});

const BudgetNote = defineComponent({
  name: "BudgetNote",
  description: D.BudgetNote,
  props: BudgetNoteProps,
  component: function BudgetNoteView() {
    const a = useAsk();
    if (!a) return null;
    const b = a.d.budget;
    if (b) {
      return (
        <section className="ask-budget">
          {b.spent > 0 ? <p>Your order so far is {money(b.spent)}. {b.left >= 0 ? `That leaves ${money(b.left)} of ${money(b.cap)}.` : `That is ${money(-b.left)} over ${money(b.cap)}.`}</p> : <p>For {money(b.cap)}{b.scope === "each" ? " each" : " for the table"}, these fit.</p>}
        </section>
      );
    }
    const c = a.d.compare;
    if (c && c.cap !== null) return <p className="small ask-budget">{c.capFor === "these" ? `Up to ${money(c.cap)} for these.` : `Budget ${money(c.cap)} for ${c.capFor === "round" ? "this round" : "the meal"}.`}</p>;
    return null;
  },
});

const Refine = defineComponent({
  name: "Refine",
  description: D.Refine,
  props: RefineProps,
  component: function RefineView({ props }) {
    const a = useAsk();
    if (!a) return null;
    const opts = (Array.isArray(props.options) ? props.options : []).filter((o: Decision["refine"][number]) => a.d.refine.includes(o));
    if (!opts.length) return null;
    return (
      <div className="chips ask-refine" role="group" aria-label="Change the list">
        {opts.map((o: Decision["refine"][number]) => <button key={o} type="button" className="chip" onClick={() => a.act.refine(o)}>{REFINE_LABEL[o]}</button>)}
      </div>
    );
  },
});

const Choices = defineComponent({
  name: "Choices",
  description: D.Choices,
  props: ChoicesProps,
  component: function ChoicesView({ props }) {
    const a = useAsk();
    if (!a) return null;
    const label = { crispy: "A crispy bite", meal: "A proper meal", drink: "Something to drink" } as const;
    const opts = (Array.isArray(props.options) ? props.options : a.d.surprise?.choices ?? []) as ("crispy" | "meal" | "drink")[];
    return (
      <div className="ask-choices">
        {opts.map((o) => <button key={o} type="button" className="secondary wide" onClick={() => a.act.choose(o)}>{label[o]}</button>)}
      </div>
    );
  },
});

const GoalPicker = defineComponent({
  name: "GoalPicker",
  description: D.GoalPicker,
  props: GoalPickerProps,
  component: function GoalPickerView() {
    const a = useAsk();
    const g = a?.d.goal;
    if (!a || !g) return null;
    if (g.coverage === "none") {
      return (
        <section className="ask-goal">
          <p>We don&apos;t have protein amounts for this menu yet, so we can&apos;t count grams for you. You can still look by main ingredient.</p>
          <div className="ask-actions">
            {["Paneer", "Dal", "Chicken"].map((w) => <button key={w} type="button" className="secondary" onClick={() => a.act.search(`${w.toLowerCase()} dishes`)}>{w}</button>)}
            <button type="button" className="link" onClick={a.act.browse}>See the full menu</button>
          </div>
        </section>
      );
    }
    return (
      <section className="ask-goal">
        {g.coverage === "partial" && <p className="small muted">Showing dishes with protein info.</p>}
        <div className="chips" role="group" aria-label="Protein from this meal">
          {[20, 30, 40].map((n) => <button key={n} type="button" className={g.grams === n ? "chip on" : "chip"} aria-pressed={g.grams === n} onClick={() => a.act.setGoal(n)}>{n} g</button>)}
          <button type="button" className="chip" onClick={a.act.edit}>Other</button>
          <button type="button" className="link" onClick={a.act.browse}>Skip</button>
        </div>
      </section>
    );
  },
});

const ServiceNote = defineComponent({
  name: "ServiceNote",
  description: D.ServiceNote,
  props: ServiceNoteProps,
  component: function ServiceNoteView() {
    const a = useAsk();
    const s = a?.d.service;
    if (!a || !s) return null;
    const water = s.priced ? DISH_BY_ID[s.priced] : null;
    const k = "service-question";
    return (
      <section className="ask-service">
        <p>This is a request for your server, not a dish. Nothing is added to your order.</p>
        <p className="ask-quote">“{s.question}”</p>
        <div className="ask-actions">
          <button type="button" className="primary" onClick={() => { a.act.askServer(s.question); a.act.showServer(); }}>Show my server</button>
          {a.act.saved[k] ? <span className="small">Saved for your server</span> : <button type="button" className="secondary" onClick={() => a.act.askServer(s.question)}>Keep it for later</button>}
        </div>
        {water && (
          <p className="small">
            Want sealed bottled water instead? <AddButton dishId={water.id} qty={1} k="bottled" label={`Add ${water.name} · ${money(water.price)}`} />
          </p>
        )}
      </section>
    );
  },
});

const AllergyNote = defineComponent({
  name: "AllergyNote",
  description: D.AllergyNote,
  props: AllergyNoteProps,
  component: function AllergyNoteView() {
    const a = useAsk();
    const al = a?.d.allergy;
    if (!a || !al) return null;
    const words = al.allergens.map((x) => x.replace("_", " ")).join(", ");
    return (
      <section className="ask-allergy">
        <p>We can&apos;t confirm what&apos;s safe for a {words} allergy. Our allergen notes aren&apos;t verified, so your server will check with the kitchen.</p>
        {al.listed.length > 0 && <p className="small">The menu lists {words} in {al.listed.length} {al.listed.length === 1 ? "dish" : "dishes"}. Those stay on hold while you browse.</p>}
        <p className="ask-quote">“{al.question}”</p>
        <div className="ask-actions">
          <button type="button" className="primary" onClick={() => { a.act.askServer(al.question); a.act.showServer(); }}>Show my server</button>
          <button type="button" className="link" onClick={a.act.browse}>Browse the menu</button>
        </div>
      </section>
    );
  },
});

const Recovery = defineComponent({
  name: "Recovery",
  description: D.Recovery,
  props: RecoveryProps,
  component: function RecoveryView() {
    const a = useAsk();
    const r = a?.d.recover;
    if (!a || !r) return null;
    return (
      <section className="ask-recover">
        <p>We heard <span className="ask-quote">“{r.words}”</span> but couldn&apos;t match it to the menu.</p>
        <div className="ask-actions">
          <button type="button" className="secondary" onClick={a.act.edit}>Edit what I said</button>
          <button type="button" className="secondary" onClick={a.act.helpChoose}>Help me choose</button>
          <button type="button" className="link" onClick={a.act.browse}>Browse the menu</button>
          <button type="button" className="link" onClick={() => { a.act.askServer(`Question: ${r.words}`); a.act.showServer(); }}>Ask my server</button>
        </div>
        {r.closest.length > 0 && <p className="small muted">Closest on our menu:</p>}
      </section>
    );
  },
});

const all = [Answer, Shortlist, Compare, BudgetNote, Refine, Choices, GoalPicker, ServiceNote, AllergyNote, Recovery];
const Piece = z.union(all.map((c) => c.ref) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
const Decision = defineComponent({
  name: "Decision",
  description: D.Decision,
  props: DecisionProps(Piece),
  component: function DecisionView({ props, renderNode }) {
    const support = Array.isArray(props.support) ? props.support.slice(0, 2) : [];
    return (
      <article className="ask-view">
        <h2 className="guide-headline" id="ask-headline" tabIndex={-1}>{String(props.headline ?? "").slice(0, 60)}</h2>
        {renderNode(props.lead)}
        {support.map((s, i) => <div key={i} className="contents">{renderNode(s)}</div>)}
      </article>
    );
  },
});

export const askLibrary = createLibrary({ root: "Decision", components: [Decision, ...all] });
