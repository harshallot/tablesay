// The guide prompt and schema, built from the same contracts the phone renders.
import { createLibrary, defineComponent } from "@openuidev/lang-core";
import { z } from "zod/v4";
import {
  ContrastProps, DishFocusProps, EatingTipProps, GUIDE_DESCRIPTIONS as D, GUIDE_EXAMPLE, GUIDE_PREAMBLE, GUIDE_RULES,
  GuideProps, TastingProps,
} from "./spec";

const none = () => null;
const DishFocus = defineComponent({ name: "DishFocus", description: D.DishFocus, props: DishFocusProps, component: none });
const EatingTip = defineComponent({ name: "EatingTip", description: D.EatingTip, props: EatingTipProps, component: none });
const Contrast = defineComponent({ name: "Contrast", description: D.Contrast, props: ContrastProps, component: none });
const Tasting = defineComponent({ name: "Tasting", description: D.Tasting, props: TastingProps, component: none });
const Piece = z.union([DishFocus.ref, EatingTip.ref, Contrast.ref, Tasting.ref]);
const Guide = defineComponent({ name: "Guide", description: D.Guide, props: GuideProps(Piece), component: none });

export const guideServerLibrary = createLibrary({ root: "Guide", components: [Guide, DishFocus, EatingTip, Contrast, Tasting] });
export const guideSchema = guideServerLibrary.toJSONSchema();
export const GUIDE_SYSTEM_PROMPT = guideServerLibrary.prompt({ preamble: GUIDE_PREAMBLE, additionalRules: GUIDE_RULES, examples: [GUIDE_EXAMPLE] });
