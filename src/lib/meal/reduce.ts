// The one reducer. reduce(meal, op) is pure: it returns the next meal, an inverse that undoes exactly this op,
// and a label, or a problem and no change at all. Policy runs inside it, so no caller can stage a dish that
// breaks a diet, an allergy, a price or a sensible count. Lines are never merged.
import { DISH_BY_ID } from "../../data/menu";
import { addPaise, lineAmount } from "./money";
import { allergyCoversLine, allergyHoldFor, cataloguePaise, checkPrice, checkQty, eligible, holdCovers, rulesFor } from "./policy";
import { STAFF_APPROVED } from "./types";
import type { Audience, Constraint, Hold, Line, Meal, Op, OpBody, Problem, RestoreEntry, Round, Task } from "./types";

export type Reduced =
  | { ok: true; next: Meal; inverse: Op; label: string; duplicate?: boolean }
  | { ok: false; problem: Problem; detail?: string };

const OPS_KEPT = 300;
const UNDO_KEPT = 30;

// ---------- helpers ----------

/** A stable hash of an op's payload, so a replayed id can be told from a reused one. */
export function opHash(op: Op): string {
  const norm = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])])) : v;
  const s = JSON.stringify(norm({ ...op, baseRev: undefined, at: undefined }));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + s.length.toString(36);
}

const fail = (problem: Problem, detail?: string): Reduced => ({ ok: false, problem, detail });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rootId = (m: Meal) => m.audiences.find((a) => a.relation.kind === "root")?.id ?? null;
const dishName = (id: string) => DISH_BY_ID[id]?.name ?? id;

/** The amount of every line that counts towards the meal: proposed and saved, not held. */
export const mealPaise = (m: Meal) => addPaise(...m.lines.filter((l) => l.status !== "held").map((l) => lineAmount(l.pricePaise, l.qty)));

function peopleFor(m: Meal, audienceIds: string[]): number | null {
  const counts = audienceIds.map((id) => m.audiences.find((a) => a.id === id)?.count ?? null);
  if (counts.length && counts.every((c) => c !== null)) return counts.reduce((t, c) => t! + c!, 0);
  return m.party.total;
}

/** Each entity that differs between two meals, as a restore entry that puts `before` back. */
function diff(before: Meal, after: Meal): RestoreEntry[] {
  const out: RestoreEntry[] = [];
  const by = <T>(kind: RestoreEntry["kind"], a: T[], b: T[], id: (x: T) => string) => {
    const ids = new Set([...a.map(id), ...b.map(id)]);
    for (const k of ids) {
      const x = a.find((y) => id(y) === k) ?? null;
      const y = b.find((z) => id(z) === k) ?? null;
      if (!same(x, y)) out.push({ kind, id: k, before: x, after: y } as RestoreEntry);
    }
  };
  by("line", before.lines, after.lines, (l: Line) => l.lineId);
  by("round", before.rounds, after.rounds, (r: Round) => r.roundId);
  by("pending", before.pending, after.pending, (q) => q.id);
  by("task", before.tasks, after.tasks, (t: Task) => t.id);
  by("audience", before.audiences, after.audiences, (a: Audience) => a.id);
  by("constraint", before.constraints, after.constraints, (c: Constraint) => c.id);
  by("hold", before.holds, after.holds, (h: Hold) => h.id);
  if (!same(before.party, after.party)) out.push({ kind: "party", id: "party", before: before.party, after: after.party });
  return out;
}

const LIST = { pending: "pending", line: "lines", round: "rounds", task: "tasks", audience: "audiences", constraint: "constraints", hold: "holds" } as const;
const KEY = { pending: "id", line: "lineId", round: "roundId", task: "id", audience: "id", constraint: "id", hold: "id" } as const;

/** Puts entities back as they were, but only where nothing has changed them since. */
function restore(m: Meal, entries: RestoreEntry[]): Reduced {
  let next: Meal = { ...m };
  for (const e of entries) {
    // Undo (including an old saved inverse) must never loosen an allergy that really holds a line.
    // A hold with no line in scope holds nothing, so undoing its declaration is free.
    if (e.kind === "constraint" && loosens(e.after ?? undefined, e.before) && realHold(m, e.id)) return fail("held");
    if (e.kind === "round" && e.before?.channel === "confirmed" && e.after?.channel !== "confirmed") return fail("not_server_view");
    if (e.kind === "party") {
      if (!same(next.party, e.after)) return fail("conflict", "party changed since");
      next = { ...next, party: e.before };
      continue;
    }
    const list = (next[LIST[e.kind]] as unknown as Record<string, unknown>[]).slice();
    const key = KEY[e.kind];
    const at = list.findIndex((x) => x[key] === e.id);
    const cur = at >= 0 ? list[at] : null;
    // Lines compare without their version: an undone-then-redone line looks the same even with a newer ver.
    const look = (x: unknown) => {
      if (x && e.kind === "line") return { ...(x as Line), ver: 0 };
      // Showing a page is not a change to the request. Actual edits still conflict.
      if (x && e.kind === "task") return { ...(x as Task), visible: undefined, shown: undefined };
      return x;
    };
    if (!same(look(cur), look(e.after))) return fail("conflict", `${e.kind} ${e.id} changed since`);
    let put = e.before as Record<string, unknown> | null;
    // A restored line gets a newer version, so an edit made against the undone state is refused.
    if (put && e.kind === "line") put = { ...put, ver: Math.max(Number(put.ver), Number((cur as Line | null)?.ver ?? 0)) + 1 };
    if (at >= 0 && put) list[at] = put;
    else if (at >= 0) list.splice(at, 1);
    else if (put) list.push(put);
    next = { ...next, [LIST[e.kind]]: list };
  }
  // Undo may take a hold off only when it also takes away every line the hold covered (undoing the
  // staging that raised it). Undoing Done, or the declaration, while a covered line stays is refused.
  for (const e of entries) {
    if (e.kind !== "hold" || !e.after || e.after.reason !== "allergy" || e.after.releasedAt) continue;
    const still = next.holds.find((h) => h.id === e.id);
    if (still && !still.releasedAt) continue;
    const constraint = next.constraints.find((c) => c.id === e.after!.constraintId);
    if (constraint && next.lines.some((l) => allergyCoversLine(constraint, next.audiences, l))) return fail("held");
  }
  return { ok: true, next, inverse: undefined as never, label: "Undone" };
}

/**
 * Lines that no longer suit who they're for, after a group or a restriction changed, are held: kept on screen
 * and never swapped quietly. Lines in a round the server has confirmed are left as they are.
 */
function recheck(m: Meal): Meal {
  const confirmed = new Set(m.rounds.filter((r) => r.channel === "confirmed").map((r) => r.roundId));
  let changed = false;
  const lines = m.lines.map((l) => {
    if (l.status === "held" || confirmed.has(l.roundId)) return l;
    const v = eligible(DISH_BY_ID[l.dishId], l.audienceIds, m, { prep: l.prep, purpose: "stage" });
    if (v.ok) return l;
    changed = true;
    return { ...l, status: "held" as const, heldReason: "conflict" as const, ver: l.ver + 1 };
  });
  return changed ? { ...m, lines } : m;
}

/** The DietMix editor is open and unconfirmed: allergy chips there are a declaration in progress. */
const dietEditorOpen = (m: Meal) =>
  m.pending.some((q) => q.payload.kind === "diet_mix" && !q.payload.confirmed);

/** An active allergy hold that actually holds something: a line in its scope exists. */
function realHold(m: Meal, constraintId: string): boolean {
  const hold = m.holds.find((h) => h.constraintId === constraintId && h.reason === "allergy" && !h.releasedAt);
  return !!hold && m.lines.some((l) => holdCovers(hold, m.audiences, l));
}

/**
 * Materialise allergy holds. A declaration alone (a DietMix chip tap, a spoken allergy) creates the
 * constraint that filters suggestions, but no hold and no StatusNotice: a hold exists only when a line
 * in scope exists to hold, and while the DietMix editor is unconfirmed even that waits for Done (or a
 * staging, which forces it). Active holds with nothing left in scope are pruned, which also heals meals
 * saved before this rule, where every chip tap raised a notice and locked the chip.
 */
function syncHolds(m: Meal, force = false): Meal {
  const editorOpen = dietEditorOpen(m);
  const want = new Map<string, Hold>();
  for (const c of m.constraints) {
    if (c.type !== "allergy" || c.strength !== "restriction") continue;
    if (!m.lines.some((l) => allergyCoversLine(c, m.audiences, l))) continue;
    const hold = allergyHoldFor(c);
    // In the editor, keep a hold that already exists (Done raised it, Change reopened) but raise none.
    if (editorOpen && !force && !m.holds.some((h) => h.id === hold.id && !h.releasedAt)) continue;
    want.set(hold.id, hold);
  }
  const holds = m.holds.filter((h) => h.releasedAt || h.reason !== "allergy" || want.has(h.id));
  for (const h of want.values()) if (!holds.some((x) => x.id === h.id)) holds.push(h);
  return holds.length === m.holds.length && holds.every((h, i) => h === m.holds[i]) ? m : { ...m, holds };
}

/** Saving/showing is blocked while an allergy covering the line has no server-released hold. */
const allergyBlocks = (m: Meal, l: Line) =>
  m.constraints.some((c) => allergyCoversLine(c, m.audiences, l)
    && !m.holds.some((h) => h.constraintId === c.id && h.releasedAt));

const HEAT = ["none", "mild", "medium", "hot"];
/** True when a constraint change lets more dishes through than before: removing it, weakening it or widening its value. */
function loosens(before: Constraint | undefined, after: Constraint | null): boolean {
  if (!before || before.strength !== "restriction") return false;
  if (!after) return true;
  if (after.strength !== "restriction") return true;
  if (!same(after.subject, before.subject)) return true;
  if (before.type === "diet") {
    // Only veg → jain or veg → vegan is stricter. Any other change drops a rule someone relied on.
    if (after.value === before.value) return false;
    return !(before.value === "veg" && (after.value === "jain" || after.value === "vegan"));
  }
  if (before.type === "heat") return HEAT.indexOf(String(after.value)) > HEAT.indexOf(String(before.value));
  if (before.type === "budget") return Number(after.value) > Number(before.value);
  return !same(after.value, before.value);
}

const TURNS_KEPT = 20;

function stageLines(m: Meal, op: Extract<OpBody, { kind: "stage" }>, replacing?: Line): Reduced {
  let rounds = m.rounds;
  let round = rounds.find((r) => r.roundId === op.roundId);
  if (!round) {
    round = { roundId: op.roundId, title: op.roundTitle ?? `Round ${rounds.length + 1}`, channel: "draft", history: [] };
    rounds = [...rounds, round];
  } else if (round.channel !== "draft") return fail("conflict", "round already shown to the server");
  const root = rootId(m);
  let running = mealPaise(m);
  const added: Line[] = [];
  for (const s of op.lines) {
    if (!s.lineId || m.lines.some((l) => l.lineId === s.lineId) || added.some((l) => l.lineId === s.lineId)) return fail("invalid", "line id taken");
    const d = DISH_BY_ID[s.dishId];
    if (!d) return fail("unknown_dish", s.dishId);
    const audienceIds = s.audienceIds.length ? s.audienceIds : root ? [root] : [];
    if (audienceIds.some((id) => !m.audiences.some((a) => a.id === id))) return fail("missing", "audience");
    const v = eligible(d, audienceIds, m, { prep: s.prep ?? null, purpose: "stage" });
    if (!v.ok) return fail(v.problem, d.id);
    const q = checkQty(d, s.qty, peopleFor(m, audienceIds));
    if (!q.ok && (q.problem === "qty" || !op.confirmedQty)) return fail(q.problem, q.problem === "confirm_qty" ? q.ask : undefined);
    const price = cataloguePaise(d.id)!;
    const amount = lineAmount(price, s.qty);
    const pc = checkPrice({ dishId: d.id, pricePaise: price }, { constraints: m.constraints, currentPaise: running }, amount);
    if (!pc.ok) return fail(pc.problem, d.id);
    running += amount;
    added.push({
      lineId: s.lineId, roundId: op.roundId, audienceIds, dishId: d.id, prep: s.prep ?? null, qty: s.qty, pricePaise: price,
      note: s.note ?? null, status: "proposed", ver: 1, source: op.source, ...(replacing ? { replaces: replacing.lineId } : {}),
    });
  }
  if (!added.length) return fail("invalid", "nothing to stage");
  const label = replacing
    ? `Swapped ${dishName(replacing.dishId)} for ${dishName(added[0].dishId)}`
    : `Added ${added.map((l) => `${l.qty} × ${dishName(l.dishId)}`).join(", ")}`;
  // A dish chosen from a suggestion fulfils that suggestion in the same write, so Undo takes both back.
  let tasks = m.tasks;
  if (op.fulfils) {
    const t = m.tasks.find((x) => x.id === op.fulfils);
    if (!t) return fail("missing", "task");
    tasks = m.tasks.map((x) => (x.id === t.id ? { ...x, status: "fulfilled" as const, pendingQuestionId: undefined } : x));
  }
  return { ok: true, next: { ...m, rounds, lines: [...m.lines, ...added], tasks }, inverse: undefined as never, label };
}

function lineFor(m: Meal, op: Op & { lineId: string }): Line | Reduced {
  const l = m.lines.find((x) => x.lineId === op.lineId);
  if (!l) return fail("missing", "line");
  if (op.expectedVer !== undefined && op.expectedVer !== l.ver) return fail("stale", "line changed since");
  const r = m.rounds.find((x) => x.roundId === l.roundId);
  if (r && r.channel !== "draft") return fail("conflict", "round already shown to the server");
  return l;
}

function setLine(m: Meal, l: Line, qty: number, confirmedQty: boolean | undefined): Reduced {
  if (qty === l.qty) return fail("invalid", "unchanged");
  if (qty <= 0) return { ok: true, next: { ...m, lines: m.lines.filter((x) => x.lineId !== l.lineId) }, inverse: undefined as never, label: `Removed ${dishName(l.dishId)}` };
  const d = DISH_BY_ID[l.dishId];
  if (qty > l.qty) {
    if (l.status === "held") return fail("held");
    const v = eligible(d, l.audienceIds, m, { prep: l.prep, purpose: "stage" });
    if (!v.ok) return fail(v.problem, l.dishId);
    const q = checkQty(d, qty, peopleFor(m, l.audienceIds));
    if (!q.ok && (q.problem === "qty" || !confirmedQty)) return fail(q.problem, q.problem === "confirm_qty" ? q.ask : undefined);
    const pc = checkPrice(l, { constraints: m.constraints, currentPaise: mealPaise(m) }, lineAmount(l.pricePaise, qty - l.qty));
    if (!pc.ok) return fail(pc.problem, l.dishId);
  } else if (!Number.isSafeInteger(qty)) return fail("qty");
  const next = { ...l, qty, ver: l.ver + 1 };
  return { ok: true, next: { ...m, lines: m.lines.map((x) => (x.lineId === l.lineId ? next : x)) }, inverse: undefined as never, label: `${dishName(l.dishId)}: ${qty}` };
}

const touchedRound = (m: Meal, op: Op): string | undefined => {
  if ("roundId" in op && typeof op.roundId === "string") return op.roundId;
  if ("lineId" in op && typeof op.lineId === "string") return m.lines.find((l) => l.lineId === op.lineId)?.roundId;
  return undefined;
};

// ---------- the reducer ----------

function apply(m: Meal, op: Op): Reduced {
  switch (op.kind) {
    case "party": {
      if (op.total !== null && (!Number.isSafeInteger(op.total) || op.total < 1 || op.total > 60)) return fail("invalid", "party size");
      const root = rootId(m);
      const audiences = m.audiences.map((a) => a.id === root ? { ...a, count: op.total } : a);
      if (op.kids !== undefined) {
        if (!root || !op.total || !Number.isInteger(op.kids) || op.kids < 0 || op.kids > op.total) return fail("invalid", "kids");
        const kids = audiences.find((a) => a.id === "aud_kids");
        if (kids) audiences[audiences.indexOf(kids)] = { ...kids, count: op.kids, source: op.source };
        else if (op.kids) audiences.push({ id: "aud_kids", count: op.kids, rules: ["kids"], relation: { kind: "subset", of: [root] }, source: op.source });
      }
      return { ok: true, next: { ...m, party: { total: op.total, source: op.source }, audiences }, inverse: undefined as never, label: op.total ? `Table of ${op.total}` : "Table size cleared" };
    }
    case "audience": {
      const a = op.audience;
      const refs = a.relation.kind === "root" ? [] : a.relation.kind === "partition" ? [a.relation.of] : a.relation.of;
      if (refs.some((r) => r === a.id || !m.audiences.some((x) => x.id === r))) return fail("missing", "related audience");
      if (a.count !== null && (!Number.isSafeInteger(a.count) || a.count < 0 || a.count > 60)) return fail("invalid", "count");
      if (a.relation.kind === "root" && m.audiences.some((x) => x.relation.kind === "root" && x.id !== a.id)) return fail("invalid", "second root");
      const before = m.audiences.find((x) => x.id === a.id);
      const dropped = before ? before.rules.filter((r) => !a.rules.includes(r) && r !== "nonveg_ok") : [];
      // Taking a diet rule off a group lets more dishes through: only the guest's own tap does that.
      if (dropped.length && a.source.kind !== "guest") return fail("needs_confirmation", "rule removed");
      const audiences = before ? m.audiences.map((x) => (x.id === a.id ? a : x)) : [...m.audiences, a];
      const next = syncHolds(recheck({ ...m, audiences }));
      return { ok: true, next, inverse: undefined as never, label: before ? "Group updated" : "Group added" };
    }
    case "constraint": {
      const c = op.constraint;
      const before = m.constraints.find((x) => x.id === c.id);
      const after = op.remove ? null : c;
      if (op.remove && !before) return fail("missing", "constraint");
      if (loosens(before, after) && !(c.confirmed && c.source.kind === "guest")) return fail("needs_confirmation", "loosening a restriction");
      if (before?.type === "allergy" && loosens(before, after) && realHold(m, before.id))
        return fail("held", "release the allergy hold from the server view first");
      const constraints = after ? (before ? m.constraints.map((x) => (x.id === c.id ? c : x)) : [...m.constraints, c]) : m.constraints.filter((x) => x.id !== c.id);
      const next = recheck(syncHolds({ ...m, constraints }));
      return { ok: true, next, inverse: undefined as never, label: after ? (before ? "Changed what you asked for" : "Noted") : "Removed" };
    }
    case "stage": {
      const r = stageLines(m, op);
      return r.ok ? { ...r, next: syncHolds(r.next, true) } : r;
    }
    case "setQty": {
      const l = lineFor(m, op);
      if ("ok" in l) return l;
      if (op.expectedVer === undefined) return fail("invalid", "an absolute count needs the line version");
      const r = setLine(m, l, op.qty, op.confirmedQty);
      return r.ok ? { ...r, next: syncHolds(r.next) } : r;
    }
    case "step": {
      const l = lineFor(m, op);
      if ("ok" in l) return l;
      if (!Number.isSafeInteger(op.delta) || op.delta === 0) return fail("invalid", "step");
      const r = setLine(m, l, l.qty + op.delta, false);
      return r.ok ? { ...r, next: syncHolds(r.next) } : r;
    }
    case "remove": {
      const l = lineFor(m, op);
      if ("ok" in l) return l;
      const lines = m.lines.filter((x) => x.lineId !== l.lineId && x.replaces !== l.lineId);
      return { ok: true, next: syncHolds({ ...m, lines }), inverse: undefined as never, label: `Removed ${dishName(l.dishId)}` };
    }
    case "replace": {
      const l = lineFor(m, op);
      if ("ok" in l) return l;
      if (m.lines.some((x) => x.replaces === l.lineId)) return fail("conflict", "already being swapped");
      const w = { ...op.with, audienceIds: op.with.audienceIds.length ? op.with.audienceIds : l.audienceIds };
      const r = stageLines(m, { kind: "stage", roundId: l.roundId, lines: [w], source: op.source }, l);
      return r.ok ? { ...r, next: syncHolds(r.next, true) } : r;
    }
    case "editQuestion": {
      const q = op.question;
      if (!m.pending.some((p) => p.id === q.id && p.kind === q.kind)) return fail("stale", "question");
      const pending = m.pending.map((p) => p.id === q.id ? { ...p, payload: q } : p);
      return { ok: true, next: { ...m, pending }, inverse: undefined as never, label: "Selection updated" };
    }
    case "askPending": {
      const q = op.question;
      if (q.kind === "party_size" && (m.party.total || m.pending.some((p) => p.kind === "diet_mix"))) return fail("stale");
      if ((q.kind === "party_size" || q.kind === "budget_picker") && m.pending.some((p) => p.kind === q.kind)) return fail("stale");
      const heat = q.payload;
      if (heat.kind === "spice_level" && m.pending.some((p) => p.payload.kind === "spice_level" && p.payload.audienceId === heat.audienceId)) return fail("stale");
      if (q.kind === "diet_mix") m = { ...m, pending: m.pending.filter((p) => p.kind !== "party_size") };
      if (m.pending.some((p) => p.id === q.id)) return fail("invalid", "already pending");
      return { ok: true, next: syncHolds({ ...m, pending: [...m.pending, q] }), inverse: undefined as never, label: "Question asked" };
    }
    case "resolvePending": {
      const pending = m.pending.filter((q) => q.id !== op.id);
      if (pending.length === m.pending.length) return fail("missing", "question");
      // Skip also closes the editor. Apply declared allergies to any existing
      // lines as soon as the editor closes, just as Done does.
      const next = { ...m, pending };
      return { ok: true, next: dietEditorOpen(m) ? syncHolds(next) : next, inverse: undefined as never, label: "Question answered" };
    }
    case "updatePrefs": {
      const t = m.tasks.find((x) => x.id === op.taskId);
      if (!t) return fail("missing", "task");
      const tasks = m.tasks.map((x) => x === t ? { ...t, prefs: { ...t.prefs, ...op.prefs } } : x);
      return { ok: true, next: { ...m, tasks }, inverse: undefined as never, label: "Preferences updated" };
    }
    case "showTask": {
      const task = m.tasks.find((t) => t.id === op.taskId);
      if (!task || task.page !== op.page) return fail("stale", "task page");
      const shown = [...new Set([...task.shown, ...op.ids])];
      const visible = { page: op.page, ids: op.ids };
      const tasks = m.tasks.map((t) => t === task ? { ...t, shown, visible } : t);
      return { ok: true, next: { ...m, tasks }, inverse: undefined as never, label: "" };
    }
    case "openTask": {
      const t = op.task;
      if (t.audienceIds.some((id) => !m.audiences.some((a) => a.id === id))) return fail("missing", "audience");
      const before = m.tasks.some((x) => x.id === t.id);
      const tasks = before ? m.tasks.map((x) => (x.id === t.id ? t : x)) : [...m.tasks, t];
      return { ok: true, next: { ...m, tasks }, inverse: undefined as never, label: before ? "Updated the question" : "New question" };
    }
    case "decline":
    case "defer": {
      const t = m.tasks.find((x) => x.id === op.taskId);
      if (!t) return fail("missing", "task");
      const status = op.kind === "decline" ? "declined" : "deferred";
      if (t.status === status) return fail("invalid", "unchanged");
      const kindKey = `${t.purpose}:${t.course ?? "any"}`;
      const declined = op.kind === "decline" && !m.declined.includes(kindKey) ? [...m.declined, kindKey] : m.declined;
      return { ok: true, next: { ...m, tasks: m.tasks.map((x) => (x.id === t.id ? { ...x, status } : x)), declined }, inverse: undefined as never, label: op.kind === "decline" ? "Not this time" : "Later" };
    }
    case "browse": {
      const t = m.tasks.find((x) => x.id === op.taskId);
      if (!t) return fail("missing", "task");
      const rejected = [...t.rejected, ...op.reject.filter((d) => !t.rejected.includes(d))];
      const next = { ...t, rejected, page: t.page + 1, status: t.status === "fulfilled" ? t.status : ("open" as const) };
      return { ok: true, next: { ...m, tasks: m.tasks.map((x) => (x.id === t.id ? next : x)) }, inverse: undefined as never, label: op.reject.length ? "Not those" : "Something different" };
    }
    case "saveRound": {
      const r = m.rounds.find((x) => x.roundId === op.roundId);
      if (!r) return fail("missing", "round");
      if (r.channel !== "draft") return fail("conflict", "round already shown to the server");
      const proposed = m.lines.filter((l) => l.roundId === r.roundId && l.status === "proposed");
      if (!proposed.length) return fail("missing", "nothing to save");
      for (const l of proposed) {
        if (m.holds.some((h) => holdCovers(h, m.audiences, l)) || allergyBlocks(m, l)) return fail("held", l.lineId);
        const v = eligible(DISH_BY_ID[l.dishId], l.audienceIds, m, { prep: l.prep, purpose: "stage" });
        if (!v.ok) return fail(v.problem, l.dishId);
        if (l.pricePaise !== cataloguePaise(l.dishId)) return fail("price", l.dishId);
      }
      const saving = new Set(proposed.map((l) => l.lineId));
      const replaced = new Set(proposed.map((l) => l.replaces).filter((x): x is string => Boolean(x)));
      const lines = m.lines
        .filter((l) => !replaced.has(l.lineId))
        .map((l): Line => {
          if (!saving.has(l.lineId)) return l;
          const { replaces: _was, ...rest } = l;
          return { ...rest, status: "saved", ver: l.ver + 1 };
        });
      const rounds = m.rounds.map((x) => (x.roundId === r.roundId ? { ...x, history: [...x.history, { at: op.at ?? 0, opId: op.opId }].slice(-20) } : x));
      return { ok: true, next: { ...m, lines, rounds }, inverse: undefined as never, label: `Saved ${r.title}` };
    }
    case "showServer": {
      const r = m.rounds.find((x) => x.roundId === op.roundId);
      if (!r) return fail("missing", "round");
      if (r.channel !== "draft") return fail("invalid", "already shown");
      const lines = m.lines.filter((l) => l.roundId === r.roundId);
      if (!lines.some((l) => l.status === "saved") || lines.some((l) => l.status === "proposed")) return fail("invalid", "save the round first");
      const blocked = lines.find((l) => allergyBlocks(m, l));
      if (blocked) return fail("held", blocked.lineId);
      const rounds = m.rounds.map((x) => (x.roundId === r.roundId ? { ...x, channel: "shown" as const, history: [...x.history, { at: op.at ?? 0, opId: op.opId }].slice(-20) } : x));
      return { ok: true, next: { ...m, rounds }, inverse: undefined as never, label: "Shown to your server" };
    }
    case "serverConfirm": {
      if (op.by !== STAFF_APPROVED) return fail("not_server_view");
      if (op.reviewedStamp !== m.stamp) return fail("stale");
      const r = m.rounds.find((x) => x.roundId === op.roundId);
      if (!r) return fail("missing", "round");
      if (r.channel !== "shown") return fail("invalid", "not shown to the server");
      const rounds = m.rounds.map((x) => (x.roundId === r.roundId ? { ...x, channel: "confirmed" as const, confirmedAt: op.at, history: [...x.history, { at: op.at, opId: op.opId }].slice(-20) } : x));
      return { ok: true, next: { ...m, rounds }, inverse: undefined as never, label: "Confirmed by your server" };
    }
    case "releaseHold": {
      if (op.by !== STAFF_APPROVED) return fail("not_server_view");
      if (op.reviewedStamp !== m.stamp) return fail("stale");
      const h = m.holds.find((x) => x.id === op.holdId);
      if (!h) return fail("missing", "hold");
      if (h.reason !== "allergy") return fail("invalid", "not an allergy hold");
      if (h.releasedAt) return fail("invalid", "already released");
      const holds = m.holds.map((x) => (x.id === h.id ? { ...x, releasedAt: op.at, releasedBy: "server-view" as const } : x));
      return { ok: true, next: { ...m, holds }, inverse: undefined as never, label: "Released by your server" };
    }
    case "restore":
      return restore(m, op.entries);
    case "turn": {
      const t = op.turn;
      if (!t.turnId || t.status !== "active") return fail("invalid", "turn");
      const others = m.turns.filter((x) => x.turnId !== t.turnId).map((x) => (x.status === "active" ? { ...x, status: "folded" as const, program: null, actionMap: {} } : x));
      const at = m.turns.findIndex((x) => x.turnId === t.turnId);
      const turns = at >= 0 ? [...others.slice(0, at), t, ...others.slice(at)] : [...others, t];
      return { ok: true, next: { ...m, turns: turns.slice(-TURNS_KEPT) }, inverse: undefined as never, label: "" };
    }
    case "undo":
      return fail("invalid", "undo is handled by reduce");
  }
}

/** Kinds that can be taken back with Undo. Server-view acts and restores are not. */
const UNDOABLE = new Set<OpBody["kind"]>(["party", "audience", "constraint", "stage", "setQty", "step", "remove", "replace", "editQuestion", "askPending", "resolvePending", "openTask", "updatePrefs", "decline", "defer", "browse", "saveRound"]);

function seal(m: Meal, next: Meal, op: Op, label: string, extra: { undo?: Meal["undo"] } = {}): Meal {
  const ops = { ...m.ops, [op.opId]: { hash: opHash(op), result: { ok: true as const, label } } };
  const keys = Object.keys(ops);
  for (const k of keys.slice(0, Math.max(0, keys.length - OPS_KEPT))) delete ops[k];
  return { ...next, rev: m.rev + 1, stamp: `${op.opId}:${m.rev + 1}`, ops, undo: extra.undo ?? next.undo };
}

/**
 * Applies one op. A replayed op id returns the stored result and changes nothing; the same id with another
 * payload is a conflict. A failed op leaves the meal exactly as it was.
 */
export function reduce(m: Meal, op: Op): Reduced {
  if (op.mealId !== m.mealId) return fail("wrong_meal");
  const seen = m.ops[op.opId];
  if (seen) {
    if (seen.hash !== opHash(op)) return fail("duplicate_payload");
    return { ok: true, next: m, inverse: noop(m, op), label: seen.result.ok ? seen.result.label : "", duplicate: true };
  }
  if (op.kind === "undo") {
    const at = findLastIndex(m.undo, (u) => !op.roundId || u.roundId === op.roundId);
    if (at < 0) return fail("nothing_to_undo");
    const entry = m.undo[at];
    if (op.answerId && entry.opId !== op.answerId) return fail("stale");
    const r = apply(m, entry.inverse);
    if (!r.ok) return r;
    const undo = m.undo.filter((_, i) => i !== at);
    const next = seal(m, { ...r.next, undo }, op, `Undid: ${entry.label}`, { undo });
    return { ok: true, next, inverse: noop(m, op), label: `Undid: ${entry.label}` };
  }
  const r = apply(m, op);
  if (!r.ok) return r;
  if (op.kind === "party" && op.followUp) {
    const ask = apply(r.next, { kind: "askPending", question: op.followUp, opId: op.opId, mealId: m.mealId, baseRev: m.rev });
    if (!ask.ok) return ask;
    r.next = ask.next;
  }
  for (const task of op.taskOps ?? []) {
    if (!["openTask", "decline", "defer", "browse"].includes(task.kind)) return fail("invalid");
    const result = apply(r.next, { ...task, opId: op.opId, mealId: m.mealId, baseRev: m.rev });
    if (!result.ok) return result;
    r.next = result.next;
  }
  // A typed answer can settle the same picker as a tap.
  if (!op.resolves?.length && (op.kind === "party" && op.total || op.kind === "constraint" && !op.remove)) {
    r.next = { ...r.next, pending: r.next.pending.filter(({ payload: q }) => {
      if (op.kind === "party") return q.kind !== "party_size";
      if (op.constraint.type === "budget") return q.kind !== "budget_picker";
      if (op.constraint.type !== "heat" || q.kind !== "spice_level") return true;
      const subject = op.constraint.subject;
      return q.audienceId !== (typeof subject === "object" && "audienceId" in subject ? subject.audienceId : undefined);
    }) };
  }
  // The answer and its question share one guarded commit and one inverse. A failed
  // answer leaves the chip available, and Undo restores it without duplicating the dish.
  for (const id of op.resolves ?? []) {
    const resolved = apply(r.next, { kind: "resolvePending", id, opId: op.opId, mealId: m.mealId, baseRev: m.rev });
    if (!resolved.ok) return resolved;
    r.next = resolved.next;
  }
  const entries = diff(m, r.next);
  const inverse: Op = { kind: "restore", entries, opId: `undo:${op.opId}`, mealId: m.mealId, baseRev: m.rev + 1 };
  const undo = UNDOABLE.has(op.kind) && entries.length ? [...m.undo, { opId: op.opId, inverse, label: r.label, answer: op.answer, roundId: touchedRound(m, op) }].slice(-UNDO_KEPT) : m.undo;
  return { ok: true, next: seal(m, r.next, op, r.label, { undo }), inverse, label: r.label };
}

const noop = (m: Meal, op: Op): Op => ({ kind: "restore", entries: [], opId: `undo:${op.opId}`, mealId: m.mealId, baseRev: m.rev });
function findLastIndex<T>(xs: T[], f: (x: T) => boolean): number {
  for (let i = xs.length - 1; i >= 0; i--) if (f(xs[i])) return i;
  return -1;
}

/** Rules a group lives by, for screens that explain why a dish was held. */
export { rulesFor };
