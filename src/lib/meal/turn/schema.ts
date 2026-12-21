// Stage A's reply: what one diner turn says, as facts. The provider sees a flat JSON Schema with nullable fields
// (Gemini's structured output takes it); Zod checks the reply afterwards, including the rules for each op that a
// flat schema can't express. Nothing here writes the meal: serve.ts turns checked facts into proposed changes.
import { z } from "zod/v4";

export const STAGE_A_OPS = [
  "order", // a named dish to add
  "set_qty", // an absolute count for an existing line ("make it three")
  "step", // a change by some amount ("one more naan", "one less")
  "remove",
  "replace", // swap an existing line for another dish
  "restrict", // a new or tighter diet, allergy, heat, budget or exclusion
  "relax", // remove or loosen one; the host always asks the diner to confirm
  "suggest", // a request for ideas, for a group, maybe a course or taste
  "decline", // "no thanks" to an open question
  "defer", // "later"
  "more", // "something different": keep what's chosen, show others
  "neither", // "neither of those": turn down what was shown, show others
] as const;
export type StageAOp = (typeof STAGE_A_OPS)[number];

export const RULES = ["veg", "jain", "vegan", "nonveg_ok", "kids"] as const;
export const RELATIONS = ["root", "partition", "subset", "intersection"] as const;
export const CONSTRAINT_TYPES = ["diet", "allergy", "heat", "budget", "exclude"] as const;
export const INTENTS = ["compare", "explain", "answer", "clarify", "review", "help"] as const;

const text = (max: number) => z.string().max(max);
const ref = z.string().min(1).max(64);

export const StageAAudience = z.object({
  ref,
  count: z.number().int().min(0).max(60).nullable(),
  rules: z.array(z.enum(RULES)).max(5),
  relation: z.enum(RELATIONS),
  of: z.array(ref).max(4),
  evidence: text(200),
});

const BaseChange = z.object({
  ref,
  op: z.enum(STAGE_A_OPS),
  for: z.array(ref).max(6),
  phrase: text(80).nullable(),
  qty: z.number().int().min(-40).max(200).nullable(),
  unit: text(24).nullable(),
  course: text(24).nullable(),
  taste: text(40).nullable(),
  ingredient: text(40).nullable(),
  targetRef: ref.nullable(),
  constraintType: z.enum(CONSTRAINT_TYPES).nullable(),
  value: text(60).nullable(),
  strength: z.enum(["restriction", "preference"]).nullable(),
  dependsOn: z.array(ref).max(6),
  evidence: text(200),
});
export type StageAChange = z.infer<typeof BaseChange>;

/** The rules for each op. A change that breaks them is dropped (and the turn asks), never repaired. */
export function changeProblem(c: StageAChange): string | null {
  const has = (s: string | null) => !!s && s.trim().length > 0;
  switch (c.op) {
    case "order":
      if (!has(c.phrase)) return "order needs a phrase";
      if (c.qty !== null && c.qty < 1) return "order qty must be positive";
      return null;
    case "set_qty":
      return c.qty === null || c.qty < 1 ? "set_qty needs a count of at least 1" : null;
    case "step":
      if (c.qty === null || c.qty === 0) return "step needs a non-zero amount";
      return null;
    case "remove":
      return c.targetRef || has(c.phrase) ? null : "remove needs a target";
    case "replace":
      if (!has(c.phrase)) return "replace needs the new dish";
      return c.targetRef ? null : "replace needs the line it swaps";
    case "restrict":
    case "relax":
      if (!c.constraintType) return `${c.op} needs a constraint type`;
      if (!has(c.value)) return `${c.op} needs a value`;
      if (c.constraintType === "budget" && !/^\d{1,6}$/.test((c.value ?? "").replace(/[,\s]/g, ""))) return "budget must be whole rupees";
      return null;
    default:
      return null;
  }
}

const PICKERS = ["party_size", "spice_level", "budget_picker"] as const;

export const StageAReply = z.object({
  status: z.enum(["ok", "no_speech", "unclear"]),
  transcript: text(600),
  unclear: z.boolean().optional(), // Older recorded turns predate this flag.
  ack: text(120).nullable(),
  partyTotal: z.number().int().min(1).max(60).nullable(),
  audiences: z.array(StageAAudience).max(8),
  changes: z.array(BaseChange).max(12),
  intents: z.array(z.enum(INTENTS)).max(4),
  unresolved: z.array(text(80)).max(6),
  // The provider always sends this object; "no conflict" is a null topic or fewer than two claims.
  conflict: z
    .object({ about: text(80).nullable(), claims: z.array(text(120)).max(4) })
    .nullable()
    .transform((c) => (c && c.about && c.claims.length >= 2 ? { about: c.about, claims: c.claims } : null)),
  next: z.object({ focus: text(60).nullable(), decision: text(80).nullable(), ask: z.enum(PICKERS).nullable().optional() }),
});
export type StageAReply = z.infer<typeof StageAReply>;

/** Reads the provider's text. Returns null for anything that isn't a whole, valid reply. */
export function readStageA(raw: string): StageAReply | null {
  let json: unknown;
  try {
    const t = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    json = JSON.parse(t);
  } catch {
    return null;
  }
  const r = StageAReply.safeParse(json);
  return r.success ? r.data : null;
}

const nul = (type: string | string[], extra: Record<string, unknown> = {}) => ({ type: [...(Array.isArray(type) ? type : [type]), "null"], ...extra });
const strEnum = (values: readonly string[], nullable = false) => (nullable ? { type: ["string", "null"], enum: [...values, null] } : { type: "string", enum: [...values] });
const arr = <T,>(items: T, maxItems: number) => ({ type: "array", items, maxItems });

/** Written by hand: flat, every field required, nulls in place of unions, so the provider accepts it in strict mode. */
export const STAGE_A_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "transcript", "unclear", "ack", "partyTotal", "audiences", "changes", "intents", "unresolved", "conflict", "next"],
  properties: {
    status: strEnum(["ok", "no_speech", "unclear"]),
    transcript: { type: "string", description: "What the diner said, faithfully, in English. For typed input, repeat it." },
    unclear: { type: "boolean", description: "True only for audio with uncertain words in an otherwise usable transcript." },
    ack: nul("string", { description: "One short friendly line under 80 characters saying what you understood. No numbers or prices." }),
    partyTotal: nul("integer", { minimum: 1, maximum: 60, description: "Everyone at the table, only if said in this turn." }),
    audiences: arr(
      {
        type: "object",
        additionalProperties: false,
        required: ["ref", "count", "rules", "relation", "of", "evidence"],
        properties: {
          ref: { type: "string", description: "An existing audience id from CONTEXT, or a new short ref such as new_jain." },
          count: nul("integer", { minimum: 0, maximum: 60 }),
          rules: arr(strEnum(RULES), 5),
          relation: strEnum(RELATIONS),
          of: arr({ type: "string" }, 4),
          evidence: { type: "string", description: "The diner's exact words this rests on." },
        },
      },
      8,
    ),
    changes: arr(
      {
        type: "object",
        additionalProperties: false,
        required: ["ref", "op", "for", "phrase", "qty", "unit", "course", "taste", "ingredient", "targetRef", "constraintType", "value", "strength", "dependsOn", "evidence"],
        properties: {
          ref: { type: "string", description: "Short unique ref for this change, e.g. c1." },
          op: strEnum(STAGE_A_OPS),
          for: arr({ type: "string" }, 6),
          phrase: nul("string", { description: "Dish words exactly as said, without the count." }),
          qty: nul("integer", { description: "The number as said. For step, the signed change." }),
          unit: nul("string", { description: "plates, pieces, glasses, bowls, people... as said." }),
          course: nul("string"),
          taste: nul("string", { description: "spicy, smoky, crispy, light... as said." }),
          ingredient: nul("string", { description: "A main ingredient asked for, as said: paneer, chicken, mushroom, corn..." }),
          targetRef: nul("string", { description: "A line, task or audience id from CONTEXT that this change edits." }),
          constraintType: strEnum(CONSTRAINT_TYPES, true),
          value: nul("string", { description: "diet: veg/jain/vegan. allergy: the allergen. heat: none/mild/medium/hot. budget: whole rupees. exclude: the food." }),
          strength: strEnum(["restriction", "preference"], true),
          dependsOn: arr({ type: "string" }, 6),
          evidence: { type: "string", description: "The diner's exact words this rests on." },
        },
      },
      12,
    ),
    intents: arr(strEnum(INTENTS), 4),
    unresolved: arr({ type: "string" }, 6),
    conflict: {
      type: "object",
      additionalProperties: false,
      required: ["about", "claims"],
      description: "When speakers disagree: what about, and each claim. Otherwise about is null and claims is empty.",
      properties: { about: nul("string"), claims: arr({ type: "string" }, 4) },
    },
    next: {
      type: "object",
      additionalProperties: false,
      required: ["focus", "decision", "ask"],
      properties: { focus: nul("string"), decision: nul("string"), ask: strEnum(PICKERS, true) },
    },
  },
} as const;

/**
 * The same schema in the form Gemini's structured output accepts: one type per field with `nullable: true`, no
 * null inside enums, no additionalProperties, and no sizes or bounds, which Gemini refuses here (Zod still checks
 * them). `bare` also drops the descriptions.
 */
export function providerSchema(s: unknown = STAGE_A_JSON_SCHEMA, bare: boolean | "sizes" = "sizes"): unknown {
  if (Array.isArray(s)) return s.map((x) => providerSchema(x, bare));
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === "additionalProperties") continue;
    if (bare === true && ["maxItems", "minItems", "minimum", "maximum", "description"].includes(k)) continue;
    if (bare === "sizes" && ["maxItems", "minItems", "minimum", "maximum"].includes(k)) continue;
    if (k === "type" && Array.isArray(v)) {
      const types = v.filter((t) => t !== "null");
      out.type = types[0];
      if (types.length < v.length) out.nullable = true;
    } else if (k === "enum" && Array.isArray(v)) out.enum = v.filter((x) => x !== null);
    else out[k] = providerSchema(v, bare);
  }
  return out;
}
