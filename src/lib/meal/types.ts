// The V4 meal record (schema v3). One meal per visit, kept on this phone. Models never write it: they propose
// changes, and the dispatcher commits them through `reduce` after re-checking them against the current meal.
// Field names follow the plan's Contracts section. Refinements are recorded in docs/v4/LOG.md.
import type { Question } from "./turn/serve";

/** Integer paise. Catalogue rupees are converted once, at the catalogue boundary (money.ts toPaise). */
export type Paise = number;

/** Where a fact came from. A model's word is never enough to loosen a restriction or release a hold. */
export interface Source {
  kind: "guest" | "model" | "host" | "server-view" | "migration";
  turnId?: string;
  /** The guest's own words the fact rests on, when there are any. Never shown as model prose. */
  evidence?: string;
}

export type Rule = "veg" | "jain" | "vegan" | "nonveg_ok" | "kids";

export interface Audience {
  id: string;
  count: number | null;
  /** Labels come from i18n, never stored. */
  label?: never;
  relation: { kind: "root" } | { kind: "partition"; of: string } | { kind: "subset" | "intersection"; of: string[] };
  rules: Rule[];
  source: Source;
}

export type ConstraintSubject = { audienceId: string } | { lineId: string } | "meal" | { roundId: string };
export interface Constraint {
  id: string;
  subject: ConstraintSubject;
  type: "diet" | "allergy" | "heat" | "budget" | "exclude";
  /**
   * diet: a Rule ("veg" | "jain" | "vegan"); allergy: an allergen name ("peanut"); heat: the most heat allowed
   * ("none" | "mild" | "medium" | "hot"); budget: a Paise cap; exclude: { dishId } or { ingredient }.
   */
  value: unknown;
  strength: "restriction" | "preference";
  confirmed: boolean;
  source: Source;
}

export interface Task {
  id: string;
  audienceIds: string[];
  purpose: "suggest" | "compare" | "explain";
  course: string | null;
  prefs: Record<string, unknown>;
  status: "open" | "clarify" | "fulfilled" | "deferred" | "declined";
  shown: string[];
  rejected: string[];
  page: number;
  pendingQuestionId?: string;
  /** The dishes on screen for this task and the page they were picked for, so a recompose shows the same ones. */
  visible?: { page: number; ids: string[] };
}

export interface Line {
  lineId: string;
  roundId: string;
  audienceIds: string[];
  dishId: string;
  prep: "vegan" | null;
  qty: number;
  pricePaise: Paise;
  note: string | null;
  status: "proposed" | "saved" | "held";
  /** Why a line is held. "review": its audience wasn't clear (a migrated line), so a guest has to place it. */
  heldReason?: "review" | "conflict";
  ver: number;
  source: Source;
  replaces?: string;
}

export interface Round {
  roundId: string;
  title: string;
  channel: "draft" | "shown" | "confirmed";
  confirmedAt?: number;
  history: { at: number; opId: string }[];
}

export type ViewIntent = "compare" | "explain" | "answer" | "clarify" | "review" | "help";

/** What a tap on @Do(actionId) means. Taps never carry prices, totals, audiences or status from the screen. */
export type BoundAction =
  | { kind: "op"; op: OpBody; label?: string }
  /** Several writes from one tap, in order (a new group, then the dish for it). Each is its own guarded write. */
  | { kind: "ops"; ops: OpBody[]; label?: string }
  | { kind: "intent"; intent: "focus"; taskId: string; label: string }
  | { kind: "intent"; intent: "focusQuestion"; questionId: string; label: string }
  | { kind: "intent"; intent: ViewIntent; taskId?: string; dishIds?: string[]; label?: string }
  | { kind: "decision"; taskId: string; text: string }
  /** A shell control: no write, the shell opens or changes something on screen. */
  | { kind: "shell"; control: "menu" | "edit" | "order" | "dismiss"; taskId?: string; label?: string };

export interface Turn {
  turnId: string;
  input: { kind: "text" | "voice" | "tap"; text?: string };
  program: string | null;
  /** Which request was expanded when this screen was saved. */
  focus?: string | null;
  actionMap: Record<string, BoundAction>;
  status: "active" | "folded";
  generated: "model" | "composer";
  /** Original Stage B outcome, retained across local taps. Absent on legacy turns and single-arm model screens. */
  composer?: "b" | "composer" | "b_rejected" | "b_timeout";
  /** Host-written facts the turn's components read by id: question prompts, notes, what was heard. Never model text. */
  facts?: Record<string, TurnFact>;
  /** What this turn changed, in host words, written by the dispatcher as each change commits. "group" marks a noted group. */
  did?: string[];
}

export type QuestionComponent = "ChoiceChips" | "PartySize" | "SpiceLevel" | "BudgetPicker";
export type Answer = { turnId: string; component: QuestionComponent; summary: string };

export type TurnFact =
  | { kind: "interrupt"; taskId: string }
  | { kind: "added"; taskId: string; lineId: string }
  /** A task-less compare the guest asked for by speech or typing: the host's Best-match verdict (-1 for none) and the turn's prefs it scored against. */
  | { kind: "compare"; dishIds: string[]; best: number; prefs?: { taste?: string; ingredient?: string } }
  /** The guest asked about a dish that is not on the menu: their phrase and the closest real alternatives shown. */
  | { kind: "notOnMenu"; phrase: string; dishIds: string[]; why: string[] }
  | { kind: "question"; prompt: string; state?: string; selected?: string[]; confirm?: string; mode?: "head" | "table"; adults?: number; kids?: number }
  | { kind: "note"; text: string }
  | { kind: "heard"; transcript: string; items: string[]; source: "voice" | "text" };

export interface Hold {
  id: string;
  scope: { audienceIds: string[] } | "table";
  reason: "allergy" | "conflict";
  /** The constraint that raised it, so a hold can be traced to what the guest said. */
  constraintId?: string;
  releasedAt?: number;
  releasedBy?: "server-view";
}

// ---------- operations ----------

// An in-memory marker after the staff POST succeeds. A JSON action (including a saved
// action map or a model reply) cannot carry it. No credential belongs on a meal op.
export const STAFF_APPROVED = Symbol("staff-approved");

export interface StageLine {
  lineId: string;
  dishId: string;
  qty: number;
  audienceIds: string[];
  prep?: "vegan" | null;
  note?: string | null;
}

export type TaskOp =
  | { kind: "openTask"; task: Task }
  | { kind: "decline"; taskId: string }
  | { kind: "defer"; taskId: string }
  /** "Show me others" ("different") or "neither": the next page, with the named dishes turned down. Lines stay. */
  | { kind: "browse"; taskId: string; reject: string[] };

/** The writes. View intents (compare, explain, answer, clarify, review, help) never come here. */
export type OpBody = {
  /** One confirmation may also start or update suggestion tasks. One inverse covers the whole answer. */
  answer?: Answer;
  taskOps?: TaskOp[];
  /** Resolve these questions only if the write succeeds, in the same undo step. */
  resolves?: string[];
} & (
  | { kind: "party"; total: number | null; kids?: number; source: Source; followUp?: PendingQuestion }
  | { kind: "audience"; audience: Audience }
  | { kind: "constraint"; constraint: Constraint; remove?: boolean }
  | { kind: "stage"; roundId: string; roundTitle?: string; lines: StageLine[]; source: Source; confirmedQty?: boolean; fulfils?: string }
  | { kind: "setQty"; lineId: string; qty: number; confirmedQty?: boolean }
  | { kind: "step"; lineId: string; delta: number }
  | { kind: "remove"; lineId: string }
  | { kind: "replace"; lineId: string; with: StageLine; source: Source }
  | { kind: "editQuestion"; question: Question }
  | TaskOp
  | { kind: "askPending"; question: PendingQuestion }
  | { kind: "resolvePending"; id: string }
  /** Display bookkeeping only. Switching focus must not consume the guest's next Undo. */
  | { kind: "showTask"; taskId: string; page: number; ids: string[] }
  | { kind: "updatePrefs"; taskId: string; prefs: { taste?: string; ingredient?: string } }
  | { kind: "saveRound"; roundId: string }
  | { kind: "showServer"; roundId: string }
  | { kind: "serverConfirm"; roundId: string; by: typeof STAFF_APPROVED; reviewedStamp: string; at: number }
  | { kind: "releaseHold"; holdId: string; by: typeof STAFF_APPROVED; reviewedStamp: string; at: number }
  | { kind: "undo"; roundId?: string; answerId?: string }
  | { kind: "restore"; entries: RestoreEntry[] }
  /** Appends a turn (or replaces one with the same id) and folds the others. Keeps the last 20. Not undoable. */
  | { kind: "turn"; turn: Turn }
);

/** Every op carries its id, the meal it was made for and the revision it was made against. */
export type Op = OpBody & {
  opId: string;
  mealId: string;
  baseRev: number;
  /** For absolute edits (setQty, remove, replace): the line version the edit was made against. */
  expectedVer?: number;
  /** When the guest acted (ms). Only kept in round history; reduce never reads the clock itself. */
  at?: number;
};

/**
 * An inverse. Each entry puts one entity back as it was (`before`, or removes it when `before` is null), but only
 * while it still looks as this op left it (`after`). Anything changed since is a conflict, never overwritten.
 */
export type RestoreEntry =
  | { kind: "line"; id: string; before: Line | null; after: Line | null }
  | { kind: "round"; id: string; before: Round | null; after: Round | null }
  | { kind: "pending"; id: string; before: PendingQuestion | null; after: PendingQuestion | null }
  | { kind: "task"; id: string; before: Task | null; after: Task | null }
  | { kind: "audience"; id: string; before: Audience | null; after: Audience | null }
  | { kind: "constraint"; id: string; before: Constraint | null; after: Constraint | null }
  | { kind: "hold"; id: string; before: Hold | null; after: Hold | null }
  | { kind: "party"; id: "party"; before: Meal["party"]; after: Meal["party"] };

export type Problem =
  | "unknown_dish" | "unavailable" | "alcohol" | "diet" | "allergy" | "heat" | "excluded" | "budget" | "price"
  | "qty" | "confirm_qty" | "missing" | "stale" | "conflict" | "held" | "not_server_view" | "needs_confirmation"
  | "nothing_to_undo" | "invalid" | "duplicate_payload" | "wrong_meal" | "storage";

export type OpResult = { ok: true; label: string } | { ok: false; problem: Problem; detail?: string };

export interface PendingQuestion {
  id: string;
  kind: Question["kind"];
  payload: Question;
  askedTurnId: string;
  createdAt: number;
}

export interface Meal {
  v: 3;
  mealId: string;
  table: string;
  rev: number;
  stamp: string;
  menuVersion: string;
  registryVersion: string;
  locale: "en";
  party: { total: number | null; source: Source };
  audiences: Audience[];
  constraints: Constraint[];
  tasks: Task[];
  pending: PendingQuestion[];
  lines: Line[];
  rounds: Round[];
  turns: Turn[];
  holds: Hold[];
  /** Declined task or offer kinds, kept for the visit. */
  declined: string[];
  /** The last 300 ops: a replay with the same id returns the stored result; a different payload is a conflict. */
  ops: Record<string, { hash: string; result: OpResult }>;
  /** The last 30 inverses, persisted, so Undo works after a reload. */
  undo: { opId: string; inverse: Op; label: string; roundId?: string; answer?: Answer }[];
  /** Plates of an imported Preview 2 line the table said it had already ordered with the server, by lineId. */
  placedCounts?: Record<string, number>;
}
