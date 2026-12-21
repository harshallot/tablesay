"use client";
// The tablesay@3 library for the phone. Each adapter is a thin component: its props are references and choices
// only, and it reads names, prices, counts, diet marks and photos from the meal (useMeal) and the menu. Every
// button goes through @Do and the dispatcher; an adapter never writes anything itself.
import { createLibrary, defineAction, defineComponent, useRenderNode, useTriggerAction } from "@openuidev/react-lang";
import { createContext, Fragment, useContext } from "react";
import { createPortal } from "react-dom";
import { z } from "zod/v4";
import { DISH_BY_ID, type Dish } from "../../../data/menu";
import { audienceLabel, audiencesLabel, courseWord } from "../labels";
import { DishCardFace } from "./DishCard";
import { chosenCompareIndex, compareChoose, DishCompareFace, DishExplainerFace } from "./CompareExplainer";
import { sid } from "./brief";
import { MiniTray } from "./OrderTray";
import { DietEditorFace, DietMixFace, StatusNoticeFace, dietLineFor, dietMarksFor } from "./StatusDietMix";
import { dietCounts } from "../dietmix";
import { holdCovers } from "../policy";
import { WaiterVoiceFace, type VoiceControls } from "./WaiterVoice";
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
export const TurnContext = createContext<{
  turn: Turn;
  glow: string | null;
  trayDock?: HTMLElement | null;
  setQuantity?: (id: string, qty: number, ver: number) => void;
  voice: VoiceControls;
  firstTurn: boolean;
} | null>(null);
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

const StatusNotice = defineComponent({
  name: "StatusNotice",
  description: D.StatusNotice,
  props: StatusNoticeProps,
  component: function StatusNoticeView({ props }) {
    const hold = useMeal((m) => m.holds.find((h) => h.id === props.holdId) ?? null);
    const who = useMeal((m) => (hold && hold.scope !== "table" ? audiencesLabel(m, hold.scope.audienceIds) : "the table"));
    const allergen = useMeal((m) => {
      const c = hold?.constraintId ? m.constraints.find((x) => x.id === hold.constraintId) : undefined;
      return c?.type === "allergy" && typeof c.value === "string" ? c.value : undefined;
    });
    const heldDishes = useMeal((m) => {
      if (!hold) return [];
      const names = m.lines
        .filter((l) => holdCovers(hold, m.audiences, l))
        .map((l) => DISH_BY_ID[l.dishId]?.name)
        .filter((n): n is string => !!n);
      return [...new Set(names)];
    });
    if (!hold || hold.releasedAt) return null;
    return <StatusNoticeFace hold={hold} who={who} allergen={allergen} heldDishes={heldDishes} />;
  },
});

const WaiterVoice = defineComponent({
  name: "WaiterVoice",
  description: D.WaiterVoice,
  props: WaiterVoiceProps,
  component: function WaiterVoiceView({ props }) {
    const t = useTurn();
    const f = t?.turn.facts?.[props.noteId];
    if (!t || f?.kind !== "note") return null;
    const missed = props.reason === "no_speech" || props.reason === "unclear" || props.reason === "error";
    return <WaiterVoiceFace {...t.voice} state={missed ? "missed" : "speaking"} message={f.text} transcript={t.turn.input.text} />;
  },
});

function questionControl(name: "ChoiceChips" | "PartySize" | "SpiceLevel" | "BudgetPicker", className: string) {
  return defineComponent({
    name, description: D[name], props: ChoiceChipsProps.clone(),
    component: function QuestionView({ props }) {
      const t = useTurn();
      const trigger = useTriggerAction();
      const f = t?.turn.facts?.[props.questionId];
      if (!t || !f) return null;
      if (f.kind === "heard") return (
        <section className="v4-question" data-state="heard" aria-label="What I heard">
          <p className="v4-prompt">What I heard{f.source === "voice" ? "" : " in what you typed"}:</p>
          <p className="v4-transcript">“{f.transcript}”</p>
          <ul className="v4-heard">{f.items.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <div className="v4-chips">{props.optionIds.map((id, i) => <OptionButton key={id} id={id} primary={i === 0} />)}</div>
        </section>
      );
      if (f.kind !== "question") return null;
      return (
        <section className={className} data-state={f.state ?? "single"} aria-label={f.prompt}
          data-mode={f.mode} data-adults={f.adults} data-kids={f.kids}>
          <p className="question-prompt">{f.prompt}</p>
          <div className="question-options">
            {props.optionIds.map((id) => {
              const action = t.turn.actionMap[id];
              if (!action || !("label" in action)) return null;
              const confirm = f.confirm === id;
              const toggle = action.kind === "op" && action.op.kind === "editQuestion" && name !== "PartySize";
              const label = confirm && name === "ChoiceChips" ? "Done" : action.label ?? "Choose";
              return <button key={id} type="button" className="question-option" data-action={id}
                data-state={confirm ? "confirm" : f.state === "confirmed" ? "change" : f.selected?.includes(id) ? "selected" : "available"}
                aria-pressed={toggle ? f.selected?.includes(id) : undefined}
                onClick={() => trigger(label, undefined, plan(id) as never)}>{label}</button>;
            })}
          </div>
        </section>
      );
    },
  });
}

const ChoiceChips = questionControl("ChoiceChips", "choice-chips");
const PartySize = questionControl("PartySize", "party-size");
const SpiceLevel = questionControl("SpiceLevel", "spice-level");
const BudgetPicker = questionControl("BudgetPicker", "budget-picker");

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
    // A not-on-menu alternative: the why line comes from the host's turn fact, never the program.
    const fact = t?.turn.facts?.notOnMenu;
    const why = !props.taskId && fact?.kind === "notOnMenu" ? fact.why[fact.dishIds.indexOf(d.id)] : undefined;
    return <DishCardFace dish={d} variant={props.variant} task={task} why={why} {...cardActions(d, props.taskId, props.choose, t?.turn, trigger)} />;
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
    const trigger = useTriggerAction();
    const meal = useMeal((m) => m);
    const scope = useScope();
    const task = useMeal((m) => m.tasks.find((x) => x.id === props.taskId) ?? null);
    const who = useMeal((m) => (task ? audiencesLabel(m, task.audienceIds) : ""));
    const rules = useMeal((m) => (task ? m.audiences.filter((a) => task.audienceIds.includes(a.id)).flatMap((a) => a.rules) : []));
    const allergyLine = useMeal((m) => {
      if (!task) return undefined;
      const names = m.constraints
        .filter((c) => c.type === "allergy" && c.strength === "restriction" && typeof c.value === "string"
          && (c.subject === "meal" || (typeof c.subject === "object" && "audienceId" in c.subject && task.audienceIds.includes(c.subject.audienceId))))
        .map((c) => String(c.value));
      const unique = [...new Set(names)];
      return unique.length ? `Allergy: ${unique.join(", ")}` : undefined;
    });
    // Elicitation mode: taskId carries the host question id; counts and allergies read from the meal.
    if (props.taskId.startsWith("dietmix:")) {
      const qid = props.taskId.slice("dietmix:".length);
      const pending = meal.pending.find((q) => q.id === qid && q.payload.kind === "diet_mix");
      if (!pending || pending.payload.kind !== "diet_mix") return null;
      const prefix = `dm_${sid(qid)}_`;
      const actionIds: Record<string, string> = {};
      for (const id of props.optionIds) if (id.startsWith(prefix)) actionIds[id.slice(prefix.length)] = id;
      return (
        <DietEditorFace
          counts={dietCounts(meal.audiences)}
          total={meal.party.total}
          rows={pending.payload.rows}
          constraints={meal.constraints}
          lockedAllergies={meal.constraints
            .filter((c) => c.type === "allergy" && c.subject === "meal" && typeof c.value === "string"
              && meal.holds.some((h) => h.constraintId === c.id && !h.releasedAt
                && meal.lines.some((l) => holdCovers(h, meal.audiences, l))))
            .map((c) => String(c.value))}
          note={pending.payload.note}
          confirmed={!!pending.payload.confirmed}
          actionIds={actionIds}
          onAction={(id) => {
            const a = meal.turns.find((t) => t.status === "active")?.actionMap[id];
            trigger(("label" in (a ?? {}) && (a as { label?: string }).label) || "Choose", undefined, plan(id) as never);
          }}
        />
      );
    }
    // No task: the closest alternatives to a dish that is not on the menu. The host note above says so.
    if (!task && props.taskId === "") {
      return (
        <DietMixFace
          ariaLabel="Closest on the menu"
          cards={props.cards.length > 0 ? <div className="v4-cards"><Keyed nodes={props.cards} render={render} scope={`${scope}:missing`} /></div> : null}
        />
      );
    }
    if (!task) return null;
    const heading = `${courseWord(task.course)} for ${who}`.replace(/^./, (c) => c.toUpperCase());
    return (
      <DietMixFace
        heading={heading}
        ariaLabel={`${courseWord(task.course)} for ${who}`}
        marks={dietMarksFor(rules)}
        dietLine={dietLineFor(rules) || undefined}
        allergyLine={allergyLine}
        cards={props.cards.length > 0 ? <div className="v4-cards"><Keyed nodes={props.cards} render={render} scope={`${scope}:${props.taskId}`} /></div> : null}
        options={<div className="v4-chips">{props.optionIds.map((id) => <OptionButton key={id} id={id} />)}</div>}
      />
    );
  },
});

const DishCompare = defineComponent({
  name: "DishCompare",
  description: D.DishCompare,
  props: DishCompareProps,
  component: function DishCompareView({ props }) {
    const trigger = useTriggerAction();
    const t = useTurn();
    const task = useMeal((m) => (props.taskId ? m.tasks.find((x) => x.id === props.taskId) : undefined));
    const lines = useMeal((m) => m.lines);
    const ds = props.dishIds.map((id) => DISH_BY_ID[id]).filter(Boolean);
    if (ds.length !== 2) return null;
    const dishes = ds as [Dish, Dish];
    const fact = t?.turn.facts?.compare;
    const host = !props.taskId && fact?.kind === "compare" && fact.dishIds.join() === props.dishIds.join() ? fact : undefined;
    return (
      <DishCompareFace
        dishes={dishes}
        task={task}
        bestIndex={host?.best}
        prefs={host?.prefs}
        chosen={chosenCompareIndex(dishes, task, lines)}
        onChoose={[compareChoose(dishes[0], props.chooseA, trigger), compareChoose(dishes[1], props.chooseB, trigger)]}
      />
    );
  },
});

const DishExplainer = defineComponent({
  name: "DishExplainer",
  description: D.DishExplainer,
  props: DishExplainerProps,
  component: function DishExplainerView({ props }) {
    const inRound = useMeal((m) => m.lines.some((l) => l.dishId === props.dishId && l.status !== "held"));
    const d = DISH_BY_ID[props.dishId];
    if (!d) return null;
    return <DishExplainerFace dish={d} inRound={inRound} />;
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

const sections = [StatusNotice, WaiterVoice, ChoiceChips, PartySize, SpiceLevel, BudgetPicker, OpenTasks, DietMix, DishCompare, DishExplainer, OrderTray];
const Section = z.union(sections.map((c) => c.ref) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);

const TurnView = defineComponent({
  name: "Turn",
  description: D.Turn,
  props: TurnProps(Section),
  component: function TurnRoot({ props }) {
    const render = useRenderNode();
    const scope = useScope();
    const ctx = useTurn();
    const facts = ctx?.turn.facts;
    const waiter = facts?.n_waiter;
    const added = facts?.added;
    // Keep host questions and holds first, followed by the chosen card, navigation and tray.
    const split = added?.kind === "added" ? props.sections.findIndex((s) => ["OpenTasks", "OrderTray"].includes((s as { typeName: string }).typeName)) : 0;
    const at = split === -1 ? props.sections.length : split;
    return (
      <div className="v4-turn">
        {!waiter && ctx && (
          <WaiterVoiceFace {...ctx.voice} state={ctx.firstTurn ? "idle" : "speaking"}
            message={ctx.firstTurn ? "Hello! I'm Tablesay. Tell me who is eating and what you feel like." : props.line}
            transcript={facts?.h_heard?.kind === "heard" ? undefined : ctx.turn.input.text} />
        )}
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
