// The tablesay@3 library's contract, shared by the phone's renderer and the server's prompt and parser.
// Model-facing props are references and choices only: task ids, dish ids, variants, reasons and host option
// ids. Names, prices, counts, diet marks and photos are resolved on the phone from the meal and the menu.
// Positional props are append-only; bump REGISTRY_VERSION on any signature change.
import { action } from "@openuidev/lang-core";
import { z } from "zod/v4";

/** Text a program may write: short, no digits or rupees, and no allergy, health, safety or kitchen-status words. */
const BANNED = /\brejecting\b|\d|₹|rs\.?\s|rupee|allerg|safe|health|medical|kitchen|chef|cook|ready|minute|wait|stock|sold out|popular|bestsell|best-sell|trending|confirm|server|paid|payment|calorie|protein|gluten|nut-free|guarantee/i;
export const lintText = (s: unknown) => typeof s === "string" && s.trim().length > 0 && s.length <= 140 && !BANNED.test(s);

export const NOTE_REASONS = ["added", "refused", "missing", "conflict", "unclear", "no_speech", "error", "ran_out", "nothing", "kept"] as const;

export const StatusNoticeProps = z.object({ holdId: z.string().describe("A hold id from HOLDS") });
export const WaiterVoiceProps = z.object({
  noteId: z.string().describe("A note id from NOTES"),
  reason: z.enum(NOTE_REASONS).describe("The note's reason, as given"),
});
export const ChoiceChipsProps = z.object({
  questionId: z.string().describe("A question id from QUESTIONS"),
  optionIds: z.array(z.string()).describe("That question's option ids, in the order given"),
});
export const OpenTasksProps = z.object({
  items: z.array(z.object({
    label: z.string().describe("Copy the summary label from openTasks exactly"),
    actionId: action().describe("@Do with the corresponding focus action id"),
  })),
});
export const DishCardProps = z.object({
  taskId: z.string().describe("The task this card belongs to"),
  dishId: z.string().describe("One of that task's eligible dish ids"),
  variant: z.enum(["full", "compact"]).describe("full for one or two cards, compact for three"),
  choose: action().describe("@Do with the task's choose option for this dish"),
});
export const DietMixProps = (card: z.core.$ZodType) =>
  z.object({
    taskId: z.string().describe("A task id from TASKS"),
    cards: z.array(card).describe("One to three DishCards for this task, or none while it is pending"),
    optionIds: z.array(z.string()).describe("The task's own option ids (more, neither, not now)"),
  });
export const DishCompareProps = z.object({
  taskId: z.string().describe("A task id from TASKS"),
  dishIds: z.array(z.string()).describe("Exactly the two dish ids the guest asked to compare"),
  chooseA: action().describe("@Do with the choose option for the first dish"),
  chooseB: action().describe("@Do with the choose option for the second dish"),
});
export const DishExplainerProps = z.object({ dishId: z.string().describe("A dish id from EXPLAIN") });
export const OrderTrayProps = z.object({
  roundId: z.string().describe("ROUND"),
  optionId: z.string().describe("The tray's review option id"),
});
export const TurnProps = (section: z.core.$ZodType) =>
  z.object({
    line: z.string().describe("One short friendly sentence, under 140 characters, no digits, prices, or health, safety or kitchen claims"),
    sections: z.array(section).describe("Holds first, then one waiter note, one question, OpenTasks, the focused task, explainers and the tray"),
  });

export const TABLESAY_DESCRIPTIONS = {
  Turn: "One waiter turn: a line and its sections. Root component.",
  StatusNotice: "A hold on part of the order (an allergy or a conflict), with what happens next.",
  WaiterVoice: "A short note from the waiter: something left out, not found, or not caught.",
  ChoiceChips: "A single or multiple choice question or its confirmed answer.",
  PartySize: "Host controls for adult and child counts.",
  SpiceLevel: "Host heat levels for the named audience.",
  BudgetPicker: "Host price tiers for the current table.",
  OpenTasks: "Summary chips for the remaining tasks and questions. Use only the host's labels and actions.",
  DietMix: "One task's section: who it's for, its dish cards and its own options.",
  DishCard: "One dish with its name, price, diet marks and an Add button.",
  DishCompare: "Two dishes side by side, each with its own Add.",
  DishExplainer: "What a dish is: description, portion, heat, diet marks and protein.",
  OrderTray: "The round so far, with a button to review it.",
};

export const DO_ACTION = { name: "Do", description: "Runs one host option by its id." } as const;
export const DoParams = z.object({ actionId: z.string() });
export const ENABLED = ["Turn", "StatusNotice", "WaiterVoice", "ChoiceChips", "PartySize", "SpiceLevel", "BudgetPicker", "OpenTasks", "DietMix", "DishCard", "DishCompare", "DishExplainer", "OrderTray"] as const;
