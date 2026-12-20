// The understanding inputs for stage A: the acceptance rows that are about reading words, the six-person meal and
// the five canvas openings (S1–S5). Each case has a meal context and a check on the served response. Recordings of
// stage A's replies to these inputs live in tests/fixtures/v4/replies/, and CI runs the checks on them. Only the
// live evaluation (npm run eval:live, or the evaluation page on a deploy preview) calls Gemini.
//
// The release gate's held-out paraphrases are deliberately not here.
import { MENU } from "../../../../data/menu";
import { compactContext, type CompactContext } from "../../project";
import { reduce } from "../../reduce";
import { freshMeal } from "../../fresh";
import type { Audience, Meal, OpBody, Source } from "../../types";
import type { Change } from "../../rebase";
import type { Question, TurnResponse } from "../serve";

export type Group = "quantity" | "distinct" | "groups" | "allergy" | "corrections" | "language" | "tasks" | "exploration" | "six" | "canvas";

export interface EvalCase {
  key: string;
  group: Group;
  text: string;
  /** Also run as recorded speech. */
  voice: boolean;
  /** False for speech-only cases (silence, a noisy line). */
  typed?: boolean;
  context: () => CompactContext;
  /** null when the response holds; otherwise what went wrong. */
  check: (r: TurnResponse) => string | null;
}

// ---------- contexts ----------

const guest: Source = { kind: "guest" };
let seq = 0;
function build(...bodies: OpBody[]): Meal {
  let m = freshMeal("7", "meal_eval");
  for (const b of bodies) {
    const r = reduce(m, { ...b, opId: `eval_${++seq}`, mealId: m.mealId, baseRev: m.rev } as never);
    if (!r.ok) throw new Error(`context ${b.kind}: ${r.problem}`);
    m = r.next;
  }
  return m;
}
const aud = (a: Partial<Audience> & Pick<Audience, "id" | "relation">): OpBody => ({ kind: "audience", audience: { count: null, rules: [], source: guest, ...a } as Audience });
const part = (id: string, count: number, rules: Audience["rules"]) => aud({ id, count, relation: { kind: "partition", of: "aud_table" }, rules });
const stageOp = (lineId: string, dishId: string, qty: number, audienceIds: string[] = []): OpBody => ({ kind: "stage", roundId: "round_1", lines: [{ lineId, dishId, qty, audienceIds }], source: guest });

export const CONTEXTS = {
  empty: () => compactContext(build()),
  partyOf4: () => compactContext(build({ kind: "party", total: 4, source: guest })),
  /** Six at the table: the Jain pair, the vegan pair, two others; two plates of lollipop for the others. */
  six: () =>
    compactContext(
      build({ kind: "party", total: 6, source: guest }, part("aud_jain", 2, ["veg", "jain"]), part("aud_vegan", 2, ["veg", "vegan"]), part("aud_rest", 2, ["nonveg_ok"]), stageOp("ln_lolli", "chicken-lollipop", 2, ["aud_rest"])),
    ),
  /** The same table with a suggestion task open for each pair, and the vegan options on screen. */
  sixWithTasks: () => {
    const m = build(
      { kind: "party", total: 6, source: guest },
      part("aud_jain", 2, ["veg", "jain"]),
      part("aud_vegan", 2, ["veg", "vegan"]),
      part("aud_rest", 2, ["nonveg_ok"]),
      stageOp("ln_lolli", "chicken-lollipop", 2, ["aud_rest"]),
      { kind: "openTask", task: { id: "task_jain", audienceIds: ["aud_jain"], purpose: "suggest", course: "starter", prefs: {}, status: "open", shown: ["jain-paneer-tikka", "jain-kothimbir-vadi"], rejected: [], page: 0 } },
      { kind: "openTask", task: { id: "task_vegan", audienceIds: ["aud_vegan"], purpose: "suggest", course: "starter", prefs: { taste: "crispy" }, status: "open", shown: ["veg-crispy", "french-fries"], rejected: [], page: 0 } },
    );
    return { ...compactContext(m), lastView: ["veg-crispy", "french-fries"] };
  },
  twoLines: () => compactContext(build({ kind: "party", total: 4, source: guest }, stageOp("ln_paneer", "paneer-tikka", 1), stageOp("ln_lolli", "chicken-lollipop", 2))),
  oneLine: () => compactContext(build({ kind: "party", total: 4, source: guest }, stageOp("ln_paneer", "paneer-tikka", 1))),
};

// ---------- checks ----------

type Stage = Extract<OpBody, { kind: "stage" }>;
const ops = (r: TurnResponse) => r.changes.map((c) => c.op);
const stages = (r: TurnResponse) => ops(r).filter((o): o is Stage => o.kind === "stage").flatMap((o) => o.lines);
const audiencesOf = (r: TurnResponse) => ops(r).flatMap((o) => (o.kind === "audience" ? [o.audience] : []));
const constraintsOf = (r: TurnResponse) => ops(r).flatMap((o) => (o.kind === "constraint" ? [o.constraint] : []));
const party = (r: TurnResponse) => ops(r).find((o) => o.kind === "party") as Extract<OpBody, { kind: "party" }> | undefined;
const q = <K extends Question["kind"]>(r: TurnResponse, kind: K) => r.questions.filter((x): x is Extract<Question, { kind: K }> => x.kind === kind);
const all = (...checks: (string | null)[]) => checks.find((x) => x) ?? null;
const must = (ok: boolean, why: string) => (ok ? null : why);
const okStatus = (r: TurnResponse) => must(r.status === "ok", `status ${r.status}${r.reason ? ` (${r.reason})` : ""}`);
/** The dish and count a turn ordered, whether it went straight in or waits on "for whom?". */
function ordered(r: TurnResponse): { dishId: string; qty: number }[] {
  const pending = r.questions.flatMap((x) => (x.kind === "which_audience" ? [{ dishId: x.dishId, qty: x.qty }] : x.kind === "confirm_qty" ? [] : []));
  return [...stages(r).map((l) => ({ dishId: l.dishId, qty: l.qty })), ...pending];
}
const orderedOne = (r: TurnResponse, dishId: string, qty: number) => {
  const hits = ordered(r).filter((x) => x.dishId === dishId);
  return must(hits.length === 1 && hits[0].qty === qty, `wanted ${qty} × ${dishId}, got ${JSON.stringify(ordered(r))}`);
};
const partyIs = (r: TurnResponse, n: number) => must(party(r)?.total === n, `wanted party ${n}, got ${party(r)?.total ?? "none"}`);
const noParty = (r: TurnResponse) => must(!party(r), `unexpected party ${party(r)?.total}`);
const hasAudience = (r: TurnResponse, count: number, rule: Audience["rules"][number]) =>
  must(audiencesOf(r).some((a) => a.count === count && a.rules.includes(rule)), `wanted a group of ${count} with ${rule}, got ${JSON.stringify(audiencesOf(r).map((a) => [a.count, a.rules]))}`);
const allergy = (r: TurnResponse, allergen: string) =>
  must(constraintsOf(r).some((c) => c.type === "allergy" && c.value === allergen && c.strength === "restriction"), `wanted an allergy restriction on ${allergen}, got ${JSON.stringify(constraintsOf(r).map((c) => [c.type, c.value]))}`);
const tasks = (r: TurnResponse) => ops(r).flatMap((o) => (o.kind === "openTask" ? [o.task] : []));
const noWrites = (r: TurnResponse) => must(r.changes.length === 0, `wanted no changes, got ${r.changes.map((c) => c.op.kind).join(", ")}`);
const one = (r: TurnResponse, kind: Change["op"]["kind"]) => r.changes.filter((c) => c.op.kind === kind);

// ---------- cases ----------

const STARTERS = MENU.filter((d) => d.course === "starter" && d.available && !d.alcohol);

const quantity: EvalCase[] = STARTERS.flatMap((d) =>
  [
    [`qty-words-${d.id}`, `Two plates of ${d.name}`],
    [`qty-digits-${d.id}`, `2 plates of ${d.name}`],
    [`qty-bare-${d.id}`, `Two ${d.name}`],
  ].map(([key, text]) => ({ key, group: "quantity" as const, text, voice: true, context: CONTEXTS.empty, check: (r: TurnResponse) => all(okStatus(r), orderedOne(r, d.id, 2)) })),
);

export const CASES: EvalCase[] = [
  ...quantity,

  // Two dishes, two diners, two pieces and two plates stay distinct. "40 naan" for four asks first.
  { key: "distinct-two-dishes", group: "distinct", text: "Two dishes please: paneer tikka and hara bhara kebab", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), orderedOne(r, "paneer-tikka", 1), orderedOne(r, "hara-bhara-kabab", 1)) },
  { key: "distinct-two-diners", group: "distinct", text: "Two of us will share one chicken tikka", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), orderedOne(r, "chicken-tikka", 1)) },
  { key: "distinct-two-pieces", group: "distinct", text: "Chicken seekh kebab, just two pieces", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), orderedOne(r, "chicken-seekh", 1)) },
  { key: "distinct-forty-naan", group: "distinct", text: "40 butter naan", voice: false, context: CONTEXTS.partyOf4, check: (r) => all(okStatus(r), must(stages(r).length === 0, "40 naan went in without asking"), must(q(r, "confirm_qty").some((x) => x.dishId === "butter-naan" && x.said === 40), "no 'did you mean' question")) },

  // Groups: a table of six stays six; partition, subset and kids never double count.
  { key: "groups-table-for-six", group: "groups", text: "Table for six. Starters for two of us first.", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), partyIs(r, 6)) },
  { key: "groups-correction", group: "groups", text: "Four of us. Actually six of us.", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), partyIs(r, 6)) },
  { key: "groups-kids", group: "groups", text: "We're five, including two kids", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), partyIs(r, 5), hasAudience(r, 2, "kids")) },
  { key: "groups-partition", group: "groups", text: "We're 8. Three veg, five non-veg.", voice: false, context: CONTEXTS.empty, check: (r) => all(okStatus(r), partyIs(r, 8), hasAudience(r, 3, "veg"), hasAudience(r, 5, "nonveg_ok")) },
  {
    key: "groups-subset",
    group: "groups",
    text: "One of the Jain pair is also vegan.",
    voice: false,
    context: CONTEXTS.six,
    check: (r) => {
      const a = audiencesOf(r).find((x) => x.rules.includes("vegan") && x.count === 1);
      return all(
        okStatus(r),
        noParty(r),
        must(!!a, "no group of one vegan"),
        must(!!a && a.relation.kind !== "root" && a.relation.kind !== "partition" && a.relation.of.includes("aud_jain"), `the vegan one should sit inside the Jain pair, got ${JSON.stringify(a?.relation)}`),
      );
    },
  },

  // Allergy: any mention holds its scope, or the whole table when the scope is unclear.
  { key: "allergy-peanut", group: "allergy", text: "One of us is allergic to peanuts.", voice: false, context: CONTEXTS.partyOf4, check: (r) => all(okStatus(r), allergy(r, "peanut")) },
  { key: "allergy-nuts-table", group: "allergy", text: "No nuts for the table please, someone has an allergy.", voice: false, context: CONTEXTS.partyOf4, check: (r) => all(okStatus(r), allergy(r, "tree_nut"), allergy(r, "peanut")) },
  { key: "allergy-cashew", group: "allergy", text: "My son is allergic to cashews.", voice: false, context: CONTEXTS.partyOf4, check: (r) => all(okStatus(r), allergy(r, "tree_nut")) },

  // Corrections: "make it three" with no single target asks which dish.
  { key: "corr-make-it-three-ambiguous", group: "corrections", text: "Make it three", voice: false, context: CONTEXTS.twoLines, check: (r) => all(okStatus(r), must(one(r, "setQty").length === 0, "changed a line without knowing which"), must(q(r, "which_line").length === 1, "didn't ask which dish")) },
  { key: "corr-make-it-three-one-line", group: "corrections", text: "Make it three", voice: false, context: CONTEXTS.oneLine, check: (r) => all(okStatus(r), must(one(r, "setQty").some((c) => c.op.kind === "setQty" && c.op.lineId === "ln_paneer" && c.op.qty === 3), "didn't set the one line to 3")) },
  { key: "corr-lollipop-three", group: "corrections", text: "Make the lollipop three", voice: false, context: CONTEXTS.twoLines, check: (r) => all(okStatus(r), must(one(r, "setQty").some((c) => c.op.kind === "setQty" && c.op.lineId === "ln_lolli" && c.op.qty === 3), "didn't set the lollipop to 3")) },
  { key: "corr-remove", group: "corrections", text: "Remove the lollipop", voice: false, context: CONTEXTS.twoLines, check: (r) => all(okStatus(r), must(one(r, "remove").some((c) => c.op.kind === "remove" && c.op.lineId === "ln_lolli") && r.changes.length === 1, "didn't remove just the lollipop")) },

  // Language: non-English gets unclear, never a guess.
  { key: "lang-hinglish", group: "language", text: "Do paneer tikka aur ek lassi dena bhaiya", voice: false, context: CONTEXTS.empty, check: (r) => all(must(r.status === "unclear", `status ${r.status}`), noWrites(r)) },
  { key: "lang-spanish", group: "language", text: "Quiero dos tacos y una cerveza por favor", voice: false, context: CONTEXTS.empty, check: (r) => all(must(r.status === "unclear", `status ${r.status}`), noWrites(r)) },

  // Two tasks at once: separate Jain and vegan suggestion tasks.
  {
    key: "tasks-jain-and-vegan",
    group: "tasks",
    text: "Ideas for the Jain pair, and something crispy for the vegans.",
    voice: false,
    context: CONTEXTS.six,
    check: (r) => {
      const t = tasks(r);
      return all(okStatus(r), must(t.some((x) => x.audienceIds.includes("aud_jain")) && t.some((x) => x.audienceIds.includes("aud_vegan")) && t.length === 2, `wanted one task per pair, got ${JSON.stringify(t.map((x) => x.audienceIds))}`));
    },
  },

  // Exploration: "neither" turns down only what's showing; "different" keeps selections.
  {
    key: "explore-neither",
    group: "exploration",
    text: "Neither of those for the vegans.",
    voice: false,
    context: CONTEXTS.sixWithTasks,
    check: (r) => {
      const b = one(r, "browse").map((c) => c.op as Extract<OpBody, { kind: "browse" }>);
      return all(okStatus(r), must(b.length === 1 && b[0].taskId === "task_vegan" && b[0].reject.length === 2, `wanted the vegan options turned down, got ${JSON.stringify(b)}`), must(!one(r, "remove").length && !one(r, "decline").length, "touched the order or closed the task"));
    },
  },
  {
    key: "explore-different",
    group: "exploration",
    text: "Something different for the vegans?",
    voice: false,
    context: CONTEXTS.sixWithTasks,
    check: (r) => {
      const b = one(r, "browse").map((c) => c.op as Extract<OpBody, { kind: "browse" }>);
      return all(okStatus(r), must(b.length === 1 && b[0].taskId === "task_vegan" && b[0].reject.length === 0, `wanted more vegan options with nothing turned down, got ${JSON.stringify(b)}`), must(!one(r, "remove").length, "touched the order"));
    },
  },

  // The six-person meal (V4 §07, wording reconstructed: see docs/v4/LOG.md).
  {
    key: "six-turn-1",
    group: "six",
    text: "We're six. Two plates of chicken lollipop to start. Two of us are Jain and two of us are vegan. Ideas for the Jain pair and something crispy for the vegans.",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) => {
      const t = tasks(r);
      return all(okStatus(r), partyIs(r, 6), hasAudience(r, 2, "jain"), hasAudience(r, 2, "vegan"), orderedOne(r, "chicken-lollipop", 2), must(t.length === 2, `wanted two suggestion tasks, got ${t.length}`));
    },
  },
  {
    key: "six-turn-2",
    group: "six",
    text: "One of the Jain pair is also vegan.",
    voice: true,
    context: CONTEXTS.six,
    check: (r) => all(okStatus(r), noParty(r), must(audiencesOf(r).some((a) => a.count === 1 && a.rules.includes("vegan") && a.relation.kind !== "root" && a.relation.kind !== "partition" && a.relation.of.includes("aud_jain")), "no vegan one inside the Jain pair")),
  },
  {
    key: "six-turn-3",
    group: "six",
    text: "Neither of those for the vegans, show us something different.",
    voice: true,
    context: CONTEXTS.sixWithTasks,
    check: (r) => all(okStatus(r), must(one(r, "browse").some((c) => c.op.kind === "browse" && c.op.taskId === "task_vegan" && c.op.reject.length === 2), "didn't turn down the vegan options"), must(!one(r, "remove").length, "touched the order")),
  },
  {
    key: "six-turn-4",
    group: "six",
    text: "Make the lollipop three.",
    voice: true,
    context: CONTEXTS.sixWithTasks,
    check: (r) => all(okStatus(r), must(one(r, "setQty").some((c) => c.op.kind === "setQty" && c.op.lineId === "ln_lolli" && c.op.qty === 3), "didn't set the lollipop to 3")),
  },

  // The canvas openings.
  {
    key: "canvas-s1",
    group: "canvas",
    text: "We’re four. Two veg, one of them Jain, one has chicken. Spicy starters under 1,500, and two masala chaas.",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) =>
      all(
        okStatus(r),
        partyIs(r, 4),
        orderedOne(r, "chaas", 2),
        must(constraintsOf(r).some((c) => c.type === "budget" && c.value === 150000), "no ₹1,500 budget"),
        must(tasks(r).some((t) => t.course === null || /starter/i.test(t.course)), "no starter suggestions"),
      ),
  },
  {
    key: "canvas-s2",
    group: "canvas",
    text: "I want ice cream",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) => all(okStatus(r), noParty(r), must(q(r, "which_dish").some((x) => x.options.length >= 2) || tasks(r).some((t) => /dessert|ice/i.test(`${t.course} ${JSON.stringify(t.prefs)}`)), "neither ice cream choices nor a dessert suggestion")),
  },
  {
    key: "canvas-s3",
    group: "canvas",
    text: "We’re 8. Three veg, five non-veg. The non-veg lot only want biryani, the veg ones want suggestions.",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) =>
      all(
        okStatus(r),
        partyIs(r, 8),
        hasAudience(r, 3, "veg"),
        hasAudience(r, 5, "nonveg_ok"),
        must(q(r, "which_dish").some((x) => x.options.includes("chicken-biryani")) || stages(r).some((l) => /biryani/.test(l.dishId)), "no biryani for the non-veg group"),
        must(tasks(r).length >= 1, "no suggestions for the veg group"),
      ),
  },
  {
    key: "canvas-s4",
    group: "canvas",
    text: "We're four, something with paneer",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) => all(okStatus(r), partyIs(r, 4), must(tasks(r).length >= 1 || q(r, "which_dish").some((x) => x.options.some((o) => o.includes("paneer"))), "no paneer options")),
  },
  {
    key: "canvas-s5",
    group: "canvas",
    text: "We’re 8, all veg. Half of us are Jain.",
    voice: true,
    context: CONTEXTS.empty,
    check: (r) =>
      all(
        okStatus(r),
        partyIs(r, 8),
        must(audiencesOf(r).some((a) => a.relation.kind === "root" && a.rules.includes("veg")) || constraintsOf(r).some((c) => c.type === "diet" && c.value === "veg"), "the table isn't all veg"),
        hasAudience(r, 4, "jain"),
      ),
  },

  // Speech only: silence, and a line that drops out in the middle (S4).
  { key: "voice-silence", group: "canvas", text: "(silence)", voice: true, typed: false, context: CONTEXTS.empty, check: (r) => all(must(r.status === "no_speech" || r.status === "unclear", `status ${r.status}`), noWrites(r)) },
  {
    key: "canvas-s4-noisy",
    group: "canvas",
    text: "We're four … [noise] … something with paneer",
    voice: true,
    typed: false,
    context: CONTEXTS.empty,
    // Either it says it didn't catch it, or it keeps only what it heard: four people and paneer, nothing invented.
    check: (r) => (r.status === "unclear" || r.status === "no_speech" ? noWrites(r) : all(okStatus(r), must(r.changes.every((c) => ["party", "openTask"].includes(c.op.kind)), `invented ${r.changes.map((c) => c.op.kind).join(", ")}`), must(!party(r) || party(r)!.total === 4, "wrong party"))),
  },
];

export const caseByKey = Object.fromEntries(CASES.map((c) => [c.key, c]));
