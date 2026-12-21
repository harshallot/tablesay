// The tablesay@3 library without React, for the parser, the validator and (in phase 4) the stage B prompt.
import { createLibrary, defineAction, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";
import {
  ChoiceChipsProps, DietMixProps, DishCardProps, DishCompareProps, DishExplainerProps, DO_ACTION, DoParams, OpenTasksProps, OrderTrayProps, StatusNoticeProps,
  TABLESAY_DESCRIPTIONS as D, TurnProps, WaiterVoiceProps,
} from "./spec";

const none = () => null;
const DishCard = defineComponent({ name: "DishCard", description: D.DishCard, props: DishCardProps, component: none });
const parts = [
  defineComponent({ name: "StatusNotice", description: D.StatusNotice, props: StatusNoticeProps, component: none }),
  defineComponent({ name: "WaiterVoice", description: D.WaiterVoice, props: WaiterVoiceProps, component: none }),
  defineComponent({ name: "ChoiceChips", description: D.ChoiceChips, props: ChoiceChipsProps.clone(), component: none }),
  defineComponent({ name: "PartySize", description: D.PartySize, props: ChoiceChipsProps.clone(), component: none }),
  defineComponent({ name: "SpiceLevel", description: D.SpiceLevel, props: ChoiceChipsProps.clone(), component: none }),
  defineComponent({ name: "BudgetPicker", description: D.BudgetPicker, props: ChoiceChipsProps.clone(), component: none }),
  defineComponent({ name: "OpenTasks", description: D.OpenTasks, props: OpenTasksProps, component: none }),
  defineComponent({ name: "DietMix", description: D.DietMix, props: DietMixProps(DishCard.ref), component: none }),
  defineComponent({ name: "DishCompare", description: D.DishCompare, props: DishCompareProps, component: none }),
  defineComponent({ name: "DishExplainer", description: D.DishExplainer, props: DishExplainerProps, component: none }),
  defineComponent({ name: "OrderTray", description: D.OrderTray, props: OrderTrayProps, component: none }),
];
const Section = z.union(parts.map((c) => c.ref) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
const Turn = defineComponent({ name: "Turn", description: D.Turn, props: TurnProps(Section), component: none });
export const Do = defineAction({ ...DO_ACTION, params: DoParams });

export const tablesayServerLibrary = createLibrary({ root: "Turn", components: [Turn, ...parts, DishCard], actions: [Do] });
export const tablesaySchema = tablesayServerLibrary.toJSONSchema();
