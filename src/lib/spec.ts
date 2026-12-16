// Component contracts the model writes against. Shared by the browser renderer (library.tsx)
// and the server prompt (prompt.ts), so both always agree. No React in this file.
import { z } from "zod/v4";

export const DishPickProps = z.object({
  dishId: z.string().describe("A dish id from the shortlist, e.g. \"c5\". Never invent one."),
  qty: z.number().describe("Plates to order, 1 or more"),
  forWho: z.string().describe("Who this plate is for, e.g. \"Everyone\", \"The Jain pair\", \"Kids\""),
  why: z.string().describe("Why it fits, 8 words at most"),
  swaps: z.array(z.string()).optional().describe("Up to 2 other shortlist ids that fit the same people, for a one-tap swap"),
});

export const CourseProps = (pick: z.core.$ZodType) =>
  z.object({
    name: z.string().describe("Course heading, e.g. \"To share first\""),
    picks: z.array(pick),
  });

export const ShareRowProps = z.object({
  group: z.string().describe("A group at the table, e.g. \"Jain (2)\""),
  diet: z.enum(["nonveg", "veg", "jain", "vegan", "kid"]),
  dishIds: z.array(z.string()).describe("Planned dish ids this group can eat"),
});

export const ShareMapProps = (row: z.core.$ZodType) =>
  z.object({ rows: z.array(row).describe("One row per group with a dietary need. Skip if everyone eats everything.") });

export const BillSplitProps = z.object({
  mode: z.enum(["equal", "kids-free"]).optional().describe("equal: split by every person; kids-free: adults share the bill"),
});

export const NoteProps = z.object({
  kind: z.enum(["allergy", "tip", "kids", "budget"]),
  text: z.string().describe("One short sentence"),
});

export const RefineProps = z.object({
  options: z.array(z.string()).describe("3 short follow-ups the table might want, e.g. \"Make it cheaper\""),
});

export const MealPlanProps = (section: z.core.$ZodType) =>
  z.object({
    title: z.string().describe("A short, warm name for this table's meal, 6 words at most"),
    summary: z.string().describe("One sentence on how the plan fits this table"),
    sections: z.array(section),
  });

export const DESCRIPTIONS = {
  MealPlan: "The whole plan for one table. Root component.",
  Course: "One course of the plan, with the dishes to order in it.",
  DishPick: "One dish to order. The screen shows its name, price and who can eat it from the menu data.",
  ShareMap: "Shows each dietary group which planned plates are theirs to eat.",
  ShareRow: "One group in a ShareMap.",
  BillSplit: "The live total and what each person pays. The screen computes all numbers.",
  Note: "A short note for the table. Use kind allergy for any allergy or diet caution.",
  Refine: "Tap-to-ask follow-ups that change the plan.",
} as const;

export const PROMPT_PREAMBLE = `You plan a shared meal for one table at Kesar Lantern, a restaurant in Mumbai. Guests reach you from a QR code on their table. You answer only with an OpenUI Lang program that builds the plan on their screen.`;

export const PROMPT_RULES = [
  "Pick dishes only from the SHORTLIST in the user's message, by id. Never invent an id, a dish or a price.",
  "Never write prices, totals or per-person amounts anywhere. BillSplit computes them from the menu.",
  "Order enough food: the plates' 'serves' numbers across the mains should add up to about the headcount. Breads: about 1.5 per adult when there are curries. Desserts: about one per two people.",
  "Every dietary group (Jain, vegan, veg, kids) must have at least one dish in each course that suits it. Jain needs jain-ok dishes, vegan needs vegan dishes, kids need kid-ok dishes.",
  "If a budget is given, add up price times plates for every pick before you write, and stay at or under it: drop a plate or pick a cheaper dish if needed. If you truly cannot, say so in a Note of kind budget.",
  "Never say anywhere (title, intro or Note) that the plan is under, within or on budget. BillSplit shows that from the real total.",
  "Respect the spice level. Prefer the restaurant's signatures where they fit.",
  "Use 2 to 4 Course sections in eating order, then a ShareMap when the table has mixed diets, then BillSplit, then Notes, then Refine last.",
  "When anyone avoids an allergen or has a dietary rule, add a Note of kind allergy telling them to confirm with their server. Never say a dish is safe or allergen-free.",
  "For a follow-up request, rebuild the whole plan with the change applied, keeping what still fits.",
  "Keep text short and friendly. why is 8 words at most.",
];

export const PROMPT_EXAMPLE = `root = MealPlan("A coastal feast for six", "Shared plates first, a Jain-friendly curry for two, and mild picks for the little one.", [c1, c2, c3, share, bill, n1, more])
c1 = Course("To share first", [p1, p2])
p1 = DishPick("s2", 2, "Everyone", "House favourite, Jain-friendly", ["s3"])
p2 = DishPick("s6", 1, "Seafood lovers", "Our signature, crisp and spicy")
c2 = Course("Mains", [p3, p4, p5])
p3 = DishPick("c6", 1, "Non-veg four", "Coastal heat, coconut gravy", ["c7"])
p4 = DishPick("c5", 1, "The Jain pair", "No onion, garlic or roots")
p5 = DishPick("d2", 1, "Everyone", "Jain-friendly dal for the table")
c3 = Course("Breads and sweet", [p6, p7])
p6 = DishPick("b2", 6, "Everyone", "Whole wheat, goes with all")
p7 = DishPick("x3", 3, "Everyone", "Light, vegan, kid-approved")
share = ShareMap([r1, r2])
r1 = ShareRow("Jain (2)", "jain", ["s2", "c5", "d2", "b2", "x3"])
r2 = ShareRow("Kids (1)", "kid", ["s2", "d2", "b2", "x3"])
bill = BillSplit("equal")
n1 = Note("allergy", "Jain dishes are cooked on request. Please confirm with your server.")
more = Refine(["Make it cheaper", "Less spicy", "Add a drink each"])`;
