"use client";
// The tablesay@2 library for the phone. Each adapter is a thin component: its props are references and choices
// only, and it reads names, prices, counts, diet marks and photos from the meal (useMeal) and the menu. Every
// button goes through @Do and the dispatcher; an adapter never writes anything itself.
import { createLibrary, defineAction, defineComponent, useRenderNode, useTriggerAction } from "@openuidev/react-lang";
import { createContext, Fragment, useContext } from "react";
import { createPortal } from "react-dom";
import { z } from "zod/v4";
import { DietMark, Heat } from "@/components/marks";
import { Photo } from "@/components/Photo";
import { DISH_BY_ID, type Dish } from "../../../data/menu";
import { audienceLabel, audiencesLabel, courseWord } from "../labels";
import { DishCardFace } from "./DishCard";
import { sid } from "./brief";
import { formatPaise, toPaise } from "../money";
import { MiniTray } from "./OrderTray";
import { useMeal } from "../store";
import type { BoundAction, Turn } from "../types";
import {
  ChoiceChipsProps, DietMixProps, DishCardProps, DishCompareProps, DishExplainerProps, DO_ACTION, DoParams, OpenTasksProps, OrderTrayProps, StatusNoticeProps,
  TABLESAY_DESCRIPTIONS as D, TurnProps, WaiterVoiceProps,
} from "./spec";

/**
 * Stable React identity for a list of program nodes: the host-prescribed statement name (t_<taskId>,
 * d_<taskId>_<dishId>) within the meal and turn, never the position. A card that goes away can't hand its
 * focused button to the card that moves into its place.
 */
function Keyed({ nodes, render, scope }: { nodes: unknown[]; render: (v: unknown) => React.ReactNode; scope: string }) {
  return (
    <>
      {nodes.map((n, i) => {
        const id = (n as { statementId?: string } | null)?.statementId ?? `pos${i}`;
        return <Fragment key={`${scope}:${id}`}>{render(n)}</Fragment>;
      })}
    </>
  );
}
const useScope = () => {
  const t = useTurn();
  const mealId = useMeal((m) => m.mealId);
  return `${mealId}:${t?.turn.turnId ?? "turn"}`;
};

/** The turn being shown: its host facts and bound actions. Set by the shell around <Renderer>. */
export const TurnContext = createContext<{ turn: Turn; glow: string | null; trayDock?: HTMLElement | null; setQuantity?: (id: string, qty: number, ver: number) => void } | null>(null);
const useTurn = () => useContext(TurnContext);

const plan = (actionId: string) => ({ steps: [{ type: "custom_action" as const, name: "Do", params: { actionId } }] });
/** A host option as a button. The label comes from the bound action, written by the host. */
function OptionButton({ id, primary }: { id: string; primary?: boolean }) {
  const t = useTurn();
  const trigger = useTriggerAction();
  const a: BoundAction | undefined = t?.turn.actionMap[id];
  if (!a) return null;
  const label = ("label" in a && a.label) || "Choose";
  return (
    <button type="button" className={primary ? "v4-chip primary" : "v4-chip"} onClick={() => trigger(label, undefined, plan(id) as never)}>
      {label}
    </button>
  );
}

const price = (d: Dish) => formatPaise(toPaise(d.price));
const marks = (d: Dish) => [d.jain === "yes" ? "Jain" : null, d.vegan === "yes" ? "Vegan" : d.vegan === "on_request" ? "Vegan on request" : null].filter(Boolean).join(" · ");

const StatusNotice = defineComponent({
  name: "StatusNotice",
  description: D.StatusNotice,
  props: StatusNoticeProps,
  component: function StatusNoticeView({ props }) {
    const hold = useMeal((m) => m.holds.find((h) => h.id === props.holdId) ?? null);
    const who = useMeal((m) => (hold && hold.scope !== "table" ? audiencesLabel(m, hold.scope.audienceIds) : "the table"));
    if (!hold || hold.releasedAt) return null;
    return (
      <div className="v4-notice" role="status">
        {hold.reason === "allergy"
          ? `Dishes for ${who} are on hold until your server checks the allergy with you. Nothing on hold is counted or sent.`
          : `Some dishes for ${who} no longer fit what you told me. They're on hold, not removed.`}
      </div>
    );
  },
});

const WaiterVoice = defineComponent({
  name: "WaiterVoice",
  description: D.WaiterVoice,
  props: WaiterVoiceProps,
  component: function WaiterVoiceView({ props }) {
    const t = useTurn();
    const f = t?.turn.facts?.[props.noteId];
    if (!f || f.kind !== "note") return null;
    return <p className="v4-note">{f.text}</p>;
  },
});

const ChoiceChips = defineComponent({
  name: "ChoiceChips",
  description: D.ChoiceChips,
  props: ChoiceChipsProps,
  component: function ChoiceChipsView({ props }) {
    const t = useTurn();
    const f = t?.turn.facts?.[props.questionId];
    if (!f) return null;
    return (
      <section className="v4-question" aria-label={f.kind === "heard" ? "What I heard" : "A question"}>
        {f.kind === "question" && <p className="v4-prompt">{f.prompt}</p>}
        {f.kind === "heard" && (
          <>
            <p className="v4-prompt">What I heard{f.source === "voice" ? "" : " in what you typed"}:</p>
            <p className="v4-transcript">“{f.transcript}”</p>
            <ul className="v4-heard">{f.items.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </>
        )}
        <div className="v4-chips">{props.optionIds.map((id, i) => <OptionButton key={id} id={id} primary={i === 0} />)}</div>
      </section>
    );
  },
});

const OpenTasks = defineComponent({
  name: "OpenTasks",
  description: D.OpenTasks,
  props: OpenTasksProps,
  component: function OpenTasksView({ props }) {
    const trigger = useTriggerAction();
    return (
      <nav className="v4-chips v4-open-tasks" aria-label="Other requests">
        {props.items.map(({ label, actionId }) => (
          <button key={JSON.stringify(actionId)} type="button" className="v4-chip" onClick={() => trigger(label, undefined, actionId as never)}>
            {label}
          </button>
        ))}
      </nav>
    );
  },
});

function CardBody({ d, variant }: { d: Dish; variant: "full" | "compact" }) {
  return (
    <>
      {variant === "full" && <Photo dishId={d.id} name={d.name} />}
      <div className="v4-card-title">
        <span className="v4-name"><DietMark dish={d} /> {d.name}</span>
        <span className="price">{price(d)}</span>
      </div>
      <p className="v4-meta">
        {[d.pieces ? `${d.pieces} pieces` : d.portion, marks(d)].filter(Boolean).join(" · ")} <Heat dish={d} />
      </p>
      {variant === "full" && <p className="v4-desc">{d.desc}</p>}
    </>
  );
}

/** Choose keeps the program's validated @Do. Other buttons can only use actions issued for this task. */
export function cardActions(d: Dish, taskId: string, choose: unknown, turn: Turn | undefined, trigger: ReturnType<typeof useTriggerAction>) {
  function option(id: string) {
    const action = turn?.actionMap[id];
    if (!action) return;
    return () => trigger(("label" in action && action.label) || "Choose", undefined, plan(id) as never);
  }
  return {
    onAdd: () => trigger(`Add ${d.name}`, undefined, choose as never),
    onMore: option(`e_${sid(taskId)}_${sid(d.id)}`),
    onSimilar: option(`m_${sid(taskId)}`),
  };
}

const DishCard = defineComponent({
  name: "DishCard",
  description: D.DishCard,
  props: DishCardProps,
  component: function DishCardView({ props }) {
    const t = useTurn();
    const trigger = useTriggerAction();
    const task = useMeal((m) => m.tasks.find((task) => task.id === props.taskId));
    const d = DISH_BY_ID[props.dishId];
    if (!d) return null;
    return <DishCardFace dish={d} variant={props.variant} task={task} {...cardActions(d, props.taskId, props.choose, t?.turn, trigger)} />;
  },
});

/** Only the host can attach an editable line to a turn. A model never supplies its quantity or version. */
function AddedCard({ lineId, taskId }: { lineId: string; taskId: string }) {
  const ctx = useTurn();
  const line = useMeal((m) => m.lines.find((l) => l.lineId === lineId));
  const task = useMeal((m) => m.tasks.find((t) => t.id === taskId));
  const dish = line && DISH_BY_ID[line.dishId];
  const change = ctx?.setQuantity;
  if (!dish || !line || !change || line.status !== "proposed" || task?.status !== "fulfilled") return null;
  return <DishCardFace dish={dish} task={task} variant={(task.visible?.ids.length ?? 0) > 2 ? "compact" : "full"}
    qty={line.qty} onQty={(n) => change(line.lineId, n, line.ver)} />;
}

const DietMix = defineComponent({
  name: "DietMix",
  description: D.DietMix,
  props: DietMixProps(DishCard.ref),
  component: function DietMixView({ props }) {
    const render = useRenderNode();
    const scope = useScope();
    const task = useMeal((m) => m.tasks.find((x) => x.id === props.taskId) ?? null);
    const who = useMeal((m) => (task ? audiencesLabel(m, task.audienceIds) : ""));
    if (!task) return null;
    return (
      <section className="v4-task" aria-label={`${courseWord(task.course)} for ${who}`}>
        <h3 className="v4-task-head">{`${courseWord(task.course)} for ${who}`.replace(/^./, (c) => c.toUpperCase())}</h3>
        {props.cards.length > 0 && <div className="v4-cards"><Keyed nodes={props.cards} render={render} scope={`${scope}:${props.taskId}`} /></div>}
        <div className="v4-chips">{props.optionIds.map((id) => <OptionButton key={id} id={id} />)}</div>
      </section>
    );
  },
});

const DishCompare = defineComponent({
  name: "DishCompare",
  description: D.DishCompare,
  props: DishCompareProps,
  component: function DishCompareView({ props }) {
    const trigger = useTriggerAction();
    const ds = props.dishIds.map((id) => DISH_BY_ID[id]).filter(Boolean);
    if (ds.length !== 2) return null;
    const acts = [props.chooseA, props.chooseB];
    return (
      <section className="v4-compare">
        {ds.map((d, i) => (
          <article key={d.id} className="v4-card compact">
            <CardBody d={d} variant="compact" />
            <p className="v4-meta">About {d.macros.protein} g protein</p>
            <button type="button" className="v4-add" onClick={() => trigger(`Add ${d.name}`, undefined, acts[i] as never)}>Add</button>
          </article>
        ))}
      </section>
    );
  },
});

const DishExplainer = defineComponent({
  name: "DishExplainer",
  description: D.DishExplainer,
  props: DishExplainerProps,
  component: function DishExplainerView({ props }) {
    const d = DISH_BY_ID[props.dishId];
    if (!d) return null;
    return (
      <section className="v4-explain">
        <CardBody d={d} variant="full" />
        <p className="v4-meta">About {d.macros.protein} g protein per order · serves {d.servesMin === d.servesMax ? d.servesMin : `${d.servesMin} to ${d.servesMax}`}</p>
        <p className="v4-meta">Allergens: please ask your server.</p>
      </section>
    );
  },
});

export function trayAction(id: string, turn: Turn | undefined, trigger: ReturnType<typeof useTriggerAction>) {
  const action = turn?.actionMap[id];
  if (action?.kind !== "shell" || action.control !== "order") return;
  return () => trigger(action.label ?? "View round", undefined, plan(id) as never);
}

const OrderTray = defineComponent({
  name: "OrderTray",
  description: D.OrderTray,
  props: OrderTrayProps,
  component: function OrderTrayView({ props }) {
    const ctx = useTurn();
    const meal = useMeal((m) => m);
    const open = trayAction(props.optionId, ctx?.turn, useTriggerAction());
    if (!open) return null;
    const bar = <MiniTray meal={meal} onOpen={open} />;
    // Keep the host-issued @Do inside the renderer while placing its button below the input.
    return ctx?.trayDock ? createPortal(bar, ctx.trayDock) : bar;
  },
});

const sections = [StatusNotice, WaiterVoice, ChoiceChips, OpenTasks, DietMix, DishCompare, DishExplainer, OrderTray];
const Section = z.union(sections.map((c) => c.ref) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);

const TurnView = defineComponent({
  name: "Turn",
  description: D.Turn,
  props: TurnProps(Section),
  component: function TurnRoot({ props }) {
    const render = useRenderNode();
    const scope = useScope();
    const facts = useTurn()?.turn.facts;
    const waiter = facts?.n_waiter;
    const added = facts?.added;
    // Keep host questions and holds first, followed by the chosen card, navigation and tray.
    const split = added?.kind === "added" ? props.sections.findIndex((s) => ["OpenTasks", "OrderTray"].includes((s as { typeName: string }).typeName)) : 0;
    const at = split === -1 ? props.sections.length : split;
    return (
      <div className="v4-turn">
        {!waiter && <p className="v4-line">{props.line}</p>}
        {at > 0 && <Keyed nodes={props.sections.slice(0, at)} render={render} scope={scope} />}
        {added?.kind === "added" && <AddedCard key={added.lineId} taskId={added.taskId} lineId={added.lineId} />}
        <Keyed nodes={props.sections.slice(at)} render={render} scope={scope} />
      </div>
    );
  },
});

export const Do = defineAction({ ...DO_ACTION, params: DoParams });
export const tablesayLibrary = createLibrary({ root: "Turn", components: [TurnView, ...sections, DishCard], actions: [Do] });
export { audienceLabel };
