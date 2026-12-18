// What the home screen invites the table to do next, from the draft and how long the table has been away.
// Adapted from the handoff's interaction contract. Pure: the caller passes the time, so a fake clock tests it.
// Time only changes the wording of the invitation. It never means that food was served, that a waiter came,
// that an order was sent or that a course is over, and nothing here adds, removes or hides anything.
import { DISH_BY_ID } from "../data/menu";
import type { TableState } from "./table";

export type HomeHint =
  | "welcome" // nothing on this phone for this table yet
  | "resume" // carry on where they were, no new prompt
  | "offer-mains" // "Ready for mains?"
  | "offer-dessert" // "Something sweet?"
  | "review" // mains in, dessert declined: go back to the order
  | "offer-relevant-top-up" // a genuine gap only (bread or rice), never a general upsell
  | "confirm-continuation" // "Same meal or a new table?"
  | "resolve-restriction" // something saved needs a decision first
  | "follow-request" // the table asked for something explicit
  | "resume-task" // a decision was left open
  | "open-correct-table";

export type MealStage = "starters" | "mains" | "dessert" | "other";

export interface ReturnContext {
  readonly differentTable: boolean;
  readonly hasSession: boolean;
  readonly elapsedMinutes?: number;
  readonly hold: boolean;
  readonly explicitTask: boolean;
  readonly unfinished: boolean;
  readonly lastRound?: MealStage;
  readonly declinedDessert: boolean;
  readonly usefulGap: boolean;
}

/** Minutes before each invitation changes. Tunable; the brief calls these starting hypotheses. */
export const RETURN_MINUTES = { resume: 5, mains: 10, dessert: 15, stale: 240 } as const;

export function homeHint(s: ReturnContext): HomeHint {
  if (s.differentTable) return "open-correct-table";
  const elapsed = s.elapsedMinutes;
  const valid = typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0;
  if (s.hasSession && valid && elapsed >= RETURN_MINUTES.stale) return "confirm-continuation";
  if (s.hold) return "resolve-restriction";
  if (s.explicitTask) return "follow-request";
  if (s.unfinished) return "resume-task";
  if (!s.hasSession) return "welcome";
  if (!valid || elapsed < RETURN_MINUTES.resume) return "resume";
  if (s.lastRound === "starters" && elapsed >= RETURN_MINUTES.mains) return "offer-mains";
  if (s.lastRound === "mains") {
    if (elapsed >= RETURN_MINUTES.dessert) return s.declinedDessert ? "review" : "offer-dessert";
    if (s.usefulGap) return "offer-relevant-top-up";
  }
  return "resume";
}

const STAGE: Partial<Record<string, MealStage>> = { starter: "starters", snack: "starters", main: "mains", bread: "mains", side: "mains", dessert: "dessert" };

/** The furthest course the draft holds. A dessert line means dessert, even with starters still in the draft. */
export function draftStage(s: Pick<TableState, "lines">): MealStage | undefined {
  let best: MealStage | undefined;
  const rank = { starters: 1, mains: 2, dessert: 3, other: 0 } as const;
  for (const l of s.lines) {
    const st = STAGE[DISH_BY_ID[l.dishId]?.course ?? ""] ?? "other";
    if (!best || rank[st] > rank[best]) best = st;
  }
  return best;
}

/** Builds the context from the saved table. `nowMs` comes from the caller, never read while rendering. */
export function returnContext(s: TableState, nowMs: number, extra: Partial<ReturnContext> = {}): ReturnContext {
  const hasSession = s.lines.length > 0 || s.bar.length > 0 || s.rounds.length > 0;
  const elapsedMinutes = s.lastActionAt === null ? undefined : (nowMs - s.lastActionAt) / 60000;
  return {
    differentTable: false,
    hasSession,
    elapsedMinutes,
    hold: s.review.length > 0,
    explicitTask: false,
    unfinished: false,
    lastRound: draftStage(s),
    declinedDessert: s.declined.includes("dessert"),
    usefulGap: false,
    ...extra,
  };
}
