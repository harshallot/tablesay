import { MENU, SPICE_LABEL } from "../../data/menu";
import { dietCounts, dietTaskOps, heatOp, suggestionFor } from "./dietmix";
import { audienceLabel } from "./labels";
import { toPaise } from "./money";
import { HEAT } from "./policy";
import type { Question } from "./turn/serve";
import type { BoundAction, Meal, OpBody, QuestionComponent, Source, TurnFact } from "./types";

type Picker = Extract<Question, { kind: "party_size" | "spice_level" | "budget_picker" }>;
export const componentFor = (kind: Question["kind"]): QuestionComponent =>
  kind === "party_size" ? "PartySize" : kind === "spice_level" ? "SpiceLevel" : kind === "budget_picker" ? "BudgetPicker" : "ChoiceChips";

export const partyQuestion = (id: string): Picker => ({ id, kind: "party_size", adults: 4, kids: 0, plan: true });

// A light round buys a snack, a proper meal adds a main, a feast adds a starter
// and dessert. Use median available prices so one expensive dish can't set a tier.
function median(course: string) {
  const prices = MENU.filter((d) => d.available && d.course === course).map((d) => d.price).sort((a, b) => a - b);
  return prices[Math.floor(prices.length / 2)];
}
const light = median("snack");
const proper = light + median("main");
const caps = [light, proper, proper + median("starter") + median("dessert")];
export const tiers = ["Light", "Proper meal", "Feast"] as const;

export function picker(m: Meal, q: Picker, id: string, source: Source) {
  const options: [string, BoundAction][] = [];
  const fact: Extract<TurnFact, { kind: "question" }> = { kind: "question", prompt: "", selected: [] };
  const edit = (key: string, label: string, question: Picker, selected = false) => {
    const actionId = `edit_${id}_${key}`;
    options.push([actionId, { kind: "op", op: { kind: "editQuestion", question }, label }]);
    if (selected) fact.selected!.push(actionId);
  };
  const confirm = (summary: string, op: OpBody) => {
    fact.confirm = `${id}_confirm`;
    options.push([fact.confirm, { kind: "op", op, label: summary }]);
  };

  switch (q.kind) {
    case "party_size": {
      const total = q.adults + q.kids;
      fact.adults = q.adults;
      fact.kids = q.kids;
      fact.state = total >= 10 ? "big-group" : total === 2 ? "table-for-two" : "default";
      fact.prompt = `How many at the table? Adults ${q.adults}, kids ${q.kids}.`;
      for (const key of ["adults", "kids"] as const) {
        if (q[key] > (key === "adults" ? 1 : 0)) edit(`${key}_dec`, `Fewer ${key}`, { ...q, [key]: q[key] - 1 });
        if (total < 60) edit(`${key}_inc`, `More ${key}`, { ...q, [key]: q[key] + 1 });
      }
      const root = m.audiences.find((a) => a.relation.kind === "root");
      const taskOps = q.plan && root && !m.tasks.some((t) => t.status === "open")
        ? [suggestionFor({ suggest: true, course: null, spice: null }, `task_${id}`, root.id)] : [];
      confirm(`Table of ${total}${q.kids ? ` including ${q.kids} ${q.kids === 1 ? "kid" : "kids"}` : ""}`, { kind: "party", total, kids: q.kids, source, taskOps });
      break;
    }
    case "spice_level": {
      const who = q.audienceId ? audienceLabel(m, q.audienceId) : "the table";
      const level = q.level ?? "medium";
      fact.prompt = `How spicy for ${who}?`;
      fact.state = level;
      for (const value of HEAT) edit(value, SPICE_LABEL[value], { ...q, level: value }, value === level);
      // With a known split each side gets a task; with no split mentioned the whole table does.
      const sides = q.next?.suggest ? dietTaskOps(dietCounts(m.audiences), { ...q.next, spice: level }, `task_${id}`) : [];
      const root = m.audiences.find((a) => a.relation.kind === "root");
      const taskOps = q.next?.suggest && !sides.length && root
        ? [suggestionFor({ ...q.next, spice: level }, `task_${id}`, root.id)] : sides;
      confirm(`${SPICE_LABEL[level]} for ${who}`, { ...heatOp(level, source, q.audienceId), taskOps });
      break;
    }
    case "budget_picker": {
      const count = m.party.total;
      fact.prompt = "What should we keep it under?";
      fact.mode = q.mode;
      fact.state = ["light", "proper-meal", "feast"][q.tier];
      for (const mode of ["head", "table"] as const)
        edit(mode, mode === "head" ? "Per head" : "Table total", { ...q, mode }, q.mode === mode);
      if (!count) {
        fact.prompt = "Tell me how many are eating to see price ranges.";
        options.push([`${id}_skip`, { kind: "shell", control: "dismiss", label: "Skip budget" }]);
        break;
      }
      const scale = q.mode === "head" ? 1 : count;
      for (const tier of [0, 1, 2] as const) {
        const low = tier ? caps[tier - 1] * scale + 1 : 0;
        edit(`tier_${tier}`, `${tiers[tier]} ₹${low}–₹${caps[tier] * scale}`, { ...q, tier }, tier === q.tier);
      }
      const total = caps[q.tier] * count;
      confirm(`${tiers[q.tier]} · up to ₹${total} total`, { kind: "constraint", constraint: {
        id: "con_budget_table", type: "budget", subject: "meal", value: toPaise(total), confirmed: true, strength: "restriction", source,
      } });
      break;
    }
  }
  return { fact, options };
}
