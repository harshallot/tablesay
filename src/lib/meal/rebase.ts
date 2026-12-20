// A late reply from the turn route is rebased, never dropped. Each proposed change names what it targets (with
// the version it was made against) and what it depends on. Against the latest meal, independent changes whose
// target still matches go through; the rest come back as conflicts for a one-tap suggestion. Nothing is lost.
import { reduce } from "./reduce";
import type { Meal, OpBody, Problem } from "./types";

export interface Change {
  /** Unique within one reply, so other changes can depend on it. */
  id: string;
  op: OpBody;
  /** Entity ids the change mentions (audiences, tasks, lines, dishes). */
  refs: string[];
  /** The entity it edits and the version it saw. Lines carry `ver`; other entities only need to exist. */
  target?: { id: string; ver?: number };
  dependsOn: string[];
  /** The guest's words this change rests on. */
  evidence: string;
}

export interface Rebased {
  apply: Change[];
  conflicts: { change: Change; problem: Problem | "target_changed" | "dependency" }[];
  /** The meal with every applied change, for a preview. The dispatcher commits the changes itself. */
  preview: Meal;
}

function targetOk(m: Meal, t: NonNullable<Change["target"]>): boolean {
  const line = m.lines.find((l) => l.lineId === t.id);
  if (line) return t.ver === undefined || line.ver === t.ver;
  return m.audiences.some((a) => a.id === t.id) || m.tasks.some((x) => x.id === t.id) || m.rounds.some((r) => r.roundId === t.id) || m.constraints.some((c) => c.id === t.id);
}

/**
 * Re-projects changes onto the latest meal, in order. A change applies when its target still matches, every
 * change it depends on applied, and the reducer accepts it there. Everything else is a conflict.
 */
export function rebase(changes: Change[], meal: Meal): Rebased {
  let m = meal;
  const applied = new Set<string>();
  const out: Rebased = { apply: [], conflicts: [], preview: meal };
  for (const c of changes) {
    if (c.dependsOn.some((d) => !applied.has(d))) {
      out.conflicts.push({ change: c, problem: "dependency" });
      continue;
    }
    if (c.target && !targetOk(m, c.target)) {
      out.conflicts.push({ change: c, problem: "target_changed" });
      continue;
    }
    const line = c.target ? m.lines.find((l) => l.lineId === c.target!.id) : undefined;
    const r = reduce(m, { ...c.op, opId: `rebase:${c.id}`, mealId: m.mealId, baseRev: m.rev, ...(line ? { expectedVer: line.ver } : {}) } as never);
    if (!r.ok) {
      out.conflicts.push({ change: c, problem: r.problem });
      continue;
    }
    m = r.next;
    applied.add(c.id);
    out.apply.push(c);
  }
  out.preview = m;
  return out;
}
