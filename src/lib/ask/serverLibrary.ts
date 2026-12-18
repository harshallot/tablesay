// The decision prompt and schema, built from the same contracts the phone renders.
import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";
import {
  ASK_DESCRIPTIONS as D, ASK_EXAMPLE, ASK_PREAMBLE, ASK_RULES, AllergyNoteProps, AnswerProps, BudgetNoteProps, ChoicesProps, CompareProps,
  DecisionProps, GoalPickerProps, RecoveryProps, RefineProps, ServiceNoteProps, ShortlistProps,
} from "./spec";

const none = () => null;
const Answer = defineComponent({ name: "Answer", description: D.Answer, props: AnswerProps, component: none });
const Shortlist = defineComponent({ name: "Shortlist", description: D.Shortlist, props: ShortlistProps, component: none });
const Compare = defineComponent({ name: "Compare", description: D.Compare, props: CompareProps, component: none });
const BudgetNote = defineComponent({ name: "BudgetNote", description: D.BudgetNote, props: BudgetNoteProps, component: none });
const Refine = defineComponent({ name: "Refine", description: D.Refine, props: RefineProps, component: none });
const Choices = defineComponent({ name: "Choices", description: D.Choices, props: ChoicesProps, component: none });
const GoalPicker = defineComponent({ name: "GoalPicker", description: D.GoalPicker, props: GoalPickerProps, component: none });
const ServiceNote = defineComponent({ name: "ServiceNote", description: D.ServiceNote, props: ServiceNoteProps, component: none });
const AllergyNote = defineComponent({ name: "AllergyNote", description: D.AllergyNote, props: AllergyNoteProps, component: none });
const Recovery = defineComponent({ name: "Recovery", description: D.Recovery, props: RecoveryProps, component: none });
const all = [Answer, Shortlist, Compare, BudgetNote, Refine, Choices, GoalPicker, ServiceNote, AllergyNote, Recovery];
const Piece = z.union(all.map((c) => c.ref) as unknown as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
const Decision = defineComponent({ name: "Decision", description: D.Decision, props: DecisionProps(Piece), component: none });

export const askServerLibrary = createLibrary({ root: "Decision", components: [Decision, ...all] });
export const askSchema = askServerLibrary.toJSONSchema();
export const ASK_SYSTEM_PROMPT = askServerLibrary.prompt({ preamble: ASK_PREAMBLE, additionalRules: ASK_RULES, examples: [ASK_EXAMPLE] });
