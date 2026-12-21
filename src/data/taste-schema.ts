import { z } from "zod/v4";
import { MENU } from "./menu.generated";

const score = z.number().int().min(0).max(3);
const tasteWord = z.enum([
  "tangy", "sweet", "smoky", "rich", "fresh", "creamy", "savoury", "tart",
  "sour", "bitter", "earthy", "fruity", "floral", "herby", "toasty", "roasted",
  "salty", "aromatic", "zesty", "malty", "bright", "delicate", "refreshing", "umami",
]);
export const TasteEstimate = z.strictObject({
  tangy: score, sweet: score, smoky: score, rich: score, fresh: score,
  words: z.array(tasteWord).max(3).refine((words) => new Set(words).size === words.length),
});
// Zod 4 requires every enum key exactly once and refuses unknown keys.
export const TasteFile = z.record(z.enum(MENU.map((d) => d.id)), TasteEstimate.extend({ status: z.literal("estimated") }));
