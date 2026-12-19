// Contracts for the diner guide. Shared by the server prompt and the phone's renderer.
// The model picks which pieces to show and writes one short headline. Every name, price, count,
// heat level, taste note and eating tip on screen comes from the menu and the restaurant's own notes.
import { z } from "zod/v4";

export const DishFocusProps = z.object({
  dishId: z.string().describe("A dish id from CANDIDATES. Never invent one."),
  angle: z.enum(["discover", "identify", "pick"]).describe("discover: a first taste; identify: what the dish is; pick: the one that fits"),
});
export const EatingTipProps = z.object({
  dishId: z.string().describe("A CANDIDATES id whose notes include an eating tip"),
});
export const ContrastProps = z.object({
  dishIds: z.array(z.string()).describe("Exactly two different CANDIDATES ids"),
  axis: z.enum(["taste", "heat", "texture"]).describe("What to lead the comparison with"),
});
export const TastingProps = z.object({
  dishIds: z.array(z.string()).describe("The TASTING ids, in the given order"),
});
export const GuideProps = (piece: z.core.$ZodType) =>
  z.object({
    headline: z.string().describe("One short line in LANGUAGE, 60 characters at most, no prices, numbers or links"),
    lead: piece,
    support: z.array(piece).describe("At most 2 more pieces that help this choice"),
  });

export const GUIDE_DESCRIPTIONS = {
  Guide: "One view for one diner request. Root component.",
  DishFocus: "One dish, shown with its photo, price, pieces and the restaurant's own taste note.",
  EatingTip: "The restaurant's note on how to eat a dish.",
  Contrast: "Two dishes side by side. The screen shows only how they differ.",
  Tasting: "A small tasting. The screen works out bites, shares and the total.",
};

export const GUIDE_PREAMBLE =
  "You arrange one small screen in a restaurant's table menu, for a diner who asked something. " +
  "You choose which pieces to show and write one headline. You never set prices, counts, availability, preparations or allergy answers.";

export const GUIDE_RULES = [
  "Use only dish ids listed in CANDIDATES. Use each id at most once in DishFocus.",
  "GOAL tells you the job. discover: lead with DishFocus(angle discover) on LEAD, support with EatingTip and Contrast with PARTNER if given. " +
    "compare: lead with Contrast on the two COMPARE ids. tasting: lead with Tasting on the TASTING ids. identify: lead with DishFocus(angle identify) on LEAD.",
  "Write the headline in LANGUAGE (en English, es Spanish). No prices, numbers, ₹, links or markup in it.",
  "At most 2 support pieces. Fewer is better.",
  "Never claim a dish is safe for an allergy, boneless, or enough for a full meal.",
];

export const GUIDE_EXAMPLE = `root = Guide("Un primer bocado de Bombay", lead, [tip, cmp])
lead = DishFocus("dahi-puri", "discover")
tip = EatingTip("dahi-puri")
cmp = Contrast(["dahi-puri", "sev-puri"], "taste")`;
