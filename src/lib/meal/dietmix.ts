// DietMix elicitation, host side: who eats what, asked before group suggestions when the table's
// diet mix is unknown. Counts live in audiences (veg and non-veg partition the table; Jain and
// vegan are subsets of veg), never in a component draft. Every stepper, allergy chip, Done and
// Change is a host-issued bound action whose ops go through dispatch/reduce like any other write.
import type { Audience, Constraint, OpBody, Rule, Source } from "./types";

export type DietRowKey = "veg" | "jain" | "vegan" | "nonveg";
export type DietCounts = Record<DietRowKey, number>;

/** What to do once the mix is known: open suggestions (maybe after a spice question), or nothing. */
export interface DietNext {
  suggest: boolean;
  course: string | null;
  taste?: string;
  ingredient?: string;
  /** "ask" when spice was mentioned without a level; a level when it was specific; null otherwise. */
  spice: "ask" | "none" | "mild" | "medium" | "hot" | null;
}

export const DIET_IDS: Record<DietRowKey, string> = {
  veg: "aud_veg",
  jain: "aud_jain",
  vegan: "aud_vegan",
  nonveg: "aud_nonveg",
};

const ROW_RULES: Record<DietRowKey, Rule[]> = {
  veg: ["veg"],
  jain: ["veg", "jain"],
  vegan: ["veg", "vegan"],
  nonveg: ["nonveg_ok"],
};

/** Food preferences filter ideas only. A named order still goes through ordinary eligibility. */
export const AVOID_OPTIONS = ["mushroom", "paneer"] as const;
export function avoids(constraints: Constraint[], ingredient: string) {
  return constraints.some((c) => c.type === "exclude" && c.strength === "preference" && c.subject === "meal" &&
    c.id === `con_avoid_${ingredient}`);
}

export function avoidOp(ingredient: typeof AVOID_OPTIONS[number], constraints: Constraint[], source: Source): OpBody {
  return {
    kind: "constraint",
    constraint: {
      id: `con_avoid_${ingredient}`, subject: "meal", type: "exclude",
      value: { ingredient }, strength: "preference", confirmed: true, source,
    },
    remove: avoids(constraints, ingredient),
  };
}

/** Allergy chips: catalogue allergen values only, so a chip always blocks what it names. */
export const ALLERGY_OPTIONS: { value: string; label: string }[] = [
  { value: "peanut", label: "Peanut" },
  { value: "tree_nut", label: "Tree nuts" },
  { value: "milk", label: "Dairy" },
  { value: "wheat", label: "Gluten" },
  { value: "egg", label: "Egg" },
  { value: "crustacean", label: "Shellfish" },
];

export const allergyLabel = (value: string) =>
  ALLERGY_OPTIONS.find((o) => o.value === value)?.label ?? value.replace(/_/g, " ");

/** The canonical audience for one row, at a count. Jain/vegan sit inside veg, as the canvas draws them. */
export function dietAudience(key: DietRowKey, count: number, source: Source): Audience {
  const relation: Audience["relation"] =
    key === "jain" || key === "vegan"
      ? { kind: "subset", of: [DIET_IDS.veg] }
      : { kind: "partition", of: "aud_table" };
  return { id: DIET_IDS[key], count, relation, rules: [...ROW_RULES[key]], source };
}

export function dietCounts(audiences: Audience[]): DietCounts {
  const n = (key: DietRowKey) => audiences.find((a) => a.id === DIET_IDS[key])?.count ?? 0;
  return { veg: n("veg"), jain: n("jain"), vegan: n("vegan"), nonveg: n("nonveg") };
}

export interface DietStatus {
  sum: number;
  /** Veg + non-veg equals the table (or defines it, when the size is still unknown) and subsets fit. */
  ok: boolean;
  tooMany: boolean;
  text: string;
}

export function dietStatus(counts: DietCounts, total: number | null, note?: string): DietStatus {
  const sum = counts.veg + counts.nonveg;
  const subsetsFit = counts.jain + counts.vegan <= counts.veg;
  if (note) return { sum, ok: false, tooMany: false, text: note };
  if (!subsetsFit) return { sum, ok: false, tooMany: true, text: "Jain and vegan are part of the veg count" };
  if (total !== null && sum > total)
    return { sum, ok: false, tooMany: true, text: `${sum} set, but the table is ${total}` };
  if (total !== null && sum < total)
    return { sum, ok: false, tooMany: false, text: `${sum} of ${total} set, ${total - sum} to go` };
  if (sum === 0) return { sum, ok: false, tooMany: false, text: "How many of each?" };
  return { sum, ok: true, tooMany: false, text: "Everyone is sorted" };
}

/** "3 veg (1 Jain) · 1 non-veg", the canvas confirmed summary. */
export function dietSummary(counts: DietCounts): string {
  const inner = [
    counts.jain ? `${counts.jain} Jain` : "",
    counts.vegan ? `${counts.vegan} vegan` : "",
  ].filter(Boolean).join(", ");
  const parts = [
    counts.veg ? `${counts.veg} veg${inner ? ` (${inner})` : ""}` : "",
    counts.nonveg ? `${counts.nonveg} non-veg` : "",
  ].filter(Boolean);
  return parts.join(" · ") || "No preference";
}

export function allergyValues(constraints: Constraint[]): string[] {
  const values = constraints
    .filter((c) => c.type === "allergy" && c.strength === "restriction" && c.subject === "meal" && typeof c.value === "string")
    .map((c) => String(c.value));
  return [...new Set(values)];
}

export const allergySummary = (constraints: Constraint[]) => {
  const values = allergyValues(constraints);
  return values.length ? `Allergy: ${values.map(allergyLabel).join(", ")}` : "";
};

/** A stepper tap: the new count for one row, shrinking subsets with veg so none outgrows it. */
export function stepperOps(counts: DietCounts, key: DietRowKey, delta: number, source: Source): OpBody[] {
  const next = { ...counts, [key]: Math.max(0, counts[key] + delta) };
  if (key === "jain" || key === "vegan") {
    // A subset never passes the veg count it sits inside.
    const other = key === "jain" ? counts.vegan : counts.jain;
    next[key] = Math.min(next[key], Math.max(0, counts.veg - other));
  }
  if (key === "veg") {
    let over = next.jain + next.vegan - next.veg;
    for (const sub of ["vegan", "jain"] as const) {
      const cut = Math.min(Math.max(0, over), next[sub]);
      next[sub] -= cut;
      over -= cut;
    }
  }
  return (Object.keys(next) as DietRowKey[])
    .filter((k) => next[k] !== counts[k])
    .map((k) => ({ kind: "audience", audience: dietAudience(k, next[k], source) }) as OpBody);
}

const allergyConstraint = (id: string, value: string, source: Source): Constraint => ({
  id, subject: "meal", type: "allergy", value, strength: "restriction", confirmed: true, source,
});

/**
 * One chip tap. Selecting adds the meal allergy declaration; deselecting removes every meal allergy
 * constraint for that allergen, including one a spoken answer created under a different id, so a
 * voice-declared allergy can be corrected with the chip. No hold is raised here: holds materialise
 * in the reducer only when a line in scope exists (and, in the editor, only from Done).
 */
export function allergyToggleOps(value: string, constraints: Constraint[], source: Source): OpBody[] {
  const existing = constraints.filter(
    (c) => c.type === "allergy" && c.strength === "restriction" && c.subject === "meal" && c.value === value,
  );
  if (!existing.length)
    return [{ kind: "constraint", constraint: allergyConstraint(`con_allergy_${value}`, value, source) }];
  return existing.map((c) => ({
    kind: "constraint" as const,
    constraint: allergyConstraint(c.id, value, source),
    remove: true,
  }));
}

export function heatOp(level: Exclude<DietNext["spice"], "ask" | null>, source: Source, audienceId?: string): OpBody {
  return {
    kind: "constraint",
    constraint: {
      id: audienceId ? `con_heat_${audienceId}` : "con_heat_dietmix",
      subject: audienceId ? { audienceId } : "meal",
      type: "heat",
      value: level,
      strength: "restriction",
      confirmed: true,
      source,
    },
  };
}

export function suggestionFor(next: DietNext, id: string, audienceId: string): Extract<OpBody, { kind: "openTask" }> {
  const prefs = {
    ...(next.taste ? { taste: next.taste } : {}),
    ...(next.ingredient ? { ingredient: next.ingredient } : {}),
  };
  return {
    kind: "openTask",
    task: {
      id, audienceIds: [audienceId], purpose: "suggest", course: next.course, prefs,
      status: "open", shown: [], rejected: [], page: 0,
    },
  };
}

/** One suggestion task per side of the table that has people on it. */
export function dietTaskOps(counts: DietCounts, next: DietNext, idPrefix: string): ReturnType<typeof suggestionFor>[] {
  return (["veg", "nonveg"] as const)
    .filter((key) => counts[key])
    .map((key) => suggestionFor(next, `${idPrefix}_${key}`, DIET_IDS[key]));
}
