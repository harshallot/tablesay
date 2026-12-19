// Contracts for the decision view, shared by the server prompt and the phone's renderer. The model picks the
// main piece, at most two supporting pieces, which of the allowed dishes to show and one headline. Every name,
// price, count, share, budget figure and warning on screen is bound here in app code.
import { z } from "zod/v4";

export const AnswerProps = z.object({ fact: z.enum(["pieces", "price", "serves"]).describe("The fact FACTS gives") });
export const ShortlistProps = z.object({
  dishIds: z.array(z.string()).describe("1 to 3 ids from DISHES, best first. Never invent one."),
  angle: z.enum(["pick", "share", "explore"]).describe("pick: choose one; share: plates for the table; explore: a first look"),
});
export const CompareProps = z.object({ dishIds: z.array(z.string()).describe("2 or 3 ids from DISHES to set side by side") });
export const BudgetNoteProps = z.object({});
export const RefineProps = z.object({ options: z.array(z.enum(["mild", "veg", "under-300", "smaller", "more"])).describe("Only options listed in REFINE") });
export const ChoicesProps = z.object({ options: z.array(z.enum(["crispy", "meal", "drink"])).describe("The CHOICES, in any order") });
export const GoalPickerProps = z.object({});
export const ServiceNoteProps = z.object({});
export const AllergyNoteProps = z.object({});
export const RecoveryProps = z.object({});
export const DecisionProps = (piece: z.core.$ZodType) =>
  z.object({
    headline: z.string().describe("One short line, 60 characters at most, no prices, numbers, ₹ or links"),
    lead: piece,
    support: z.array(piece).describe("At most 2 more pieces that help this decision"),
  });

export const ASK_DESCRIPTIONS = {
  Decision: "One small screen answering one diner request. Root component.",
  Answer: "A direct answer to a fact question, one row per dish when the answer differs.",
  Shortlist: "Up to three dishes with price, why it fits, and how it shares out for the table. Each has its own add.",
  Compare: "Two or three dishes side by side: plates needed, cost, and whether each fits the budget.",
  BudgetNote: "What the table has spent and what is left of its budget.",
  Refine: "One-tap changes to the list, such as milder or vegetarian.",
  Choices: "A few starting points when the diner is open to anything.",
  GoalPicker: "Asks how much protein the diner wants from this meal.",
  ServiceNote: "A request for the server that isn't a dish, kept off the bill.",
  AllergyNote: "An allergy question routed to staff. Never says a dish is safe.",
  Recovery: "The diner's own words with ways forward when nothing on the menu matched.",
};

export const ASK_PREAMBLE =
  "You arrange one small screen in a restaurant's table menu, for a diner who asked something. " +
  "You choose which pieces to show, which of the allowed dishes to put first and one headline. " +
  "You never set prices, counts, availability, preparations, allergy answers or order changes.";

export const ASK_RULES = [
  "JOB tells you what the diner wants. LEADS lists the pieces allowed as lead; SUPPORTS lists the pieces allowed as support.",
  "Use only dish ids listed in DISHES. Shortlist takes 1 to 3 of them; Compare takes 2 or 3 different ones.",
  "At most 2 support pieces. Fewer is better. Never repeat the lead's dishes in a support Shortlist.",
  "Headline in plain English, 60 characters at most. No prices, numbers, ₹, links or markup.",
  "Never claim a dish is safe for an allergy, healthy, high in protein, or enough for a full meal.",
];

export const ASK_EXAMPLE = `root = Decision("Crisp and mild for the table", lead, [r])
lead = Shortlist(["veg-spring-roll", "corn-cheese-balls"], "share")
r = Refine(["veg"])`;
