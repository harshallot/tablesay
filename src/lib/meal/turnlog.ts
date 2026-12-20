// The turn feed's record: one active turn holds a live program; the rest are folded and render a one-line
// summary from the meal as it is now. The meal keeps the last 20 turns; anything older collapses into the
// pinned "Earlier in this order" summary, also read from state.
import { compose } from "./openui/compose";
import { validateProgram } from "./openui/validate";
import type { View } from "./openui/brief";
import { DISH_BY_ID } from "../../data/menu";
import type { Meal, OpBody, Turn } from "./types";

/** The turn op for a view: the composer's program, checked like any other before it can be shown. */
export function turnFor(view: View, turnId: string, input: Turn["input"], did: string[] = [], composer: Turn["composer"] = "composer"): Extract<OpBody, { kind: "turn" }> {
  const program = compose(view.brief);
  const checked = validateProgram(program, view.brief);
  // The composer's program always passes; if it ever didn't, the turn shows its line and facts only.
  return {
    kind: "turn",
    turn: { turnId, input, focus: view.brief.focus, program: checked.ok ? checked.program : null, actionMap: view.actionMap, status: "active", generated: "composer", composer, facts: view.facts, ...(did.length ? { did } : {}) },
  };
}

export const activeTurn = (m: Meal) => m.turns.filter((t) => t.status === "active").at(-1) ?? null;

/** "Earlier in this order": saved and sent rounds, read from the meal. Empty while there's nothing earlier. */
export function pinnedSummary(m: Meal): string | null {
  const done = m.rounds.filter((r) => r.channel !== "draft" || m.lines.some((l) => l.roundId === r.roundId && l.status === "saved"));
  if (!done.length) return null;
  return done
    .map((r) => {
      const ls = m.lines.filter((l) => l.roundId === r.roundId && l.status !== "proposed");
      const what = ls.length ? ls.slice(0, 3).map((l) => `${l.qty} × ${DISH_BY_ID[l.dishId]?.name ?? "a dish"}`).join(", ") + (ls.length > 3 ? ` and ${ls.length - 3} more` : "") : "nothing yet";
      const state = r.channel === "confirmed" ? "confirmed by your server" : r.channel === "shown" ? "with your server" : "saved";
      return `${r.title} (${state}): ${what}`;
    })
    .join(" · ");
}
