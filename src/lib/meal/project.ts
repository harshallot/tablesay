// Pure projections of the meal for screens and for the turn route: the tray in lanes by audience, totals, the
// dishes each task may offer, the actions each task allows, a one-line summary for a folded turn, and the
// compact context sent to stage A. Nothing here writes.
import { DISH_BY_ID, MENU, type Dish } from "../../data/menu";
import { addPaise, lineAmount } from "./money";
import { audienceRules, eligible } from "./policy";
import type { Line, Meal, Paise, Task } from "./types";
import { avoids, type DietNext } from "./dietmix";

const live = (m: Meal) => m.lines;
const COURSE_MATCH: Record<string, (c: string) => boolean> = {
  starter: (c) => c === "starter" || c === "snack",
  main: (c) => c === "main",
  bread: (c) => c === "bread",
  dessert: (c) => c === "dessert",
  drink: (c) => c === "drink",
  side: (c) => c === "side",
};

export interface Lane { key: string; audienceIds: string[]; lines: Line[]; subtotalPaise: Paise }

/** Tray lines grouped by who they're for, in the order the groups first appear. Held lines stay visible. */
export function lanes(m: Meal): Lane[] {
  const out: Lane[] = [];
  for (const l of live(m)) {
    const key = [...l.audienceIds].sort().join("+");
    let lane = out.find((x) => x.key === key);
    if (!lane) out.push((lane = { key, audienceIds: [...l.audienceIds].sort(), lines: [], subtotalPaise: 0 }));
    lane.lines.push(l);
    if (l.status !== "held") lane.subtotalPaise += lineAmount(l.pricePaise, l.qty);
  }
  return out;
}

export interface Totals { proposedPaise: Paise; savedPaise: Paise; heldPaise: Paise; totalPaise: Paise; byRound: Record<string, Paise> }

/** Totals in paise. The total is proposed plus saved; held lines are shown but never counted. */
export function totals(m: Meal): Totals {
  const sum = (ls: Line[]) => addPaise(...ls.map((l) => lineAmount(l.pricePaise, l.qty)));
  const byRound: Record<string, Paise> = {};
  for (const l of live(m)) if (l.status !== "held") byRound[l.roundId] = (byRound[l.roundId] ?? 0) + lineAmount(l.pricePaise, l.qty);
  const proposed = sum(m.lines.filter((l) => l.status === "proposed"));
  const saved = sum(m.lines.filter((l) => l.status === "saved"));
  return { proposedPaise: proposed, savedPaise: saved, heldPaise: sum(m.lines.filter((l) => l.status === "held")), totalPaise: proposed + saved, byRound };
}

/** "3 × Chicken Lollipop" across rounds is a sum for display. The lines themselves are never merged. */
export function dishSums(m: Meal): { dishId: string; prep: "vegan" | null; qty: number; lineIds: string[] }[] {
  const out: { dishId: string; prep: "vegan" | null; qty: number; lineIds: string[] }[] = [];
  for (const l of live(m)) {
    if (l.status === "held") continue;
    const x = out.find((y) => y.dishId === l.dishId && y.prep === l.prep);
    if (x) {
      x.qty += l.qty;
      x.lineIds.push(l.lineId);
    } else out.push({ dishId: l.dishId, prep: l.prep, qty: l.qty, lineIds: [l.lineId] });
  }
  return out;
}

/**
 * Dishes a task may offer: on today's menu, no alcohol, suiting every audience of the task and every group
 * inside it, in the task's course, minus what the guests already turned down for it.
 */
export function candidates(m: Meal, taskId: string): string[] {
  const t = m.tasks.find((x) => x.id === taskId);
  if (!t) return [];
  // Check the family before removing declined dishes. Turning down a base dish
  // must not make its Jain version appear on the next page.
  const request = { ...t, rejected: [] };
  const course = MENU.filter((d) => isCandidate(m, request, d));
  const jain = audienceRules(m, t.audienceIds).has("jain");
  const bases = new Set(course.filter((d) => !d.id.startsWith("jain-")).map((d) => d.familyId));
  return course.filter((d) => !t.rejected.includes(d.id) &&
    (jain || !d.familyId || !d.id.startsWith("jain-") || !bases.has(d.familyId))).map((d) => d.id);
}

/** Also used by the turn service to match a named order without rebuilding the whole meal. */
export function isCandidate(m: Pick<Meal, "audiences" | "constraints">, t: Pick<Task, "course" | "audienceIds" | "rejected">, d: Dish): boolean {
  const course = !t.course || (COURSE_MATCH[t.course]?.(d.course) ?? d.course === t.course);
  return course && !avoids(m.constraints, d.ingredient) && !t.rejected.includes(d.id) && eligible(d, t.audienceIds, m, { purpose: "suggest" }).ok;
}

export interface LegalActions { choose: string[]; more: boolean; decline: boolean; defer: boolean; compare: boolean }

/** What a task's screen may offer right now. Choices come only from the eligible dishes already shown. */
export function legalActions(m: Meal, taskId: string): LegalActions {
  const t = m.tasks.find((x) => x.id === taskId);
  if (!t || t.status === "declined" || t.status === "fulfilled") return { choose: [], more: false, decline: false, defer: false, compare: false };
  const pool = candidates(m, taskId);
  const choose = t.shown.filter((id) => pool.includes(id));
  return { choose, more: pool.some((id) => !t.shown.includes(id)), decline: true, defer: t.status !== "deferred", compare: choose.length >= 2 };
}

const name = (id: string) => DISH_BY_ID[id]?.name ?? "a dish";

/** One line for a folded turn, read from the meal as it is now, never from what was said or written then. */
export function foldedSummary(m: Meal, turnId: string): string {
  const turn = m.turns.find((t) => t.turnId === turnId);
  if (turn?.did?.length) {
    // What the turn did when it was committed, not the lines as they are now.
    const groups = turn.did.filter((d) => d === "group").length;
    // Two browses in one turn (one per task) read as one; plates are counted as they came.
    const rest = turn.did.filter((d, i, all) => d !== "group" && (/^\d+ × /.test(d) || all.indexOf(d) === i));
    const parts = [...rest.filter((d) => d.startsWith("Table of")), ...(groups ? [groups === 1 ? "1 group noted" : `${groups} groups noted`] : []), ...rest.filter((d) => !d.startsWith("Table of"))];
    return parts.length > 4 ? `${parts.slice(0, 4).join(" · ")} and ${parts.length - 4} more` : parts.join(" · ");
  }
  const out: string[] = [];
  if (m.party.source.turnId === turnId && m.party.total) out.push(`Table of ${m.party.total}`);
  const groups = m.audiences.filter((a) => a.source.turnId === turnId && a.relation.kind !== "root");
  if (groups.length) out.push(groups.length === 1 ? "1 group noted" : `${groups.length} groups noted`);
  const mine = m.lines.filter((l) => l.source.turnId === turnId);
  if (mine.length) {
    const bits = mine.map((l) => `${l.qty} × ${name(l.dishId)}${l.status === "held" ? " (held)" : ""}`);
    out.push(bits.length > 3 ? `${bits.slice(0, 3).join(", ")} and ${bits.length - 3} more` : bits.join(", "));
  }
  if (out.length) return out.join(" · ");
  const tasks = m.tasks.filter((t) => t.id.startsWith(`${turnId}:`) || t.pendingQuestionId === turnId);
  if (tasks.some((t) => t.status === "declined")) return "Not this time";
  if (tasks.some((t) => t.status === "deferred")) return "Later";
  return "No changes";
}

/** The dishes a turn's view showed, in order, read from its bound actions. Action ids are never sent. */
function viewRefs(t: Meal["turns"][number]): string[] {
  const out: string[] = [];
  for (const a of Object.values(t.actionMap)) {
    const ids = a.kind === "op" && a.op.kind === "stage" ? a.op.lines.map((l) => l.dishId) : a.kind === "intent" && "dishIds" in a ? a.dishIds ?? [] : [];
    for (const id of ids) if (!out.includes(id)) out.push(id);
  }
  return out;
}

export interface CompactContext {
  audiences: { id: string; count: number | null; relation: Meal["audiences"][number]["relation"]; rules: string[] }[];
  restrictions: { id: string; subject: unknown; type: string; value: unknown; confirmed: boolean }[];
  budgetPaise: Paise | null;
  partyTotal: number | null;
  tasks: (Pick<Task, "id" | "audienceIds" | "purpose" | "course" | "status" | "shown" | "rejected" | "pendingQuestionId"> & {
    visible?: string[];
    prefs?: { taste?: string; ingredient?: string };
  })[];
  hasPending?: boolean;
  askingParty?: boolean;
  pendingOrders: { id: string; dishId: string }[];
  /** Dish ids on the last visible view, in order. */
  lastView: string[];
  /** The round new lines go to: the newest draft round, or null when there is none yet. */
  draftRoundId: string | null;
  pendingQuestion: { taskId: string; questionId: string } | null;
  /** The DietMix editor/summary on screen, so a spoken answer can be read against it. */
  dietMix: { id: string; confirmed: boolean; rows: ("jain" | "vegan")[]; next: DietNext } | null;
  lines: { lineId: string; dishId: string; qty: number; ver: number; audienceIds: string[]; status: Line["status"]; roundId: string }[];
  history: { turnId: string; kind: string }[];
}

/**
 * What stage A needs to understand the next words: every audience with its id and structure, every active
 * restriction and the budget, the open tasks with what was shown and turned down, the last view's refs, the
 * pending question, and line refs with versions. Only history and lines are capped. Never names, free-text
 * notes or earlier model prose.
 */
export function compactContext(m: Meal, caps: { lines?: number; history?: number } = {}): CompactContext {
  const active = m.turns.filter((t) => t.status === "active").at(-1);
  const open = m.tasks.filter((t) => t.status === "open" || t.status === "clarify" || t.status === "deferred");
  const pending = open.find((t) => t.pendingQuestionId);
  const budget = m.constraints.find((c) => c.type === "budget" && c.subject === "meal");
  return {
    audiences: m.audiences.map((a) => ({ id: a.id, count: a.count, relation: a.relation, rules: [...a.rules] })),
    restrictions: m.constraints
      .filter((c) => c.strength === "restriction" && c.type !== "budget")
      .map((c) => ({ id: c.id, subject: c.subject, type: c.type, value: c.type === "exclude" ? { dishId: (c.value as { dishId?: string }).dishId ?? null } : c.value, confirmed: c.confirmed })),
    budgetPaise: budget ? Number(budget.value) : null,
    partyTotal: m.party.total,
    tasks: open.map(({ id, audienceIds, purpose, course, status, shown, rejected, pendingQuestionId, prefs, visible, page }) => ({
      id, audienceIds, purpose, course, status, shown, rejected,
      ...(pendingQuestionId ? { pendingQuestionId } : {}),
      ...(visible ? { visible: visible.page === page ? visible.ids : [] } : {}),
      prefs: {
        ...(typeof prefs.taste === "string" ? { taste: prefs.taste } : {}),
        ...(typeof prefs.ingredient === "string" ? { ingredient: prefs.ingredient } : {}),
      },
    })),
    hasPending: m.pending.length > 0,
    askingParty: m.pending.some((q) => q.kind === "party_size"),
    pendingOrders: m.pending.flatMap(({ id, payload }) => payload.kind === "which_audience" ? [{ id, dishId: payload.dishId }] : []),
    lastView: active ? viewRefs(active) : [],
    draftRoundId: m.rounds.filter((r) => r.channel === "draft").at(-1)?.roundId ?? null,
    pendingQuestion: pending ? { taskId: pending.id, questionId: pending.pendingQuestionId! } : null,
    dietMix: (() => {
      const q = m.pending.find((x) => x.payload.kind === "diet_mix");
      return q && q.payload.kind === "diet_mix"
        ? { id: q.id, confirmed: !!q.payload.confirmed, rows: q.payload.rows, next: q.payload.next }
        : null;
    })(),
    lines: m.lines.slice(-(caps.lines ?? 40)).map((l) => ({ lineId: l.lineId, dishId: l.dishId, qty: l.qty, ver: l.ver, audienceIds: l.audienceIds, status: l.status, roundId: l.roundId })),
    history: m.turns.slice(-(caps.history ?? 6)).map((t) => ({ turnId: t.turnId, kind: t.input.kind })),
  };
}
