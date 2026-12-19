// Component contracts the model writes against. Shared by the browser renderer (library.tsx)
// and the server prompt (prompt.ts), so both always agree. No React in this file.
// The model chooses dish ids and short words. Plate counts, pieces, who-gets-what and money are computed in code.
import { z } from "zod/v4";

export const DishPickProps = z.object({
  dishId: z.string().describe("A dish id from CANDIDATES, e.g. \"paneer-tikka\". Never invent one."),
  qty: z.number().describe("Your plate estimate. Shared plates are recounted by the screen; for one-each items like breads it is the count"),
  forWho: z.string().describe("Who it suits, e.g. \"Everyone\", \"Veg diners\", \"Chicken lovers\". No personal names"),
  why: z.string().describe("Why it fits, 8 words at most"),
  swaps: z.array(z.string()).optional().describe("Up to 2 other CANDIDATES ids that suit the same people"),
});

export const CourseProps = (pick: z.core.$ZodType) =>
  z.object({
    name: z.string().describe("Course heading, e.g. \"To share first\""),
    picks: z.array(pick),
  });

export const ShareRowProps = z.object({
  group: z.string().describe("A group at the table, e.g. \"Veg (2)\""),
  diet: z.enum(["veg", "jain", "vegan", "chicken", "both"]),
  dishIds: z.array(z.string()).describe("Planned dish ids this group can eat"),
});

export const ShareMapProps = (row: z.core.$ZodType) =>
  z.object({ rows: z.array(row).describe("One row per group. The screen recomputes pieces per group from the menu.") });

export const BillSplitProps = z.object({
  mode: z.enum(["equal"]).optional().describe("equal: an estimate split across everyone eating this round"),
});

export const NoteProps = z.object({
  kind: z.enum(["allergy", "tip", "budget", "jain"]),
  text: z.string().describe("One short sentence"),
});

export const RefineProps = z.object({
  options: z.array(z.string()).describe("2 or 3 short follow-ups, e.g. \"Less spicy\", \"More chicken\""),
});

export const MealPlanProps = (section: z.core.$ZodType) =>
  z.object({
    title: z.string().describe("A short heading, e.g. \"Starters for six\", 5 words at most"),
    summary: z.string().describe("One short sentence on how the round fits the table"),
    sections: z.array(section),
  });

export const DESCRIPTIONS = {
  MealPlan: "One round for one table. Root component.",
  Course: "A group of dishes in this round.",
  DishPick: "One dish. The screen shows its name, price, pieces and the plate count from the menu data.",
  ShareMap: "Shows how the plates are shared between the groups at the table. The screen computes it.",
  ShareRow: "One group in a ShareMap.",
  BillSplit: "The live round total and an equal split estimate. The screen computes all numbers.",
  Note: "A short note. Use kind allergy for any allergy caution. Never use kind jain.",
  Refine: "Tap-to-ask follow-ups that change the round.",
} as const;

export const PROMPT_PREAMBLE = `You help one table order the next round at Menu Sagar, a busy family restaurant in Mumbai. You answer only with an OpenUI Lang program that builds the round on their screen.`;

export const PROMPT_RULES = [
  "Pick dishes only from CANDIDATES in the user's message, by id. Never invent an id, a dish, a price or a piece count.",
  "Plan only the course asked for. Starters first means starters only: no mains, drinks or dessert.",
  "For starters to share, pick 2 to 4 different dishes. Every group listed must have at least one dish it can eat. Vary ingredient, texture and heat; never two dishes of the same main ingredient unless asked.",
  "Never write prices, totals, piece counts or per-person amounts. The screen computes them.",
  "Never claim a dish is safe for an allergy, healthy, popular or quick. Never mention alcohol.",
  "If a budget is given, prefer cheaper candidates. Never say the plan is within budget.",
  "Use one Course for a starter round. Then a ShareMap when the table has more than one group, then BillSplit, then Notes, then Refine last.",
  "Jain dishes are listed on the menu as their own dishes. Never write a note about Jain preparation or confirming Jain with the server.",
  "For a follow-up request, rebuild the round with the change applied, keeping what still fits.",
  "Keep text short, warm and plain. A little Hinglish is fine. why is 8 words at most. No personal names.",
];

export const PROMPT_EXAMPLE = `root = MealPlan("Starters for six", "Paneer for everyone, chicken for the four who eat it.", [c1, share, bill, more])
c1 = Course("To share first", [p1, p2])
p1 = DishPick("paneer-tikka", 2, "Everyone", "Smoky, mild enough for all", ["hara-bhara-kabab"])
p2 = DishPick("chicken-lollipop", 1, "Chicken lovers", "Crisp, spicy, made for sharing", ["chicken-tikka"])
share = ShareMap([r1, r2])
r1 = ShareRow("Veg (2)", "veg", ["paneer-tikka"])
r2 = ShareRow("Chicken & veg (4)", "both", ["paneer-tikka", "chicken-lollipop"])
bill = BillSplit("equal")
more = Refine(["Less spicy", "More chicken"])`;
