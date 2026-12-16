// Server-only: builds the system prompt from the same contracts the browser renders.
import { createLibrary, defineComponent, generateSystemPrompt, type PromptOptions } from "@openuidev/lang-core";
import { z } from "zod/v4";
import {
  BillSplitProps, CourseProps, DESCRIPTIONS, DishPickProps, MealPlanProps, NoteProps,
  PROMPT_EXAMPLE, PROMPT_PREAMBLE, PROMPT_RULES, RefineProps, ShareMapProps, ShareRowProps,
} from "./spec";

const none = () => null;
const DishPick = defineComponent({ name: "DishPick", description: DESCRIPTIONS.DishPick, props: DishPickProps, component: none });
const Course = defineComponent({ name: "Course", description: DESCRIPTIONS.Course, props: CourseProps(DishPick.ref), component: none });
const ShareRow = defineComponent({ name: "ShareRow", description: DESCRIPTIONS.ShareRow, props: ShareRowProps, component: none });
const ShareMap = defineComponent({ name: "ShareMap", description: DESCRIPTIONS.ShareMap, props: ShareMapProps(ShareRow.ref), component: none });
const BillSplit = defineComponent({ name: "BillSplit", description: DESCRIPTIONS.BillSplit, props: BillSplitProps, component: none });
const Note = defineComponent({ name: "Note", description: DESCRIPTIONS.Note, props: NoteProps, component: none });
const Refine = defineComponent({ name: "Refine", description: DESCRIPTIONS.Refine, props: RefineProps, component: none });
const Section = z.union([Course.ref, ShareMap.ref, BillSplit.ref, Note.ref, Refine.ref]);
const MealPlan = defineComponent({ name: "MealPlan", description: DESCRIPTIONS.MealPlan, props: MealPlanProps(Section), component: none });

export const serverLibrary = createLibrary({
  root: "MealPlan",
  components: [MealPlan, Course, DishPick, ShareMap, ShareRow, BillSplit, Note, Refine],
});

export const promptOptions: PromptOptions = {
  preamble: PROMPT_PREAMBLE,
  additionalRules: PROMPT_RULES,
  examples: [PROMPT_EXAMPLE],
};

/** Full prompt, for any model called directly. */
export const SYSTEM_PROMPT = serverLibrary.prompt(promptOptions);

/** Gateway form: OpenUI Gateway validates the stream against this library and corrects it. */
export const GATEWAY_SYSTEM_PROMPT = generateSystemPrompt({
  cloud: true,
  library: { ...serverLibrary.toSpec(), schema: serverLibrary.toJSONSchema() },
  promptOptions: { preamble: PROMPT_PREAMBLE, additionalRules: PROMPT_RULES, examples: [PROMPT_EXAMPLE] },
});
