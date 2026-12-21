// What a turn's screen must cover, worked out from the meal alone: open tasks with their eligible dishes and
// the ones on screen, questions with host-issued options, holds, notes, and every action a tap may take. The
// composer writes a program from this; a model's program (phase 4) is checked against it. Pure: nothing writes.
import { DISH_BY_ID, MENU } from "../../../data/menu";
import { componentFor, picker } from "../elicitation";
import { lintText } from "./spec";
import { candidates } from "../project";
import { alternativeWhy, audienceRules, checkQty, eligible, holdCovers, isOtherGroup, matchScore, notOnMenuLine, resolvePhrase } from "../policy";
import { audienceLabel, audiencesLabel, courseWord, dishName } from "../labels";
import type { Change } from "../rebase";
import type { TurnResponse } from "../turn/serve";
import type { Audience, BoundAction, Meal, OpBody, QuestionComponent, Source, Task, TaskOp, TurnFact } from "../types";
import { ALLERGY_OPTIONS, AVOID_OPTIONS, avoidOp, avoids, suggestionFor, allergyLabel, allergyToggleOps, dietCounts, dietStatus, dietTaskOps, heatOp, stepperOps, type DietRowKey } from "../dietmix";
import { formatPaise } from "../money";

/** Statement and option ids must be plain identifiers. */
export const sid = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
export const sectionName = (taskId: string) => `t_${sid(taskId)}`;
export const cardName = (taskId: string, dishId: string) => `d_${sid(taskId)}_${sid(dishId)}`;
export const chooseId = (taskId: string, dishId: string) => `c_${sid(taskId)}_${sid(dishId)}`;

export type NoteReason = "added" | "refused" | "missing" | "conflict" | "unclear" | "no_speech" | "error" | "ran_out" | "nothing" | "kept";

export interface BriefTask {
  taskId: string;
  collapsed: boolean;
  purpose: Task["purpose"];
  /** Every dish the task may offer right now. */
  eligible: string[];
  /** Model picks may differ on a tie, but cannot skip a stronger match. */
  scores: Record<string, number>;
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
  focus: string | null;
  openTasks: { label: string; actionId: string }[];
  holds: string[];
  notes: { id: string; reason: NoteReason }[];
  questions: { id: string; component?: QuestionComponent; options: string[] }[];
  tasks: BriefTask[];
  /** A compare with no task behind it (asked by speech or typing): exactly these two, the host's Best-match index (-1 for none), and the pick option ids. */
  compare: { dishIds: [string, string]; best: number; options: [string, string] } | null;
  /** Asked about a dish that is not on the menu: the closest real alternatives (at most two) and their Add option ids. */
  notOnMenu: { phrase: string; dishIds: string[]; options: string[]; why: string[] } | null;
  explain: string[];
  /** The DietMix editor or confirmed summary, host-written: its exact option ids in order. */
  dietMix: { questionId: string; confirmed: boolean; options: string[] } | null;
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
  focus?: string;
  questionId?: string;
  /** A guest chose one card. Keep the exact draft line editable until they move on. */
  addedCard?: Extract<TurnFact, { kind: "added" }>;
  response?: Pick<TurnResponse, "ack" | "status" | "questions" | "hold" | "intents" | "transcript" | "changes"> | null;
  /** Spoken changes waiting for the table's "Looks right". */
  heard?: { changes: Change[]; asks?: OpBody[]; transcript: string; source: "voice" | "text" } | null;
  conflicts?: Change[];
  /** What the last tap did, for the waiter line. */
  did?: "added" | "changed" | "noted" | "removed" | "browsed" | "declined" | "deferred" | "undid" | "saved" | null;
  /**
   * Host-written phrases for everything this turn has actually committed so far ("added the Paneer
   * Tikka", "noted a table of 6"), collected by the dispatcher from each op as it lands and accumulated
   * across the turn's rewrites. The waiter line is composed from these, never from model prose.
   */
  didPhrases?: string[];
  /** Compare these two: inside that task when both are visible in it, otherwise as a task-less compare staged for the whole table. */
  compare?: { taskId?: string; dishIds: string[]; prefs?: { taste?: string; ingredient?: string } } | null;
  /** The guest asked about a dish that is not on the menu, with the closest real alternatives to offer. */
  notOnMenu?: { phrase: string; alternatives: string[] } | null;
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

/** Only step back an unfinished decision. A refinement of that request keeps its cards. */
function interruptedTask(open: Task[], x: ViewInput) {
  const previous = x.meal.turns.find((turn) => turn.status === "active");
  if (!previous || previous.facts?.added || x.response && x.response.status !== "ok") return;
  const saved = previous.facts?.interrupt;
  const same = previous.turnId === x.turnId;
  const prior = !same && previous.focus ? previous.focus : saved?.kind === "interrupt" ? saved.taskId : undefined;
  if (!prior || !open.some((task) => task.id === prior) || x.focus === prior) return;
  if (!same && !x.response && !x.explain?.length && !x.compare && !x.meal.pending.some((q) => q.askedTurnId === x.turnId)) return;
  const touched = x.response?.changes.some(({ op }) => "taskId" in op && op.taskId === prior);
  return touched ? undefined : prior;
}

function taskFocus(open: Task[], x: ViewInput, interrupted?: string): string | null {
  const available = (id?: string | null) => open.some((t) => t.id === id);
  const previous = x.meal.turns.find((t) => t.status === "active");
  const explicit = x.compare?.taskId ?? x.focus;
  if (explicit && available(explicit)) return explicit;

  // A completed request hands off in the original asking order, wrapping past closed tasks.
  if (previous?.focus && !available(previous.focus)) {
    const tasks = x.meal.tasks;
    const i = tasks.findIndex((t) => t.id === previous.focus);
    return tasks.slice(i + 1).find((t) => available(t.id))?.id ?? open[0]?.id ?? null;
  }
  if (previous?.turnId === x.turnId && previous.focus) return previous.focus;
  for (const { op } of x.response?.changes ?? []) {
    const id = op.kind === "openTask" ? op.task.id : op.kind === "browse" || op.kind === "updatePrefs" ? op.taskId : null;
    if (available(id)) return id;
  }
  // A standalone answer or explainer has no new task. Don't expand an unrelated one behind it.
  if (interrupted) return null;
  if (previous?.facts?.added?.kind === "added" && previous.focus && available(previous.focus)) return previous.focus;
  return open.at(-1)?.id ?? null;
}

function taskSummary(m: Meal, t: Task, count?: number): string {
  const who = audiencesLabel(m, t.audienceIds);
  const course = t.course && courseWord(t.course);
  const group = t.audienceIds.length === 1 && m.audiences.find((a) => a.id === t.audienceIds[0]);
  const diet = group && ["jain", "vegan", "veg"].find((r) => group.rules.some((rule) => rule === r));
  const subject = diet && course ? `${diet} ${course}` : course ? `${course} for ${who}` : who;
  const title = subject[0].toUpperCase() + subject.slice(1);
  return count === undefined ? title : `${title} · ${count} ${count === 1 ? "idea" : "ideas"}`;
}

// Only short food terms may be echoed in a host note, never unchecked model prose.
function foodTerm(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z]+(?:[ -][a-z]+){0,3}$/.test(text) && lintText(text) ? text : "";
}

function suggestionLine(m: Meal, t: Task, matched: boolean, browsing: boolean): string | null {
  const ingredient = foodTerm(t.prefs.ingredient);
  const taste = foodTerm(t.prefs.taste);
  const vegan = audienceRules(m, t.audienceIds).has("vegan");
  const course = courseWord(t.course);
  if (ingredient) {
    const matches = MENU.filter((d) => matchScore(d, { ingredient }) > 0);
    if (!matches.some((d) => eligible(d, t.audienceIds, m).ok)) {
      if (vegan && matches.length && matches.every((d) => d.ingredient === "paneer")) {
        return `Paneer isn't vegan, so here are vegan ${course} instead.`;
      }
      return `No ${ingredient} ${t.course ? course.replace(/s$/, "") : "dish"} suits ${audiencesLabel(m, t.audienceIds)}. Here are the closest.`;
    }
  }
  if (browsing) return `Sure, here are other ${vegan ? "vegan " : ""}${course}.`;
  if (matched || (!taste && !ingredient)) return null;
  const request = [taste, ingredient, t.course ? course.replace(/s$/, "") : "dish"].filter(Boolean).join(" ");
  return `No ${request} suits ${audiencesLabel(m, t.audienceIds)}. Here are the closest.`;
}

export function buildView(x: ViewInput): View {
  const m = x.meal;
  const guest: Source = { kind: "guest", turnId: x.turnId };
  const actionMap: Record<string, BoundAction> = {};
  const facts: Record<string, TurnFact> = {};
  const notes: Brief["notes"] = [];
  const questions: Brief["questions"] = [];
  const openTasks: Brief["openTasks"] = [];
  const summary = (actionId: string, action: Extract<BoundAction, { intent: "focus" | "focusQuestion" }>, first = false) => {
    const item = { label: action.label, actionId: issue(actionId, action) };
    if (first) openTasks.unshift(item);
    else openTasks.push(item);
  };
  const taskWrites: OpBody[] = [];
  const draft = m.rounds.filter((r) => r.channel === "draft").at(-1)?.roundId ?? null;
  const roundFor = draft ?? `round_${m.rounds.length + 1}`;
  const issue = (id: string, a: BoundAction) => (actionMap[id] = a, id);
  const messages = new Set<string>();
  const note = (reason: NoteReason, text: string) => {
    if (!notes.length) notes.push({ id: "n_waiter", reason });
    messages.add(text);
  };
  const labels = new Map<string, string>();
  const ask = (id: string, prompt: string, opts: [string, BoundAction][], label = prompt) => {
    labels.set(id, label);
    facts[id] = { kind: "question", prompt };
    questions.push({ id, options: opts.map(([k, a]) => issue(k, a)) });
  };
  const stage = (dishId: string, qty: number, audienceIds: string[], key: string, extra: Partial<Extract<OpBody, { kind: "stage" }>> = {}): OpBody => ({
    kind: "stage", roundId: roundFor, lines: [{ lineId: x.newLineId(key), dishId, qty, audienceIds, prep: null, note: null }], source: guest, ...extra,
  });
  /**
   * An Add with no task behind it (a task-less compare pick, a not-on-menu alternative): stages the dish
   * for the whole table under the same audience and eligibility rules as ordering it by name. If it
   * doesn't suit someone, the tap asks who it's for instead of staging it.
   */
  const stageForTable = (dishId: string, id: string, qid: string): string => {
    const dish = DISH_BY_ID[dishId];
    const root = m.audiences.find((a) => a.relation.kind === "root")?.id ?? "aud_table";
    const verdict = eligible(dish, [root], m, { purpose: "stage" });
    const qty = checkQty(dish, 1, m.party.total);
    if (verdict.ok && qty.ok) return issue(id, { kind: "op", op: stage(dishId, 1, [root], id), label: "Add" });
    const createdAt = Math.max(0, ...m.pending.map((p) => p.createdAt)) + 1;
    const askPending = (payload: Extract<OpBody, { kind: "askPending" }>["question"]["payload"]): BoundAction => ({
      kind: "ops",
      ops: [{ kind: "askPending", question: { id: qid, kind: payload.kind, payload, askedTurnId: x.turnId, createdAt } }],
      label: "Add",
    });
    if (!verdict.ok && verdict.problem === "diet") {
      const fits = m.audiences.filter((a) => a.relation.kind !== "root" && eligible(dish, [a.id], m, { purpose: "stage" }).ok).map((a) => a.id);
      const partitions = m.audiences.filter((a) => a.relation.kind === "partition" && a.relation.of === root);
      const parts = partitions.length ? partitions : m.audiences.filter((a) => a.relation.kind === "subset" && a.relation.of.length === 1 && a.relation.of[0] === root && a.rules.some((r) => r !== "nonveg_ok"));
      const named = parts.reduce((n, a) => n + (a.count ?? NaN), 0);
      const others = m.party.total !== null && parts.length && Number.isFinite(named) && m.party.total - named > 0 ? m.party.total - named : 0;
      let rest: Change | undefined;
      if (others && !m.audiences.some((a) => isOtherGroup(a, root, others))) {
        const restId = `aud_others_${others}`;
        const audience: Audience = { id: restId, count: others, relation: { kind: "partition", of: root }, rules: [], source: guest };
        rest = { id: `${qid}:others`, op: { kind: "audience", audience }, refs: [restId, root], dependsOn: [], evidence: "" };
        fits.push(restId);
      }
      if (fits.length) {
        const line: Change = { id: qid, op: stage(dishId, 1, [], id), refs: [dishId], dependsOn: [], evidence: "" };
        return issue(id, askPending({ id: qid, kind: "which_audience", phrase: dish.name, dishId, qty: 1, options: fits, line, ...(rest ? { rest } : {}) }));
      }
    }
    const problem = verdict.ok ? "qty" : verdict.problem;
    return issue(id, askPending({ id: qid, kind: "refused", phrase: dish.name, dishId, problem, audienceId: verdict.ok ? null : verdict.audienceId ?? null }));
  };

  // ---------- what the turn said ----------
  const r = x.response;
  if (!x.heard && !x.explain?.length && !x.compare && r?.ack && lintText(r.ack)) messages.add(r.ack.trim());
  if (r && r.status === "no_speech") note("no_speech", "I didn't hear anything. Try again, or type it.");
  if (r && r.status === "unclear") note("unclear", "I didn't catch that. Could you say it again, or type it?");
  if (r && r.status === "error") note("error", "That didn't go through. Your order is as it was. Try again, or pick from the menu.");

  if (x.heard) {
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
  const pending = [...m.pending].sort((a, b) => a.createdAt - b.createdAt);
  for (const q of [...pending.map((p) => p.payload), ...(r?.questions ?? [])]) {
    const qid = `q_${sid(q.id)}`;
    switch (q.kind) {
      case "party_size":
      case "budget_picker":
      case "spice_level": {
        if (q.kind === "budget_picker" && !m.party.total && pending.some((p) => p.kind === "party_size" || p.kind === "diet_mix")) break;
        const { fact, options } = picker(m, q, qid, guest);
        labels.set(qid, fact.prompt);
        facts[qid] = fact;
        questions.push({ id: qid, component: componentFor(q.kind), options: options.map(([k, a]) => issue(k, a)) });
        break;
      }
      case "which_dish":
        ask(qid, `Which ${q.phrase} did you mean?`, q.options.slice(0, 4).map((d, i) => [`${qid}_${i}`, { kind: "op", op: stage(d, q.qty ?? 1, q.audienceIds, `${qid}_${i}`), label: dishName(d) }]), "Which dish did you mean?");
        break;
      case "missing_dish":
        if (q.closest) ask(qid, `We don't have ${q.phrase}. The closest is ${dishName(q.closest)}.`, [[`${qid}_0`, { kind: "intent", intent: "explain", dishIds: [q.closest], label: `See ${dishName(q.closest)}` }], [`${qid}_menu`, { kind: "shell", control: "menu", label: "Show the menu" }]], `See ${dishName(q.closest)} instead?`);
        else note("missing", `We don't have ${q.phrase} today.`);
        break;
      case "refused":
        note("refused", `${dishName(q.dishId)} ${PROBLEM[q.problem] ?? "can't go in for"} ${q.audienceId ? audienceLabel(m, q.audienceId) : "the table"}, so I left it out.`);
        break;
      case "which_audience": {
        const rest = q.rest?.op.kind === "audience" ? q.rest.op.audience : null;
        const existing = rest && m.audiences.find((a) => a.id === rest.id || (
          rest.relation.kind === "partition" && isOtherGroup(a, rest.relation.of, rest.count)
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
        const dish = dishName(q.dishId);
        const label = `Who ${q.qty === 1 ? "is the" : `are the ${q.qty}`} ${dish.toLowerCase()} for?`;
        ask(qid, `${dish} doesn't suit everyone. Who is it for?`, [...opts, [`${qid}_skip`, { kind: "shell", control: "dismiss", label: "Leave it out" }]], label);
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
        const selected = q.selected ?? [];
        const changes: TaskOp[] = [];
        const names: string[] = [];
        const opts: [string, BoundAction][] = q.options.slice(0, 4).map((taskId, i) => {
          const t = m.tasks.find((y) => y.id === taskId);
          const op: TaskOp = q.op === "decline" ? { kind: "decline", taskId } : q.op === "defer" ? { kind: "defer", taskId } : { kind: "browse", taskId, reject: q.op === "neither" ? visibleOf(m, t) : [] };
          const label = t ? `${courseWord(t.course)} for ${audiencesLabel(m, t.audienceIds)}` : "That one";
          const on = selected.includes(taskId);
          if (on) { changes.push(op); names.push(label); }
          const next = on ? selected.filter((id) => id !== taskId) : [...selected, taskId];
          return [`edit_${qid}_${i}`, { kind: "op", op: { kind: "editQuestion", question: { ...q, selected: next } }, label }];
        });
        const confirm = `${qid}_confirm`;
        const checked = opts.filter((_, i) => selected.includes(q.options[i])).map(([id]) => id);
        if (changes.length) opts.push([confirm, { kind: "op", op: { ...changes[0], taskOps: changes.slice(1) }, label: names.join(", ") }]);
        opts.push([`${qid}_skip`, { kind: "shell", control: "dismiss", label: "Skip" }]);
        ask(qid, "Which ideas do you mean?", opts);
        facts[qid] = { kind: "question", prompt: "Which ideas do you mean?", state: "multi", selected: checked, confirm };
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
      case "diet_mix":
        break; // Its own host section below, never ChoiceChips.
      case "coverage":
        ask(qid, `I want to be sure about “${q.terms.slice(0, 3).join(", ")}”. Could you say it another way, or tell your server?`, [[`${qid}_edit`, { kind: "shell", control: "edit", label: "Say it another way" }]], "Clarify your request");
        break;
    }
  }
  // A spoken confirmation takes priority. Otherwise show the selected question or the oldest.
  const selected = questions.find((q) => q.id === x.questionId) ?? questions[0];
  for (const q of questions) {
    if (q === selected) continue;
    const label = labels.get(q.id) ?? "Review what I heard";
    summary(`fq_${q.id}`, { kind: "intent", intent: "focusQuestion", questionId: q.id, label });
    for (const option of q.options) delete actionMap[option];
  }
  for (const c of x.conflicts ?? []) note("conflict", `Something changed while I was listening, so I didn't apply “${c.evidence.slice(0, 60)}”. Tap to try it again.`);

  // ---------- open tasks ----------
  const tasks: BriefTask[] = [];
  const open = m.tasks.filter((t) => t.status === "open" || t.status === "clarify");
  const added = x.addedCard;
  const lineAdded = added && m.lines.find((l) => l.lineId === added.lineId && l.status === "proposed");
  if (lineAdded && m.rounds.some((r) => r.roundId === lineAdded.roundId && r.channel === "draft") &&
      m.tasks.some((t) => t.id === added.taskId && t.status === "fulfilled")) facts.added = added;
  const back = interruptedTask(open, x);
  const focus = added && open.some((t) => t.id === added.taskId) ? added.taskId : taskFocus(open, x, back);
  if (back && (back !== focus || x.compare?.taskId === back)) facts.interrupt = { kind: "interrupt", taskId: back };
  for (const t of open) {
    // What the guests asked for ("something crispy") comes first; every dish still has to suit the group.
    const pool = candidates(m, t.id);
    const scores = Object.fromEntries(pool.map((id) => [id, matchScore(DISH_BY_ID[id], t.prefs)]));
    pool.sort((a, b) => scores[b] - scores[a]); // Stable ties keep catalogue order.
    let visible: string[];
    if (t.visible && t.visible.page === t.page) visible = t.visible.ids.filter((id) => pool.includes(id));
    else visible = pool.filter((id) => !t.shown.includes(id)).slice(0, 3);
    const ran = !visible.length;
    if (facts.added || t.id !== focus) {
      // Only cards actually displayed count as shown, can be chosen or can be rejected.
      const next = t.id === focus;
      const resume = !next && back === t.id;
      const label = resume ? `Back to ${taskSummary(m, t)}`
        : next ? `Next: ${taskSummary(m, t)} →` : taskSummary(m, t, visible.length);
      summary(`f_${sid(t.id)}`, { kind: "intent", intent: "focus", taskId: t.id, label }, resume || next);
      tasks.push({ taskId: t.id, collapsed: true, purpose: t.purpose, eligible: pool, scores, visible: [], offer: [], compare: null, options: [], pending: ran });
      continue;
    }
    if (!t.visible || t.visible.page !== t.page || t.visible.ids.join() !== visible.join() || visible.some((id) => !t.shown.includes(id))) {
      taskWrites.push({ kind: "showTask", taskId: t.id, page: t.page, ids: visible });
    }
    if (!ran && !x.heard && !x.compare && !x.explain?.length) {
      // A typed follow-up can browse and add another dish in the same turn.
      const browsing = x.did === "browsed" || !!r?.ack && r.changes.some(({ op }) => op.kind === "browse" && op.taskId === t.id);
      const line = suggestionLine(m, t, scores[pool[0]] > 0, browsing);
      if (line) {
        if (r?.ack) messages.delete(r.ack.trim());
        note("kept", line);
      }
    }
    const people = audiencePeople(m, t.audienceIds);
    // A model may pick from a few more than the host shows; every one still suits the group and has its own Add.
    const offer = [...visible, ...pool.filter((id) => !visible.includes(id) && !t.shown.includes(id))].slice(0, x.offerMax ?? OFFER_MAX);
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
      note("ran_out", `That's every ${courseWord(t.course).replace(/s$/, "")} that suits ${audiencesLabel(m, t.audienceIds)}. Want to look at the whole menu?`);
      opts.unshift(issue(`w_${sid(t.id)}`, { kind: "shell", control: "menu", taskId: t.id, label: "Show the menu" }));
    }
    const compare = x.compare && x.compare.taskId === t.id && x.compare.dishIds.length === 2 && x.compare.dishIds.every((d) => visible.includes(d)) ? x.compare.dishIds : null;
    if (compare && back === t.id)
      summary(`f_${sid(t.id)}`, { kind: "intent", intent: "focus", taskId: t.id, label: `Back to ${taskSummary(m, t)}` }, true);
    tasks.push({ taskId: t.id, collapsed: false, purpose: t.purpose, eligible: pool, scores, visible, offer: offer.filter((d) => actionMap[chooseId(t.id, d)]), compare, options: opts, pending: ran });
  }

  // ---------- a compare with no task ----------
  // Asked by speech or typing when no open task shows both dishes. A pick stages the dish for the whole
  // table under the same audience and eligibility rules as ordering it by name: if it doesn't suit
  // someone, the tap asks who it's for instead of staging it.
  let compare: Brief["compare"] = null;
  const asked = x.compare?.dishIds ?? [];
  if (asked.length === 2 && asked[0] !== asked[1] && asked.every((d) => DISH_BY_ID[d]) && !tasks.some((t) => t.compare)) {
    const pick = (dishId: string) => stageForTable(dishId, `c_cmp_${sid(dishId)}`, `cmp_${sid(x.turnId)}_${sid(dishId)}`);
    const options: [string, string] = [pick(asked[0]), pick(asked[1])];
    // Best match only against prefs stated this turn; no prefs, no badge.
    const prefs = x.compare?.prefs;
    const hasPrefs = !!(prefs && (prefs.taste?.trim() || prefs.ingredient?.trim()));
    const scores = asked.map((d) => (hasPrefs ? matchScore(DISH_BY_ID[d], prefs) : 0));
    const bestScore = Math.max(...scores);
    const best = hasPrefs && bestScore > 0 && scores.filter((s) => s === bestScore).length === 1 && DISH_BY_ID[asked[scores.indexOf(bestScore)]].available
      ? scores.indexOf(bestScore) : -1;
    compare = { dishIds: [asked[0], asked[1]], best, options };
    facts.compare = { kind: "compare", dishIds: [...asked], best, ...(hasPrefs ? { prefs } : {}) };
  }

  // ---------- asked about a dish that is not on the menu ----------
  // The host says so plainly over whatever the model acked, and offers the closest real alternatives as
  // cards whose Add stages for the whole table, exactly like a task-less compare pick.
  let notOnMenu: Brief["notOnMenu"] = null;
  if (x.notOnMenu) {
    const dishIds = [...new Set(x.notOnMenu.alternatives)].filter((d) => DISH_BY_ID[d] && !avoids(m.constraints, DISH_BY_ID[d].ingredient)).slice(0, 2);
    const options = dishIds.map((d) => stageForTable(d, `c_alt_${sid(d)}`, `alt_${sid(x.turnId)}_${sid(d)}`));
    // The why line is host-written from catalogue fields; a diet is named only when an audience lives by it.
    const rules = audienceRules(m, []);
    const why = dishIds.map((d) => alternativeWhy(x.notOnMenu!.phrase, DISH_BY_ID[d], { jain: rules.has("jain"), vegan: rules.has("vegan") }));
    notOnMenu = { phrase: x.notOnMenu.phrase, dishIds, options, why };
    facts.notOnMenu = { kind: "notOnMenu", phrase: x.notOnMenu.phrase, dishIds: [...dishIds], why: [...why] };
    if (r?.ack) messages.delete(r.ack.trim());
    note("missing", notOnMenuLine(x.notOnMenu.phrase, dishIds.length > 0));
  }

  // ---------- DietMix elicitation ----------
  // The editor (or its confirmed summary) is a host section: every stepper, allergy chip, Done
  // and Change id is issued here from the meal as it is, and validateProgram checks them exactly.
  let dietMix: Brief["dietMix"] = null;
  const dietPending = pending.find((q) => q.payload.kind === "diet_mix");
  if (dietPending && dietPending.payload.kind === "diet_mix") {
    const q = dietPending.payload;
    const counts = dietCounts(m.audiences);
    const prefix = `dm_${sid(q.id)}`;
    const options: string[] = [];
    if (q.confirmed) {
      const reopen: OpBody[] = [
        { kind: "resolvePending", id: q.id },
        { kind: "askPending", question: { id: q.id, kind: "diet_mix", payload: { ...q, confirmed: false, note: undefined }, askedTurnId: x.turnId, createdAt: dietPending.createdAt } },
      ];
      options.push(issue(`${prefix}_change`, { kind: "ops", ops: reopen, label: "Change" }));
    } else {
      const rows: DietRowKey[] = ["veg", ...q.rows, "nonveg"];
      for (const key of rows) {
        for (const [suffix, delta] of [["dec", -1], ["inc", 1]] as const) {
          const ops = stepperOps(counts, key, delta, guest);
          options.push(issue(`${prefix}_${key}_${suffix}`, {
            kind: "ops",
            ops: ops.length ? ops : [{ kind: "audience", audience: m.audiences.find((a) => a.id === `aud_${key === "nonveg" ? "nonveg" : key}`) ?? { id: `aud_${key}`, count: 0, relation: key === "jain" || key === "vegan" ? { kind: "subset", of: ["aud_veg"] } : { kind: "partition", of: "aud_table" }, rules: key === "veg" ? ["veg"] : key === "jain" ? ["veg", "jain"] : key === "vegan" ? ["veg", "vegan"] : ["nonveg_ok"], source: guest } }],
            label: `${delta < 0 ? "One fewer" : "One more"} ${key}`,
          }));
        }
      }
      for (const opt of ALLERGY_OPTIONS)
        options.push(issue(`${prefix}_allergy_${opt.value}`, {
          kind: "ops",
          ops: allergyToggleOps(opt.value, m.constraints, guest),
          label: opt.label,
        }));
      for (const value of AVOID_OPTIONS) {
        options.push(issue(`${prefix}_avoid_${value}`, {
          kind: "op", op: avoidOp(value, m.constraints, guest), label: `No ${value}`,
        }));
      }
      // Skip never completes a partial split or guesses headcounts. Preserve
      // stated restrictions, and do not duplicate ideas after Change.
      const skip: OpBody[] = [];
      if (q.next.spice && q.next.spice !== "ask" && !q.advanced) skip.push(heatOp(q.next.spice, guest));
      if (q.advanced && open.length) {
        skip.push({ kind: "resolvePending", id: q.id });
      } else {
        const root = m.audiences.find((a) => a.relation.kind === "root")!.id;
        skip.push({ ...suggestionFor(q.next, `task_skip_${sid(q.id)}`, root), resolves: [q.id] });
      }
      options.push(issue(`${prefix}_skip`, { kind: "ops", ops: skip, label: "Skip, just show me ideas" }));
      const status = dietStatus(counts, m.party.total, q.note);
      if (status.ok) {
        const doneOps: OpBody[] = [];
        if (m.party.total === null) doneOps.push({ kind: "party", total: status.sum, source: guest });
        doneOps.push(
          { kind: "resolvePending", id: q.id },
          { kind: "askPending", question: { id: q.id, kind: "diet_mix", payload: { ...q, confirmed: true, advanced: true, note: undefined }, askedTurnId: x.turnId, createdAt: dietPending.createdAt } },
        );
        if (!q.advanced && q.next.spice === "ask") {
          const spiceId = `q_spice_${q.id}`;
          if (!m.pending.some((p) => p.id === spiceId))
            doneOps.push({ kind: "askPending", question: { id: spiceId, kind: "spice_level", payload: { id: spiceId, kind: "spice_level", next: q.next }, askedTurnId: x.turnId, createdAt: dietPending.createdAt + 1 } });
        } else if (!q.advanced && q.next.suggest) {
          if (q.next.spice && q.next.spice !== "ask") doneOps.push(heatOp(q.next.spice, guest));
          doneOps.push(...dietTaskOps(counts, q.next, `task_dietmix_${sid(q.id)}`));
        }
        options.push(issue(`${prefix}_done`, { kind: "ops", ops: doneOps, label: "Done" }));
      } else {
        // Done is shown but blocked until the counts add up; the status line says why.
        options.push(issue(`${prefix}_done`, { kind: "shell", control: "dismiss", label: "Done" }));
      }
    }
    dietMix = { questionId: q.id, confirmed: !!q.confirmed, options };
  }


  // ---------- holds, the round ----------
  // A notice only for a hold that holds something: an active hold with a line in scope. A bare
  // allergy declaration (or a stale hold saved before that rule) shows inside DietMix, not above it.
  const holds = m.holds
    .filter((h) => !h.releasedAt && m.lines.some((l) => holdCovers(h, m.audiences, l)))
    .map((h) => h.id);
  const live = m.lines.filter((l) => l.roundId === draft);
  if (draft && live.length) issue("tray", { kind: "shell", control: "order", label: "Review the round" });
  for (const d of x.explain ?? []) if (DISH_BY_ID[d]) issue(`e_${sid(d)}`, { kind: "intent", intent: "explain", dishIds: [d], label: "What is this?" });

  // The visible waiter speech is the note when there is one, otherwise the Turn line, so what the turn
  // did must reach whichever shows: the full phrase sentence joins the note whenever a note exists, and
  // also when the lint-safe line had to soften a fact (a ₹ amount, an allergy, the server) or ran long.
  const phrases = mergeDidPhrases([], x.didPhrases ?? []);
  const { line, note: lineNeedsNote } = waiterLine(x, tasks, questions.length, notes, phrases);
  if (phrases.length && (messages.size || lineNeedsNote)) messages.add(waiterDidSentence(phrases));
  if (messages.size) {
    if (!notes.length) notes.push({ id: "n_waiter", reason: "kept" });
    facts.n_waiter = { kind: "note", text: [...messages].join(" ") };
  }
  const visibleQuestions = selected ? [selected] : [];
  const last = m.undo.at(-1);
  if (last?.answer?.turnId === x.turnId) {
    const { component, summary } = last.answer;
    facts.confirmed = { kind: "question", prompt: summary, state: "confirmed" };
    const change = issue("change_answer", { kind: "op", op: { kind: "undo", answerId: last.opId }, label: "Change" });
    visibleQuestions.push({ id: "confirmed", component, options: [change] });
  }
  return {
    brief: { turnId: x.turnId, registry: m.registryVersion, line, focus, openTasks, holds, notes, questions: visibleQuestions, tasks, compare, notOnMenu, explain: (x.explain ?? []).filter((d) => DISH_BY_ID[d]), dietMix, roundId: draft && live.length ? draft : null, options: Object.keys(actionMap) },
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

/**
 * The waiter line. When the turn committed anything, the line says what it did, composed from the
 * host's did-phrases, plus a next-step suffix while a question or ideas are open. The program line must
 * pass lintText (no digits, ₹, or allergy/server/confirm words, at most 140 characters), so numbers are
 * spelled out and a few facts are softened there; `note` then tells buildView to put the full sentence
 * in the waiter note, which is what the guests actually read whenever a note exists. Nothing the turn
 * did is dropped from the screen either way. With no phrases, the old templates stand.
 */
function waiterLine(x: ViewInput, tasks: BriefTask[], nQuestions: number, notes: Brief["notes"], phrases: string[]): { line: string; note: boolean } {
  const sentence = phrases.length ? waiterDidSentence(phrases) : null;
  const safe = sentence ? lintSafeSentence(sentence) : null;
  const ideas = tasks.some((t) => !t.collapsed && !t.pending);
  const suffix = nQuestions ? "One thing to check." : ideas ? (tasks.length > 1 ? "Here are some ideas for each of you." : "Here are a few ideas.") : "";
  if (x.heard) return { line: "Here's what I heard. Does that look right?", note: !!sentence };
  const missed = notes.some((n) => n.reason === "error") ? "Sorry, that didn't go through."
    : notes.some((n) => n.reason === "unclear" || n.reason === "no_speech") ? "Sorry, I missed that." : null;
  if (missed) {
    if (safe && lintText(`${missed} ${safe.text}`)) return { line: `${missed} ${safe.text}`, note: safe.lossy };
    return { line: missed, note: !!sentence };
  }
  if (safe) {
    for (const candidate of suffix ? [`${safe.text} ${suffix}`, safe.text] : [safe.text])
      if (lintText(candidate)) return { line: candidate, note: safe.lossy };
    // Too long, or a catalogue name the lint rejects ("Blenders Pride Whisky"): the note carries the
    // full sentence and the program line keeps only the next step, so validation still passes.
    return { line: suffix || "Got it.", note: true };
  }
  if (x.compare) return { line: "Here's how the two dishes compare.", note: false };
  if (x.explain?.length) {
    const line = `Here's a closer look at ${x.explain.map(dishName).join(" and ")}.`;
    return { line: lintText(line) ? line : "Here's a closer look.", note: false };
  }
  if (nQuestions) return { line: "One thing to check before I add it.", note: false };
  if (x.did === "undid") return { line: "Done, that's back as it was.", note: false };
  if (x.did === "saved") return { line: "Your round is saved.", note: false };
  if (x.did === "added") return { line: ideas ? "Added. Here's what's still open." : "Added to your round.", note: false };
  if (x.did === "changed" || x.did === "removed") return { line: ideas ? "Done. Here's what's still open." : "Done, your round is updated.", note: false };
  if (x.did === "declined" || x.did === "deferred") return { line: tasks.length ? "Sure. Here's what's still open." : "Sure, no problem.", note: false };
  if (x.did === "browsed") return { line: "Here are some different ones.", note: false };
  if (x.did === "noted") return { line: ideas ? "Got it. Here's what's still open." : "Got it.", note: false };
  if (ideas) return { line: tasks.length > 1 ? "Here are some ideas for each of you." : "Here are a few ideas.", note: false };
  if (x.response?.changes.some(({ op }) => op.kind === "stage")) return { line: "Got it. It's in your round.", note: false };
  if (x.meal.pending.some((q) => q.kind === "diet_mix") || x.response?.changes.length) return { line: "Got it.", note: false };
  return { line: "What would you like?", note: false };
}

/** "I've added the Paneer Tikka, noted a table of 6, and kept it under ₹1,500." */
export function waiterDidSentence(phrases: string[]): string {
  const joined = phrases.length <= 1 ? (phrases[0] ?? "")
    : phrases.length === 2 ? `${phrases[0]} and ${phrases[1]}`
    : `${phrases.slice(0, -1).join(", ")}, and ${phrases.at(-1)}`;
  return `I've ${joined}.`;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function numberWord(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${numberWord(n % 100)}` : ""}`;
  if (n < 10000) return `${numberWord(Math.floor(n / 1000))} thousand${n % 1000 ? ` ${numberWord(n % 1000)}` : ""}`;
  return "a lot";
}

/**
 * The phrase sentence as the program line may carry it: numbers spelled out (no fact lost), while a ₹
 * amount, an allergy and the server are softened to words the lint allows and flagged lossy, so the
 * exact sentence still reaches the guests through the waiter note.
 */
function lintSafeSentence(sentence: string): { text: string; lossy: boolean } {
  let lossy = false;
  let text = sentence.replace(/kept it under ₹[\d,]+(?:\.\d+)?/g, () => (lossy = true, "kept it under your budget"));
  text = text.replace(/confirmed by your server/g, () => (lossy = true, "checked"));
  text = text.replace(/shown your round to your server/g, () => (lossy = true, "shown your round for checking"));
  text = text.replace(/\ballerg(?:y|ies)\b/g, () => (lossy = true, "restriction"));
  text = text.replace(/\bserver\b/g, () => (lossy = true, "team"));
  text = text.replace(/\bconfirm\w*\b/g, () => (lossy = true, "checked"));
  text = text.replace(/\bgluten\b/g, () => (lossy = true, "wheat"));
  // The lint's rupee pattern also catches "starters for" and "others …"; same meaning, safe words.
  text = text.replace(/\bstarters\b/g, "starter ideas").replace(/\bthe others\b/g, "the other guests");
  text = text.replace(/\d+/g, (d) => numberWord(Number(d)));
  return { text, lossy };
}

/**
 * What one committed op did, in host words that fit after "I've …": "added the Paneer Tikka",
 * "noted a table of 6", "kept it under ₹1,500". Read against the meal before the op, so a changed or
 * removed line still has its dish. Questions asked or answered, display bookkeeping and restores say
 * nothing here: the question itself is on screen. An op's taskOps are included, in order.
 */
export function waiterDidPhrases(before: Meal, op: OpBody): string[] {
  const out = [...didPhrase(before, op)];
  for (const t of op.taskOps ?? []) out.push(...waiterDidPhrases(before, t));
  return out;
}

function didPhrase(m: Meal, op: OpBody): string[] {
  const line = (id: string) => m.lines.find((l) => l.lineId === id);
  const root = m.audiences.find((a) => a.relation.kind === "root")?.id;
  const forWho = (ids: string[]) => (!ids.length || (ids.length === 1 && ids[0] === root) ? "" : ` for ${audiencesLabel(m, ids)}`);
  const taskPhrase = (taskId: string, verb: string) => {
    const t = m.tasks.find((y) => y.id === taskId);
    return t ? [`${verb} ${courseWord(t.course)} for ${audiencesLabel(m, t.audienceIds)}`]
      : [`${verb.replace(/ the$/, "")} ${verb.includes("different") ? "ideas" : "those ideas"}`];
  };
  switch (op.kind) {
    case "party":
      return op.total === null ? ["cleared the table size"]
        : [`noted a table of ${op.total}${op.kids ? ` with ${op.kids} ${op.kids === 1 ? "kid" : "kids"}` : ""}`];
    case "audience": {
      const a = op.audience;
      if (a.relation.kind === "root") return [];
      const kind = a.rules.includes("jain") ? "Jain" : a.rules.includes("vegan") ? "vegan" : a.rules.includes("kids") ? "kid"
        : a.rules.includes("veg") ? "veg" : "other";
      if (a.count === null) return [`noted the ${kind === "kid" ? "kids" : `${kind} guests`}`];
      const noun = kind === "kid" ? (a.count === 1 ? "kid" : "kids") : `${kind} ${a.count === 1 ? "guest" : "guests"}`;
      return [`noted ${a.count} ${noun}`];
    }
    case "stage":
      return op.lines.map((l) => {
        const name = dishName(l.dishId);
        const what = l.qty === 1 ? `the ${name}` : `${l.qty} × ${name}`;
        return `added ${what}${l.prep === "vegan" ? ", made vegan" : ""}${forWho(l.audienceIds)}`;
      });
    case "setQty": {
      const l = line(op.lineId);
      if (!l) return [];
      return op.qty <= 0 ? [`removed the ${dishName(l.dishId)}`] : [`made it ${op.qty} × ${dishName(l.dishId)}`];
    }
    case "step": {
      const l = line(op.lineId);
      if (!l || !op.delta) return [];
      const name = dishName(l.dishId);
      if (op.delta > 0) return [op.delta === 1 ? `added one more ${name}` : `added ${op.delta} more ${name}`];
      if (l.qty + op.delta <= 0) return [`took the last ${name} away`];
      return [op.delta === -1 ? `took one ${name} away` : `took ${-op.delta} ${name} away`];
    }
    case "remove": {
      const l = line(op.lineId);
      return l ? [`removed the ${dishName(l.dishId)}`] : [];
    }
    case "replace": {
      const l = line(op.lineId);
      if (!l) return [];
      const next = op.with.qty === 1 ? `the ${dishName(op.with.dishId)}` : `${op.with.qty} × ${dishName(op.with.dishId)}`;
      return [`swapped the ${dishName(l.dishId)} for ${next}`];
    }
    case "constraint": {
      const c = op.constraint;
      const who = c.subject === "meal" ? "the table"
        : "audienceId" in c.subject ? audienceLabel(m, c.subject.audienceId)
        : "lineId" in c.subject ? `the ${dishName(line(c.subject.lineId)?.dishId ?? "")}` : "this round";
      const forSubject = c.subject === "meal" ? "" : ` for ${who}`;
      switch (c.type) {
        case "budget":
          return op.remove ? ["lifted the budget"]
            : [`kept it under ${formatPaise(Number(c.value) || 0)}${forSubject}`];
        case "allergy": {
          const value = typeof c.value === "string" && /^[a-z_ ]+$/.test(c.value) ? allergyLabel(c.value).toLowerCase() : "food";
          return [op.remove ? `removed the ${value} allergy note${forSubject}` : `noted the ${value} allergy${forSubject}`];
        }
        case "heat": {
          const level = ["none", "mild", "medium", "hot"].includes(String(c.value)) ? String(c.value) : null;
          return [op.remove ? `lifted the heat limit for ${who}` : level ? `set the heat to ${level} for ${who}` : `set the heat for ${who}`];
        }
        case "diet": {
          const rule = c.value === "jain" ? "Jain" : c.value === "vegan" || c.value === "veg" ? c.value : "diet";
          return [op.remove ? `lifted the ${rule}-only note for ${who}` : `noted ${rule} only for ${who}`];
        }
        case "exclude": {
          const v = c.value as { dishId?: string; ingredient?: string } | null;
          const what = v?.dishId ? dishName(v.dishId) : foodTerm(v?.ingredient) || "that";
          return [op.remove ? `dropped the no-${what} note${forSubject}` : `noted no ${what}${forSubject}`];
        }
      }
      return [];
    }
    case "openTask": {
      const taste = foodTerm(op.task.prefs.taste);
      const ingredient = foodTerm(op.task.prefs.ingredient);
      const what = [taste, ingredient, courseWord(op.task.course)].filter(Boolean).join(" ");
      return [`looked for ${what} for ${audiencesLabel(m, op.task.audienceIds)}`];
    }
    case "browse":
      return taskPhrase(op.taskId, "looked for different");
    case "decline":
      return taskPhrase(op.taskId, "left the").map((p) => `${p} for now`);
    case "defer":
      return taskPhrase(op.taskId, "left the").map((p) => `${p} for later`);
    case "updatePrefs": {
      const taste = foodTerm(op.prefs.taste);
      const ingredient = foodTerm(op.prefs.ingredient);
      const what = [taste, ingredient].filter(Boolean).join(" ");
      if (!what) return [];
      const t = m.tasks.find((y) => y.id === op.taskId);
      return [`looked for ${what} ideas${t ? ` for ${audiencesLabel(m, t.audienceIds)}` : ""}`];
    }
    case "saveRound":
      return ["saved your round"];
    case "showServer":
      // Shown, not confirmed: Send ends at "Confirmed by your server" only after the server confirms.
      return ["shown your round to your server"];
    case "serverConfirm":
      return ["had your round confirmed by your server"];
    case "releaseHold":
      return ["had a hold lifted by your server"];
    case "undo":
      return ["put that back"];
    default:
      // askPending, resolvePending, editQuestion, showTask, restore, turn: no phrase.
      return [];
  }
}

/** A state phrase's subject: a later one for the same subject replaces the earlier, not repeats it. */
function phraseKey(p: string): string | null {
  if (/^(noted a table of|cleared the table size)/.test(p)) return "party";
  const audience = p.match(/^noted (?:\d+ |the )?(Jain|vegan|veg|other|kids?)\b/);
  if (audience) return `audience:${audience[1].replace(/s$/, "")}`;
  if (/^(kept it under|lifted the budget)/.test(p)) return "budget";
  const heat = p.match(/^(?:set the heat to \w+|lifted the heat limit) for (.+)$/);
  if (heat) return `heat:${heat[1]}`;
  const allergy = p.match(/^(?:noted|removed) the (.+) allergy(?: note)?(?: for .+)?$/);
  if (allergy) return `allergy:${allergy[1]}`;
  const avoid = p.match(/^(?:noted no|dropped the no-)(\S+?)(?: note)?(?: for .+)?$/);
  if (avoid) return `avoid:${avoid[1]}`;
  const made = p.match(/^made it \d+ × (.+)$/);
  if (made) return `qty:${made[1]}`;
  return null;
}

/**
 * Accumulate a turn's did-phrases across its rewrites: exact repeats collapse, a state phrase replaces
 * its earlier self (the table is six, then eight: say eight), repeated adds of one dish sum, and the
 * list is capped at the most recent sixteen so a long tap sequence cannot grow the line without bound.
 */
export function mergeDidPhrases(prior: string[], next: string[], cap = 16): string[] {
  let out = [...prior];
  for (const p of next) {
    const stage = p.match(/^added (?:(\d+) × |the )(.+)$/);
    const more = p.match(/^added (one|\d+) more (.+)$/);
    const away = p.match(/^took (one|\d+) (.+) away$/);
    const sum = (re: RegExp, rest: string, n: number, write: (total: number) => string) => {
      const i = out.findIndex((q) => { const mm = q.match(re); return mm && mm[2] === rest; });
      if (i < 0) return false;
      const was = out[i].match(re)!;
      out[i] = write((was[1] === "one" || was[1] === undefined ? 1 : Number(was[1])) + n);
      return true;
    };
    if (stage && sum(/^added (?:(\d+) × |the )(.+)$/, stage[2], stage[1] ? Number(stage[1]) : 1,
      (total) => `added ${total} × ${stage[2]}`)) continue;
    if (more && sum(/^added (one|\d+) more (.+)$/, more[2], more[1] === "one" ? 1 : Number(more[1]),
      (total) => (total === 1 ? `added one more ${more[2]}` : `added ${total} more ${more[2]}`))) continue;
    if (away && sum(/^took (one|\d+) (.+) away$/, away[2], away[1] === "one" ? 1 : Number(away[1]),
      (total) => (total === 1 ? `took one ${away[2]} away` : `took ${total} ${away[2]} away`))) continue;
    const key = phraseKey(p);
    if (key) out = out.filter((q) => phraseKey(q) !== key);
    if (!out.includes(p)) out.push(p);
  }
  // The party phrase already counts the kids; a separate kids-group phrase would say it twice.
  if (out.some((p) => /^noted a table of \d+ with \d+ kids?$/.test(p)))
    out = out.filter((p) => !/^noted \d+ kids?$/.test(p));
  return out.slice(-cap);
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
