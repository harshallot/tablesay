// The dispatcher: the only writer. Text, voice, a tap (@Do), a stepper or a shell control comes in; every write
// is one guarded commit through the store. Taps are looked up in the active turn's actionMap and re-checked by
// the reducer against the meal as it is now. Language goes to /api/v4/turn; the reply is rebased onto the latest
// meal and committed change by change. Spoken changes wait under "What I heard" for the table's tap.
import { buildView, doneText, type ViewInput } from "./openui/brief";
import { uuid, MENU_VERSION, REGISTRY_VERSION } from "./fresh";
import { compactContext } from "./project";
import { rebase, type Change } from "./rebase";
import { commit, getMeal, opFor } from "./store";
import { activeTurn, turnFor } from "./turnlog";
import type { TurnResponse } from "./turn/serve";
import type { BoundAction, Meal, OpBody, OpResult, Problem, Turn } from "./types";

export type Post = (body: { json: unknown; audio?: Blob }, signal?: AbortSignal) => Promise<TurnResponse | { error: string }>;

const defaultPost: Post = async ({ json, audio }, signal) => {
  let res: Response;
  if (audio) {
    const fd = new FormData();
    fd.append("envelope", JSON.stringify(json));
    fd.append("audio", audio, "note.wav");
    res = await fetch("/api/v4/turn", { method: "POST", body: fd, signal });
  } else res = await fetch("/api/v4/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json), signal });
  const body = await res.json().catch(() => ({ error: "unreadable" }));
  return res.ok ? (body as TurnResponse) : { error: (body as { error?: string }).error ?? `http_${res.status}` };
};

let post: Post = defaultPost;
let seq = 0;
/** Tests replace the network with recorded replies. */
export function __setPost(p: Post | null) {
  post = p ?? defaultPost;
}

export interface Outcome {
  ok: boolean;
  label?: string;
  problem?: Problem | "stale" | "network";
  /** A shell control the tap asked for. */
  control?: "menu" | "edit" | "order" | "dismiss";
  taskId?: string;
  /** Lines this action added or changed, for the glow. */
  changed: string[];
}

/** What the active turn was built from, so a tap that answers one question keeps the others. Memory only. */
const inputs = new Map<string, Omit<ViewInput, "meal" | "turnId" | "newLineId">>();
const lineIdFor = (turnId: string) => (key: string) => `ln_${turnId.slice(-8)}_${key.slice(-24)}_${uuid().slice(0, 6)}`;

function writeTurn(turnId: string, input: Turn["input"], x: Omit<ViewInput, "meal" | "turnId" | "newLineId">, did: string[] = []): void {
  let m = getMeal();
  // What the turn changed so far, kept across its rewrites, so its folded line says what it did.
  const sofar = [...(m.turns.find((t) => t.turnId === turnId)?.did ?? []), ...did].slice(-12);
  const view = buildView({ ...x, meal: m, turnId, newLineId: lineIdFor(turnId) });
  for (const w of view.taskWrites) commit(opFor(w));
  m = getMeal();
  // Task bookkeeping changed what is visible: build once more against the meal as now written.
  const again = view.taskWrites.length ? buildView({ ...x, meal: m, turnId, newLineId: lineIdFor(turnId) }) : view;
  inputs.set(turnId, x);
  for (const k of [...inputs.keys()].slice(0, -20)) inputs.delete(k);
  commit(opFor(turnFor(again, turnId, input, sofar)));
}

const hash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

const changedLines = (before: Meal, after: Meal) =>
  after.lines.filter((l) => { const b = before.lines.find((x) => x.lineId === l.lineId); return !b || b.ver !== l.ver || b.qty !== l.qty; }).map((l) => l.lineId);

function commitOp(op: OpBody, opId: string): OpResult {
  const m = getMeal();
  const lineId = "lineId" in op && typeof op.lineId === "string" ? op.lineId : null;
  const ver = lineId ? m.lines.find((l) => l.lineId === lineId)?.ver : undefined;
  return commit(opFor(op, { opId, ...(ver !== undefined && (op.kind === "setQty" || op.kind === "remove" || op.kind === "replace") ? { expectedVer: ver } : {}), at: Date.now() }));
}

// ---------- language ----------

/** A typed or spoken turn. Resolves once the reply is in and committed (or shown as a question). */
export async function sendTurn(input: { text: string } | { audio: Blob }, opts: { signal?: AbortSignal; correctsTurnId?: string } = {}): Promise<{ turnId: string; response: TurnResponse | null; applied: number; held: number }> {
  const m = getMeal();
  const eventId = `evt_${uuid()}`;
  // The same id the route gives the turn's changes, so a folded turn can find what it did.
  const turnId = `turn_${eventId}`;
  const voice = "audio" in input;
  const envelope = {
    contractVersion: 1, eventId, mealId: m.mealId, baseRev: m.rev, seq: ++seq, menuVersion: MENU_VERSION, registryVersion: REGISTRY_VERSION, locale: "en",
    input: voice ? { audio: true } : { text: input.text }, context: compactContext(m), ...(opts.correctsTurnId ? { correctsTurnId: opts.correctsTurnId } : {}),
  };
  let r: TurnResponse | { error: string };
  try {
    r = await post({ json: envelope, ...(voice ? { audio: input.audio } : {}) }, opts.signal);
  } catch (e) {
    r = { error: (e as Error).name === "AbortError" ? "cancelled" : "network" };
  }
  const kind = voice ? "voice" : "text";
  const said = voice ? undefined : input.text;
  if ("error" in r) {
    if (r.error !== "cancelled") writeTurn(turnId, { kind, ...(said ? { text: said } : {}) }, { response: { status: "error", questions: [], intents: [], changes: [] } });
    return { turnId, response: null, applied: 0, held: 0 };
  }
  const text = said ?? r.transcript;
  if (r.status !== "ok") {
    writeTurn(turnId, { kind, ...(text ? { text } : {}) }, { response: r });
    return { turnId, response: r, applied: 0, held: 0 };
  }
  // Spoken changes, and any turn the coverage check held, wait for the table's "Looks right".
  if ((voice || r.hold) && r.changes.length) {
    writeTurn(turnId, { kind, ...(text ? { text } : {}) }, { response: r, heard: { changes: r.changes, transcript: r.transcript ?? text ?? "", source: voice ? "voice" : "text" } });
    return { turnId, response: r, applied: 0, held: r.changes.length };
  }
  const rb = rebase(r.changes, getMeal());
  let applied = 0;
  const conflicts: Change[] = rb.conflicts.map((c) => c.change);
  const done: string[] = [];
  for (const c of rb.apply) {
    const before = getMeal();
    const res = commit(opFor(c.op, { opId: `${eventId}:${c.id}`, ...(c.target?.ver !== undefined ? { expectedVer: c.target.ver } : {}), at: Date.now() }));
    if (res.ok) {
      applied++;
      done.push(...doneText(before, c.op));
    } else conflicts.push(c);
  }
  const kinds = rb.apply.map((c) => c.op.kind);
  const did = kinds.includes("stage") ? "added" : kinds.some((k) => k === "setQty" || k === "step" || k === "replace" || k === "remove") ? "changed" : kinds.includes("browse") ? "browsed" : applied ? "noted" : null;
  writeTurn(turnId, { kind, ...(text ? { text } : {}) }, { response: r, conflicts, did }, done);
  return { turnId, response: r, applied, held: 0 };
}

// ---------- taps ----------

/** A tap on @Do(actionId). Anything the screen sent besides the id is ignored. */
export function tap(actionId: string): Outcome {
  const before = getMeal();
  const t = activeTurn(before);
  const a: BoundAction | undefined = t?.actionMap[actionId];
  if (!t || !a) return { ok: false, problem: "stale", changed: [] };
  const x = inputs.get(t.turnId) ?? {};
  // Answering a question closes that question; the turn's other questions stay.
  const remaining = (qs: TurnResponse["questions"] = []) => qs.filter((q) => !actionId.startsWith(`q_${q.id.replace(/[^A-Za-z0-9_]/g, "_")}`));
  const rest = { ...x, response: x.response ? { ...x.response, questions: remaining(x.response.questions) } : x.response, heard: actionId.startsWith("q_heard") ? null : x.heard, explain: [], compare: null };
  switch (a.kind) {
    case "op":
    case "ops": {
      const ops = a.kind === "op" ? [a.op] : a.ops;
      let last: OpResult = { ok: false, problem: "invalid" };
      const done: string[] = [];
      for (let i = 0; i < ops.length; i++) {
        const now = getMeal();
        // One id per tap on this version of the turn: a double tap on the same screen is one write.
        last = commitOp(ops[i], `${t.turnId}:${actionId}:${hash(t.program ?? "")}${ops.length > 1 ? `:${i}` : ""}`);
        if (!last.ok) break;
        // A replayed tap changes nothing, so it adds nothing to what the turn did.
        if (getMeal().rev !== now.rev) done.push(...doneText(now, ops[i]));
      }
      const after = getMeal();
      if (!last.ok) return { ok: false, problem: last.problem, changed: [] };
      const kind = ops.at(-1)!.kind;
      const did = kind === "stage" ? "added" : kind === "replace" || kind === "setQty" || kind === "step" || kind === "remove" ? "changed" : kind === "browse" ? "browsed" : kind === "decline" ? "declined" : kind === "defer" ? "deferred" : null;
      writeTurn(t.turnId, t.input, { ...rest, did }, done);
      return { ok: true, label: last.label, changed: changedLines(before, after) };
    }
    case "intent": {
      if (a.intent === "explain" && a.dishIds?.length) {
        writeTurn(`turn_${uuid()}`, { kind: "tap" }, { explain: a.dishIds });
        return { ok: true, changed: [] };
      }
      if (a.intent === "compare" && a.taskId && a.dishIds?.length === 2) {
        writeTurn(`turn_${uuid()}`, { kind: "tap" }, { compare: { taskId: a.taskId, dishIds: a.dishIds } });
        return { ok: true, changed: [] };
      }
      return { ok: true, changed: [] };
    }
    case "decision":
      return { ok: true, changed: [] };
    case "shell":
      if (a.control === "dismiss") writeTurn(t.turnId, t.input, rest);
      return { ok: true, control: a.control, taskId: a.taskId, changed: [] };
  }
}

// ---------- the tray, the menu and the server view ----------

function refresh(did: ViewInput["did"]) {
  const t = activeTurn(getMeal());
  if (t) writeTurn(t.turnId, t.input, { ...(inputs.get(t.turnId) ?? {}), did });
  else writeTurn(`turn_${uuid()}`, { kind: "tap" }, { did });
}

function control(op: OpBody, opId: string, did: ViewInput["did"], expectedVer?: number): Outcome {
  const before = getMeal();
  const r = commit(opFor(op, { opId, at: Date.now(), ...(expectedVer !== undefined ? { expectedVer } : {}) }));
  if (!r.ok) return { ok: false, problem: r.problem, changed: [] };
  refresh(did);
  return { ok: true, label: r.label, changed: changedLines(before, getMeal()) };
}

/** A stepper tap. Two deliberate taps count twice: each has its own op id. */
export const step = (lineId: string, delta: number) => control({ kind: "step", lineId, delta }, `step_${uuid()}`, "changed");
export const removeLine = (lineId: string) => control({ kind: "remove", lineId }, `remove_${uuid()}`, "changed", getMeal().lines.find((l) => l.lineId === lineId)?.ver);
export const undo = () => control({ kind: "undo" }, `undo_${uuid()}`, "undid");

/** Adds a dish from the menu sheet for the given groups (the table when none). */
export function addFromMenu(dishId: string, audienceIds: string[] = []): Outcome {
  const m = getMeal();
  const roundId = m.rounds.filter((r) => r.channel === "draft").at(-1)?.roundId ?? `round_${m.rounds.length + 1}`;
  return control({ kind: "stage", roundId, lines: [{ lineId: `ln_${uuid()}`, dishId, qty: 1, audienceIds, prep: null, note: null }], source: { kind: "guest" } }, `menu_${uuid()}`, "added");
}

/** The proposal's revision: the same proposed lines at the same versions give the same save id. */
export function saveId(m: Meal, roundId: string): string {
  const ls = m.lines.filter((l) => l.roundId === roundId && l.status === "proposed").map((l) => `${l.lineId}@${l.ver}`).sort().join(",");
  return `save_${roundId}_${hash(ls)}`;
}

/** Send, step two: save the round (one fixed op id per proposal revision), then show it to the server. */
export function send(roundId: string): Outcome {
  const before = getMeal();
  const s = commit(opFor({ kind: "saveRound", roundId }, { opId: saveId(before, roundId), at: Date.now() }));
  if (!s.ok) return { ok: false, problem: s.problem, changed: [] };
  const shown = commit(opFor({ kind: "showServer", roundId }, { opId: `show_${roundId}`, at: Date.now() }));
  refresh("saved");
  return { ok: shown.ok, label: shown.ok ? "Shown to your server" : s.label, changed: changedLines(before, getMeal()) };
}

/** Only the server-facing view calls these. */
export const serverConfirm = (roundId: string) => control({ kind: "serverConfirm", roundId, by: "server-view", at: Date.now() }, `confirm_${roundId}`, "saved");
export const releaseHold = (holdId: string) => control({ kind: "releaseHold", holdId, by: "server-view", at: Date.now() }, `release_${holdId}`, null);

/** Opens the first turn of a visit. */
export function welcome() {
  if (!activeTurn(getMeal())) writeTurn(`turn_${uuid()}`, { kind: "tap" }, {});
}
