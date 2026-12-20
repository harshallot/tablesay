// What a turn's screen must cover, worked out from the meal alone: open tasks with their eligible dishes and
// the ones on screen, questions with host-issued options, holds, notes, and every action a tap may take. The
// composer writes a program from this; a model's program (phase 4) is checked against it. Pure: nothing writes.
import { DISH_BY_ID } from "../../../data/menu";
import { candidates } from "../project";
import { checkQty, resolvePhrase } from "../policy";
import { audienceLabel, audiencesLabel, courseWord, dishName } from "../labels";
import type { Change } from "../rebase";
import type { TurnResponse } from "../turn/serve";
import type { BoundAction, Meal, OpBody, Source, Task, TurnFact } from "../types";

/** Statement and option ids must be plain identifiers. */
export const sid = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
export const sectionName = (taskId: string) => `t_${sid(taskId)}`;
export const cardName = (taskId: string, dishId: string) => `d_${sid(taskId)}_${sid(dishId)}`;
export const chooseId = (taskId: string, dishId: string) => `c_${sid(taskId)}_${sid(dishId)}`;

export type NoteReason = "added" | "refused" | "missing" | "conflict" | "unclear" | "no_speech" | "error" | "ran_out" | "nothing" | "kept";

export interface BriefTask {
  taskId: string;
  purpose: Task["purpose"];
  /** Every dish the task may offer right now. */
  eligible: string[];
  /** The dishes the host would show, at most three. The composer shows exactly these. */
  visible: string[];
  /** The dishes a model may show instead: the visible ones first, then the next eligible ones, at most eight. Each has its own choose and explain options. */
  offer: string[];
  /** Compare exactly these two when the guest asked. */
  compare: string[] | null;
  /** Option ids for the task's own controls: more, not now, later. */
  options: string[];
  /** Shown as pending (choices ran out, or waiting on a question) instead of cards. */
  pending: boolean;
}

export interface Brief {
  turnId: string;
  registry: string;
  line: string;
  holds: string[];
  notes: { id: string; reason: NoteReason }[];
  questions: { id: string; options: string[] }[];
  tasks: BriefTask[];
  explain: string[];
  roundId: string | null;
  /** Every option id the host issued for this turn. */
  options: string[];
}

export interface View {
  brief: Brief;
  actionMap: Record<string, BoundAction>;
  facts: Record<string, TurnFact>;
  /** Task bookkeeping the dispatcher writes with the turn: the dishes now on screen, added to shown. */
  taskWrites: OpBody[];
}

export interface ViewInput {
  meal: Meal;
  turnId: string;
  /** New line ids for options that stage a dish. Deterministic in tests. */
  newLineId: (key: string) => string;
  response?: Pick<TurnResponse, "status" | "questions" | "hold" | "intents" | "transcript" | "changes"> | null;
  /** Spoken changes waiting for the table's "Looks right". */
  heard?: { changes: Change[]; asks?: OpBody[]; transcript: string; source: "voice" | "text" } | null;
  conflicts?: Change[];
  /** What the last tap did, for the waiter line. */
  did?: "added" | "changed" | "noted" | "removed" | "browsed" | "declined" | "deferred" | "undid" | "saved" | null;
  compare?: { taskId: string; dishIds: string[] } | null;
  explain?: string[];
  /** How many dishes per task a model may choose among (the single arm picks from the whole eligible list). */
  offerMax?: number;
}

/** How many dishes per task a model may choose among. */
export const OFFER_MAX = 8;

const PROBLEM: Record<string, string> = {
  diet: "doesn't suit", allergy: "is on hold for an allergy for", heat: "is hotter than asked for", budget: "would go over the budget for",
  excluded: "was taken off for", unavailable: "isn't available today for", alcohol: "isn't offered to", qty: "can't be ordered in that number for",
  unknown_dish: "isn't on the menu for", price: "has a price we couldn't check for",
};

export function buildView(x: ViewInput): View {
  const m = x.meal;
  const guest: Source = { kind: "guest", turnId: x.turnId };
  const actionMap: Record<string, BoundAction> = {};
  const facts: Record<string, TurnFact> = {};
  const notes: Brief["notes"] = [];
  const questions: Brief["questions"] = [];
  const taskWrites: OpBody[] = [];
  const draft = m.rounds.filter((r) => r.channel === "draft").at(-1)?.roundId ?? null;
  const roundFor = draft ?? `round_${m.rounds.length + 1}`;
  const issue = (id: string, a: BoundAction) => (actionMap[id] = a, id);
  const note = (id: string, reason: NoteReason, text: string) => {
    notes.push({ id, reason });
    facts[id] = { kind: "note", text };
  };
  const ask = (id: string, prompt: string, opts: [string, BoundAction][]) => {
    facts[id] = { kind: "question", prompt };
    questions.push({ id, options: opts.map(([k, a]) => issue(k, a)) });
  };
  const stage = (dishId: string, qty: number, audienceIds: string[], key: string, extra: Partial<Extract<OpBody, { kind: "stage" }>> = {}): OpBody => ({
    kind: "stage", roundId: roundFor, lines: [{ lineId: x.newLineId(key), dishId, qty, audienceIds, prep: null, note: null }], source: guest, ...extra,
  });

  // ---------- what the turn said ----------
  const r = x.response;
  if (r && r.status === "no_speech") note("n_status", "no_speech", "I didn't hear anything. Try again, or type it.");
  if (r && r.status === "unclear") note("n_status", "unclear", "I didn't catch that. Could you say it again, or type it?");
  if (r && r.status === "error") note("n_status", "error", "That didn't go through. Your order is as it was. Try again, or pick from the menu.");

  if (x.heard && x.heard.changes.length) {
    const id = "h_heard";
    facts[id] = { kind: "heard", transcript: x.heard.transcript, items: x.heard.changes.map((c) => describeChange(m, c)), source: x.heard.source };
    questions.push({
      id,
      options: [
        issue("q_heard_yes", { kind: "ops", ops: [...x.heard.changes.map((c) => c.op), ...(x.heard.asks ?? [])], label: "Looks right" }),
        issue("q_heard_edit", { kind: "shell", control: "edit", label: "Edit" }),
        issue("q_heard_no", { kind: "shell", control: "dismiss", label: "Not that" }),
      ],
    });
  }

  // The dispatcher leaves only turn-local notices on the response after committing questions.
  for (const q of [...m.pending.map((p) => p.payload), ...(r?.questions ?? [])]) {
    const qid = `q_${sid(q.id)}`;
    switch (q.kind) {
      case "which_dish":
        ask(qid, `Which ${q.phrase} did you mean?`, q.options.slice(0, 4).map((d, i) => [`${qid}_${i}`, { kind: "op", op: stage(d, q.qty ?? 1, q.audienceIds, `${qid}_${i}`), label: dishName(d) }]));
        break;
      case "missing_dish":
        if (q.closest) ask(qid, `We don't have ${q.phrase}. The closest is ${dishName(q.closest)}.`, [[`${qid}_0`, { kind: "intent", intent: "explain", dishIds: [q.closest], label: `See ${dishName(q.closest)}` }], [`${qid}_menu`, { kind: "shell", control: "menu", label: "Show the menu" }]]);
        else note(qid, "missing", `We don't have ${q.phrase} today.`);
        break;
      case "refused":
        note(qid, "refused", `${dishName(q.dishId)} ${PROBLEM[q.problem] ?? "can't go in for"} ${q.audienceId ? audienceLabel(m, q.audienceId) : "the table"}, so I left it out.`);
        break;
      case "which_audience": {
        const rest = q.rest?.op.kind === "audience" ? q.rest.op.audience : null;
        const existing = rest && m.audiences.find((a) => a.id === rest.id || (
          a.relation.kind === "partition" && rest.relation.kind === "partition" &&
          a.relation.of === rest.relation.of && !a.rules.length && a.count === rest.count
        ));
        const options = q.options.map((id) => existing && id === rest?.id ? existing.id : id);
        const opts: [string, BoundAction][] = [...new Set(options)].map((aid, i) => {
          const op = q.line.op as Extract<OpBody, { kind: "stage" }>;
          const withIds = { ...op, roundId: roundFor, lines: op.lines.map((l) => ({ ...l, audienceIds: [aid] })) };
          if (q.rest && rest && aid === rest.id && !existing) {
            const n = rest.count;
            return [`${qid}_${i}`, { kind: "ops", ops: [q.rest.op, withIds], label: n ? `For the other ${n === 2 ? "two" : n === 3 ? "three" : n === 4 ? "four" : n}` : "For the others" }];
          }
          return [`${qid}_${i}`, { kind: "op", op: withIds, label: `For ${audienceLabel(m, aid)}` }];
        });
        ask(qid, `${dishName(q.dishId)} doesn't suit everyone. Who is it for?`, [...opts, [`${qid}_skip`, { kind: "shell", control: "dismiss", label: "Leave it out" }]]);
        break;
      }
      case "confirm_qty": {
        const change = q.change.op;
        if (change.kind !== "stage" && change.kind !== "setQty") break;
        const op = change.kind === "stage" ? { ...change, roundId: roundFor } : change;
        const suggest: OpBody = op.kind === "stage" ? { ...op, lines: op.lines.map((l) => ({ ...l, qty: q.suggest })) } : { ...op, qty: q.suggest };
        ask(qid, `${q.said} × ${dishName(q.dishId)} is a lot for your table. Did you mean ${q.suggest}?`, [
          [`${qid}_s`, { kind: "op", op: suggest, label: `${q.suggest}, please` }],
          [`${qid}_y`, { kind: "op", op: { ...op, confirmedQty: true }, label: `Yes, ${q.said}` }],
        ]);
        break;
      }
      case "which_line": {
        const opts: [string, BoundAction][] = [];
        q.options.slice(0, 4).forEach((lineId, i) => {
          const l = m.lines.find((y) => y.lineId === lineId);
          if (!l) return;
          let op: OpBody | null = null;
          if (q.op === "remove") op = { kind: "remove", lineId };
          else if (q.op === "set_qty" && q.qty) op = { kind: "setQty", lineId, qty: q.qty };
          else if (q.op === "step") op = { kind: "step", lineId, delta: q.qty && q.qty < 0 ? q.qty : 1 };
          else if (q.op === "replace" && q.phrase) {
            const rp = resolvePhrase(q.phrase);
            if (rp.kind === "one") op = { kind: "replace", lineId, with: { lineId: x.newLineId(`${qid}_${i}`), dishId: rp.dishId, qty: l.qty, audienceIds: l.audienceIds }, source: guest };
          }
          if (op) opts.push([`${qid}_${i}`, { kind: "op", op, label: dishName(l.dishId) }]);
        });
        if (opts.length) ask(qid, "Which dish do you mean?", opts);
        break;
      }
      case "which_task": {
        const opts: [string, BoundAction][] = q.options.slice(0, 4).map((taskId, i) => {
          const t = m.tasks.find((y) => y.id === taskId);
          const op: OpBody = q.op === "decline" ? { kind: "decline", taskId } : q.op === "defer" ? { kind: "defer", taskId } : { kind: "browse", taskId, reject: q.op === "neither" ? visibleOf(m, t) : [] };
          return [`${qid}_${i}`, { kind: "op", op, label: t ? `${courseWord(t.course)} for ${audiencesLabel(m, t.audienceIds)}` : "That one" }];
        });
        ask(qid, "Which ideas do you mean?", opts);
        break;
      }
      case "confirm_relax": {
        const op = q.change.op as Extract<OpBody, { kind: "constraint" }>;
        ask(qid, "You asked to change something you told me before. Should I?", [
          [`${qid}_y`, { kind: "op", op: { ...op, constraint: { ...op.constraint, confirmed: true, source: guest } }, label: "Yes, change it" }],
          [`${qid}_n`, { kind: "shell", control: "dismiss", label: "Keep it as it was" }],
        ]);
        break;
      }
      case "coverage":
        ask(qid, `I want to be sure about “${q.terms.slice(0, 3).join(", ")}”. Could you say it another way, or tell your server?`, [[`${qid}_edit`, { kind: "shell", control: "edit", label: "Say it another way" }]]);
        break;
    }
  }
  for (const c of x.conflicts ?? []) note(`n_${sid(c.id)}`, "conflict", `Something changed while I was listening, so I didn't apply “${c.evidence.slice(0, 60)}”. Tap to try it again.`);

  // ---------- open tasks ----------
  const tasks: BriefTask[] = [];
  for (const t of m.tasks) {
    if (t.status !== "open" && t.status !== "clarify") continue;
    // What the guests asked for ("something crispy") comes first; every dish still has to suit the group.
    const taste = typeof t.prefs.taste === "string" ? t.prefs.taste.toLowerCase() : null;
    const base = candidates(m, t.id);
    const pool = taste ? [...base.filter((d) => DISH_BY_ID[d]?.textures.some((x) => x.toLowerCase().includes(taste))), ...base.filter((d) => !DISH_BY_ID[d]?.textures.some((x) => x.toLowerCase().includes(taste)))] : base;
    let visible: string[];
    if (t.visible && t.visible.page === t.page) visible = t.visible.ids.filter((id) => pool.includes(id));
    else visible = pool.filter((id) => !t.shown.includes(id)).slice(0, 3);
    const ran = !visible.length;
    if (!t.visible || t.visible.page !== t.page || t.visible.ids.join() !== visible.join() || visible.some((id) => !t.shown.includes(id))) {
      const shown = [...t.shown, ...visible.filter((id) => !t.shown.includes(id))];
      taskWrites.push({ kind: "openTask", task: { ...t, shown, visible: { page: t.page, ids: visible } } });
    }
    const people = audiencePeople(m, t.audienceIds);
    // A model may pick from a few more than the host shows; every one still suits the group and has its own Add.
    const offer = [...visible, ...pool.filter((id) => !visible.includes(id) && !t.rejected.includes(id))].slice(0, x.offerMax ?? OFFER_MAX);
    for (const d of offer) {
      const q = checkQty(DISH_BY_ID[d], 1, people);
      if (!q.ok) continue;
      issue(chooseId(t.id, d), { kind: "op", op: stage(d, 1, t.audienceIds, chooseId(t.id, d), { fulfils: t.id }), label: "Add" });
      issue(`e_${sid(t.id)}_${sid(d)}`, { kind: "intent", intent: "explain", taskId: t.id, dishIds: [d], label: "What is this?" });
    }
    const opts: string[] = [];
    if (!ran && pool.some((id) => !t.shown.includes(id) && !visible.includes(id))) opts.push(issue(`m_${sid(t.id)}`, { kind: "op", op: { kind: "browse", taskId: t.id, reject: [] }, label: "Something different" }));
    if (!ran && visible.length >= 2) opts.push(issue(`n_${sid(t.id)}`, { kind: "op", op: { kind: "browse", taskId: t.id, reject: visible }, label: "Neither of these" }));
    opts.push(issue(`x_${sid(t.id)}`, { kind: "op", op: { kind: "decline", taskId: t.id }, label: "Not now" }));
    if (ran) {
      note(`n_ran_${sid(t.id)}`, "ran_out", `That's every ${courseWord(t.course).replace(/s$/, "")} that suits ${audiencesLabel(m, t.audienceIds)}. Want to look at the whole menu?`);
      opts.unshift(issue(`w_${sid(t.id)}`, { kind: "shell", control: "menu", taskId: t.id, label: "Show the menu" }));
    }
    const compare = x.compare && x.compare.taskId === t.id && x.compare.dishIds.length === 2 && x.compare.dishIds.every((d) => visible.includes(d)) ? x.compare.dishIds : null;
    tasks.push({ taskId: t.id, purpose: t.purpose, eligible: pool, visible, offer: offer.filter((d) => actionMap[chooseId(t.id, d)]), compare, options: opts, pending: ran });
  }

  // ---------- holds, the round ----------
  const holds = m.holds.filter((h) => !h.releasedAt).map((h) => h.id);
  const live = m.lines.filter((l) => l.roundId === draft);
  if (draft && live.length) issue("tray", { kind: "shell", control: "order", label: "Review the round" });
  for (const d of x.explain ?? []) if (DISH_BY_ID[d]) issue(`e_${sid(d)}`, { kind: "intent", intent: "explain", dishIds: [d], label: "What is this?" });

  const line = waiterLine(x, tasks, questions.length, notes);
  return {
    brief: { turnId: x.turnId, registry: m.registryVersion, line, holds, notes, questions, tasks, explain: (x.explain ?? []).filter((d) => DISH_BY_ID[d]), roundId: draft && live.length ? draft : null, options: Object.keys(actionMap) },
    actionMap,
    facts,
    taskWrites,
  };
}

const visibleOf = (m: Meal, t: Task | undefined) => (t?.visible && t.visible.page === t.page ? t.visible.ids : t?.shown.slice(-3) ?? []);

function audiencePeople(m: Meal, ids: string[]): number | null {
  const counts = ids.map((id) => m.audiences.find((a) => a.id === id)?.count ?? null);
  if (!ids.length) return m.party.total;
  return counts.every((c) => c !== null) ? (counts as number[]).reduce((a, b) => a + b, 0) : null;
}

/** One plain line, from templates only. No digits, prices or claims, so it always passes the lint. */
function waiterLine(x: ViewInput, tasks: BriefTask[], nQuestions: number, notes: Brief["notes"]): string {
  if (x.heard && x.heard.changes.length) return "Here's what I heard. Does that look right?";
  if (notes.some((n) => n.reason === "error")) return "Sorry, that didn't go through.";
  if (notes.some((n) => n.reason === "unclear" || n.reason === "no_speech")) return "Sorry, I missed that.";
  if (nQuestions) return "One thing to check before I add it.";
  if (x.did === "undid") return "Done, that's back as it was.";
  if (x.did === "saved") return "Your round is saved.";
  if (x.did === "added") return tasks.some((t) => !t.pending) ? "Added. Here's what's still open." : "Added to your round.";
  if (x.did === "changed" || x.did === "removed") return tasks.some((t) => !t.pending) ? "Done. Here's what's still open." : "Done, your round is updated.";
  if (x.did === "declined" || x.did === "deferred") return tasks.length ? "Sure. Here's what's still open." : "Sure, no problem.";
  if (x.did === "browsed") return "Here are some different ones.";
  if (x.did === "noted") return tasks.some((t) => !t.pending) ? "Got it. Here's what's still open." : "Got it.";
  if (tasks.some((t) => !t.pending)) return tasks.length > 1 ? "Here are some ideas for each of you." : "Here are a few ideas.";
  if ((x.response?.changes.length ?? 0) > 0) return "Got it. It's in your round.";
  return "What would you like?";
}

/** "2 × Paneer Tikka for the table", for the heard list. Host text from the change itself, checked against the menu. */
export function describeChange(m: Meal, c: Change): string {
  const op = c.op;
  switch (op.kind) {
    case "stage":
      return op.lines.map((l) => `${l.qty} × ${dishName(l.dishId)} for ${audiencesLabel(m, l.audienceIds)}`).join(", ");
    case "party":
      return op.total ? `Table of ${op.total}` : "Table size cleared";
    case "audience": {
      const a = op.audience;
      const r = a.rules.filter((x) => x !== "nonveg_ok");
      return `${a.count ?? "Some"} ${r.length ? r.join(", ") : "guests"}`;
    }
    case "constraint":
      return op.constraint.type === "budget" ? `Budget ₹${Math.round(Number(op.constraint.value) / 100)}` : op.constraint.type === "allergy" ? `Allergy: ${String(op.constraint.value).replace("_", " ")}` : `${op.constraint.type}: ${String(op.constraint.value)}`;
    case "openTask":
      return `Ideas: ${courseWord(op.task.course)} for ${audiencesLabel(m, op.task.audienceIds)}`;
    case "setQty":
    case "step":
    case "remove":
    case "replace": {
      const l = m.lines.find((y) => y.lineId === op.lineId);
      const n = l ? dishName(l.dishId) : "a dish";
      return op.kind === "remove" ? `Remove ${n}` : op.kind === "setQty" ? `${n}: ${op.qty}` : op.kind === "step" ? `${n} ${op.delta > 0 ? "+" : ""}${op.delta}` : `Swap ${n} for ${dishName(op.with.dishId)}`;
    }
    case "browse":
      return op.reject.length ? "Not those" : "Something different";
    case "decline":
      return "Not this time";
    case "defer":
      return "Later";
    default:
      return "A change";
  }
}

/**
 * What a committed op did, for the folded turn's one line: "Table of 6", "2 × Chicken Lollipop", "Chicken
 * Lollipop: 3". "group" stands for a noted group and is counted by foldedSummary. Read against the meal before
 * the op, so a changed line still has its dish.
 */
export function doneText(m: Meal, op: OpBody): string[] {
  const line = (id: string) => m.lines.find((l) => l.lineId === id);
  switch (op.kind) {
    case "party":
      return op.total ? [`Table of ${op.total}`] : [];
    case "audience":
      return op.audience.relation.kind === "root" ? [] : ["group"];
    case "stage":
      return op.lines.map((l) => `${l.qty} × ${dishName(l.dishId)}`);
    case "setQty": {
      const l = line(op.lineId);
      return l ? [`${dishName(l.dishId)}: ${op.qty}`] : [];
    }
    case "step": {
      const l = line(op.lineId);
      return l ? [`${dishName(l.dishId)}: ${Math.max(0, l.qty + op.delta)}`] : [];
    }
    case "remove": {
      const l = line(op.lineId);
      return l ? [`Removed ${dishName(l.dishId)}`] : [];
    }
    case "replace": {
      const l = line(op.lineId);
      return l ? [`${dishName(op.with.dishId)} instead of ${dishName(l.dishId)}`] : [];
    }
    case "browse":
      return ["Asked for something different"];
    case "decline":
      return ["Not this time"];
    case "defer":
      return ["Later"];
    case "constraint":
      return op.constraint.type === "budget" ? ["Budget noted"] : [];
    default:
      return [];
  }
}
