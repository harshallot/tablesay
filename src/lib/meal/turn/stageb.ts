// Stage B: Gemini composes the active turn in OpenUI Lang from the brief and the registry prompt only. Nothing it
// writes is trusted: the phone splices in the host's own sections, validates the whole program against the brief
// it holds, and shows it only if every rule passes. Otherwise the composer's program is shown. Also the prompt
// pieces of the "single" arm, which returns stage A's facts and a program from one call.
import { z } from "zod/v4";
import { tablesayServerLibrary } from "../openui/schema";
import { STAGE_A_JSON_SCHEMA } from "./schema";

/** The plan's stage B rules, word for word, appended to the generated prompt. */
export const STAGE_B_RULES = [
  "Compose the next useful step for the diner from the enabled components and the eligible ids only.",
  "Root is Turn(line, sections). line is one short friendly sentence under 140 characters with no digits, prices or health, safety or kitchen claims.",
  "Show only the focused task in full. Keep the other requests in one OpenTasks section. Use each task's own audience.",
  "The offer is ranked by ingredient and taste. Keep the strongest matches first. When the guest wants alternatives, offer them warmly.",
  "Use the full variant for one or two DishCards and compact for three.",
  "Name statements exactly as the brief says: t_<taskId> for a section, d_<taskId>_<dishId> for a card.",
  "Use only @Do with action ids from the brief. Do not write prices, quantities, totals, availability or status.",
  "Return only the OpenUI Lang program.",
];

/** How to read this app's brief. Mechanics only; the rules above stay as written. */
export const STAGE_B_FIELDS = [
  "The brief is JSON. Each task gives its section name, who it is for, what was asked, and offer: the dishes you may show, each with its card name and choose id. Show one to three of them, or a DishCompare of exactly the two in compare.",
  "A task's optionIds may use only the ids in that task's options. A DishExplainer may show only a dish in explain or in a task's offer.",
  'When openTasks is nonempty, write open_tasks = OpenTasks([{label: "<label>", actionId: @Do("<actionId>")}]) using all the supplied labels and action ids in order. Include open_tasks before the focused task.',
  "The host adds holds, notes, questions and the order tray itself. Write only the line, OpenTasks, the focused task and any requested explainers.",
  'Write every action as @Do("<id>") on its own, never inside Action([...]) or as an object.',
];

export const STAGE_B_SYSTEM = tablesayServerLibrary.prompt({ toolCalls: false, bindings: false, builtinFunctions: false, additionalRules: [...STAGE_B_RULES, ...STAGE_B_FIELDS] });

const id = z.string().min(1).max(80);
const OfferDish = z.object({
  dishId: id,
  card: id,
  choose: id,
  name: z.string().max(80),
  course: z.string().max(24),
  diet: z.array(z.enum(["veg", "nonveg", "jain", "vegan", "egg"])).max(4),
  heat: z.string().max(12),
  textures: z.array(z.string().max(20)).max(6),
  about: z.string().max(160),
});
export const ModelBrief = z.object({
  line: z.string().max(140),
  table: z.object({ people: z.number().int().min(1).max(60).nullable(), budget: z.number().int().min(0).nullable() }),
  openTasks: z.array(z.object({ label: z.string().max(200), actionId: id })),
  tasks: z
    .array(
      z.object({
        taskId: id,
        section: id,
        for: z.string().max(80),
        audience: z.array(z.object({ count: z.number().int().nullable(), rules: z.array(z.string().max(12)).max(5) })).max(6),
        purpose: z.enum(["suggest", "compare", "explain"]),
        course: z.string().max(24).nullable(),
        taste: z.string().max(40).nullable(),
        ingredient: z.string().max(40).nullable(),
        pending: z.boolean(),
        compare: z.array(id).max(2).nullable(),
        offer: z.array(OfferDish).max(24),
        options: z.array(z.object({ id, label: z.string().max(60) })).max(6),
      }),
    )
    .max(1),
  explain: z.array(id).max(4),
  previous: z.array(id).max(60),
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

export const stageBMessage = (b: ModelBrief) => `BRIEF:\n${JSON.stringify(b)}`;

/** A model's program arrives as plain text; a code fence around it is taken off, nothing else is changed. */
export function cleanProgram(raw: string): string {
  const t = raw.trim();
  const fenced = t.match(/^```[a-z-]*\n([\s\S]*?)\n?```$/i);
  return (fenced ? fenced[1] : t).trim();
}

// ---------- the single arm ----------

export const SINGLE_RULES = `After the facts, compose the screen for this turn in OpenUI Lang, in the field program.
${STAGE_B_RULES.join("\n")}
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
