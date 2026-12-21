// Stage B: Gemini composes the active turn in OpenUI Lang from the brief and the registry prompt only. Nothing it
// writes is trusted: the phone splices in the host's own sections, validates the whole program against the brief
// it holds, and shows it only if every rule passes. Otherwise the composer's program is shown. Also the prompt
// pieces of the "single" arm, which returns stage A's facts and a program from one call.
import { z } from "zod/v4";
import { tablesayServerLibrary } from "../openui/schema";
import { STAGE_A_JSON_SCHEMA } from "./schema";

// Next inlines just this non-secret setting in both builds. Invalid values keep the default.
const configured = Number(process.env.TABLESAY_STAGE_B_MS);
export const STAGE_B_BUDGET_MS = Number.isFinite(configured) && configured > 0 ? configured : 2500;

/** The static registry and instructions form the same prefix for every turn. */
export const STAGE_B_RULES = [
  "Compose the next useful step for the diner from the enabled components and the eligible ids only.",
  "Root is Turn(line, sections). line is one short friendly sentence under 140 characters with no digits, prices or health, safety or kitchen claims.",
  "Show only the focused task in full. Use its own audience. The host supplies the remaining requests as chips.",
  "The offer is ranked by ingredient and taste. Keep the strongest matches first. When the guest wants alternatives, offer them warmly.",
  "Use the full variant for one or two DishCards and compact for three.",
  "Name statements exactly as the brief says: t_<taskId> for a section, d_<taskId>_<dishId> for a card.",
  "Use only @Do with action ids from the brief. Do not write prices, quantities, totals, availability or status.",
  "Return only the OpenUI Lang program.",
];

export const STAGE_B_FIELDS = [
  "The JSON brief has at most one task. Use its exact section name, the first two ranked offers when available and its options as literal optionIds. Use no cards if pending. Compare only the pair in compare.",
  "When the brief's compare is not null, also write compare = DishCompare(\"\", [dishIds as given], @Do(choose[0]), @Do(choose[1])) and include compare in the root sections.",
  "When the brief's notOnMenu is not null, the guest asked about a dish that is not on the menu: also write missing = DietMix(\"\", [one DishCard(\"\", dishId, \"compact\", @Do(choose[i])) per dishId as given, named d__<dishId with every - written as _>], []) and include missing in the root sections. The host writes the not-on-menu note itself.",
  "For each offer use card as the statement name, dishId as supplied and @Do with the choose id. Never wrap @Do in Action or an object.",
  "Write only the root, the focused section, its cards and a DishExplainer for each id in explain. The host adds ChoiceChips, PartySize, SpiceLevel, BudgetPicker, OpenTasks, holds, notes and tray.",
  "When dietMix is not null, the host is asking who eats what and writes that editor itself: do not write a DietMix for it and do not invent counts or diets.",
  "Example format (replace all ids from the brief):",
  'root = Turn("Here is an idea for you.", [t_task_a])',
  't_task_a = DietMix("task_a", [d_task_a_paneer_tikka], ["x_task_a"])',
  'd_task_a_paneer_tikka = DishCard("task_a", "paneer-tikka", "full", @Do("c_task_a_paneer_tikka"))',
];

export const STAGE_B_SYSTEM = tablesayServerLibrary.prompt({ toolCalls: false, bindings: false, builtinFunctions: false, additionalRules: [...STAGE_B_RULES, ...STAGE_B_FIELDS] });

const id = z.string().min(1).max(80);
const OfferDish = z.object({
  dishId: id,
  card: id,
  choose: id,
});
export const ModelBrief = z.object({
  question: z.object({ id, component: z.enum(["ChoiceChips", "PartySize", "SpiceLevel", "BudgetPicker"]).optional(), options: z.array(id).max(64) }).nullable(),
  tasks: z
    .array(
      z.object({
        taskId: id,
        section: id,
        for: z.string().max(80),
        purpose: z.enum(["suggest", "compare", "explain"]),
        course: z.string().max(24).nullable(),
        taste: z.string().max(40).nullable(),
        ingredient: z.string().max(40).nullable(),
        pending: z.boolean(),
        compare: z.array(id).max(2).nullable(),
        offer: z.array(OfferDish).max(24),
        options: z.array(id).max(6),
      }),
    )
    .max(1),
  compare: z.object({ dishIds: z.array(id).length(2), choose: z.array(id).length(2) }).nullable(),
  notOnMenu: z.object({ dishIds: z.array(id).min(1).max(2), choose: z.array(id).min(1).max(2), why: z.array(z.string().max(160)).min(1).max(2) }).nullable(),
  explain: z.array(id).max(4),
  dietMix: z.object({ options: z.array(id).max(24) }).nullable(),
});
export type ModelBrief = z.infer<typeof ModelBrief>;

export const StageBRequest = z.object({
  stage: z.literal("b"),
  contractVersion: z.literal(1),
  eventId: z.string().min(8).max(80),
  registryVersion: z.string().max(40),
  brief: ModelBrief,
});
export type StageBRequest = z.infer<typeof StageBRequest>;

export function stageBCompletion(brief: ModelBrief) {
  return {
    max_tokens: 700,
    messages: [
      { role: "system" as const, content: STAGE_B_SYSTEM },
      { role: "user" as const, content: `BRIEF:\n${JSON.stringify(brief)}` },
    ],
  };
}

/** A model's program arrives as plain text; a code fence around it is taken off, nothing else is changed. */
export function cleanProgram(raw: string): string {
  const t = raw.trim();
  const fenced = t.match(/^```[a-z-]*\n([\s\S]*?)\n?```$/i);
  return (fenced ? fenced[1] : t).trim();
}

// ---------- the single arm ----------

export const SINGLE_RULES = `After the facts, compose the screen for this turn in OpenUI Lang, in the field program.
${STAGE_B_RULES.join("\n")}
When the guest asks to compare two named dishes, write compare = DishCompare("", ["<first dish id>", "<second dish id>"], @Do("c_cmp_<first dish id with every - written as _>"), @Do("c_cmp_<second dish id with every - written as _>")) and include compare in the root sections.
A new suggestion task's taskId is its change ref (for example c2), never an audience ref. An existing task keeps its id from CONTEXT.
Names: a section is t_<taskId>; a card is d_<taskId>_<dishId with every - written as _>; its choose is @Do("c_<taskId>_<dishId with every - written as _>"); a task's optionIds are ["x_<taskId>"], adding "m_<taskId>" when more than three dishes suit.
For example, for change c2 and dish veg-spring-roll:
t_c2 = DietMix("c2", [d_c2_veg_spring_roll], ["x_c2"])
d_c2_veg_spring_roll = DishCard("c2", "veg-spring-roll", "full", @Do("c_c2_veg_spring_roll"))
Show one task in full. The host supplies the remaining tasks as summary chips.
Pick dishes only from MENU, and only ones that suit everyone the task is for: a Jain group only jain dishes, a vegan group only vegan dishes, a veg group only veg dishes.
The host adds holds, notes, questions and the order tray itself. Write only the line, the task sections and any explainers.
Write every action as @Do("<id>") on its own, never inside Action([...]) or as an object.`;

export const SINGLE_SYSTEM_TAIL = tablesayServerLibrary.prompt({ toolCalls: false, bindings: false, builtinFunctions: false });

/** Stage A's schema with one more field, program, for the single arm. */
export const SINGLE_JSON_SCHEMA = {
  ...STAGE_A_JSON_SCHEMA,
  required: [...STAGE_A_JSON_SCHEMA.required, "program"],
  properties: { ...STAGE_A_JSON_SCHEMA.properties, program: { type: "string", description: "The OpenUI Lang program for this turn." } },
} as const;

/**
 * The single arm names a new task by its change ref; the host minted the real id. Every name and string that
 * carries the ref is rewritten to the minted id: t_c2 → t_task_ab12, "c2" → "task_ab12". Nothing else changes.
 */
export function rewriteRefs(program: string, idMap: Record<string, string>): string {
  let out = program;
  const sid = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
  for (const [ref, real] of Object.entries(idMap)) {
    if (!/^[A-Za-z0-9_]+$/.test(ref) || !real.startsWith("task_")) continue;
    const r = sid(real);
    out = out
      .replace(new RegExp(`\\b([tdcemnxw])_${ref}(?=\\b|_)`, "g"), `$1_${r}`)
      .replace(new RegExp(`"${ref}"`, "g"), `"${real}"`);
  }
  return out;
}
