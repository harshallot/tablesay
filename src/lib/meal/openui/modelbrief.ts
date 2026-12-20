// The phone's half of a model composition. It writes the brief a model reads (structure and catalogue facts,
// never guest words), splices the host's own sections into whatever program comes back, and reads which dishes
// an accepted program shows. Validation stays in validate.ts and always runs on the spliced whole.
import { createParser, mergeStatements } from "@openuidev/lang-core";
import { DISH_BY_ID } from "../../../data/menu";
import { audiencesLabel } from "../labels";
import type { ModelBrief } from "../turn/stageb";
import type { Meal } from "../types";
import { cardName, chooseId, sectionName, type Brief } from "./brief";
import { hostParts } from "./compose";
import { tablesaySchema } from "./schema";

const HOST_TYPES = new Set(["StatusNotice", "WaiterVoice", "ChoiceChips", "OrderTray"]);
const MODEL_TYPES = new Set(["DietMix", "DishCompare", "DishExplainer", "OpenTasks"]);

const dietOf = (id: string): ModelBrief["tasks"][number]["offer"][number]["diet"] => {
  const d = DISH_BY_ID[id];
  const out: ModelBrief["tasks"][number]["offer"][number]["diet"] = [d.veg === "yes" ? "veg" : "nonveg"];
  if (d.jain === "yes") out.push("jain");
  if (d.vegan === "yes") out.push("vegan");
  return out;
};

/** What stage B reads: the brief's tasks with who they're for and each dish it may show, plus the host's line. */
export function modelBrief(b: Brief, m: Meal, labels: Record<string, string>, previous: string | null): ModelBrief {
  const budget = m.constraints.find((c) => c.type === "budget" && c.subject === "meal");
  return {
    line: b.line,
    table: { people: m.party.total, budget: budget ? Math.round(Number(budget.value) / 100) : null },
    openTasks: b.openTasks,
    tasks: b.tasks.filter((t) => !t.collapsed).map((t) => {
      const task = m.tasks.find((x) => x.id === t.taskId)!;
      return {
        taskId: t.taskId,
        section: sectionName(t.taskId),
        for: audiencesLabel(m, task.audienceIds).slice(0, 80),
        audience: task.audienceIds.map((id) => {
          const a = m.audiences.find((x) => x.id === id);
          return { count: a?.count ?? null, rules: [...(a?.rules ?? [])] };
        }),
        purpose: t.purpose,
        course: task.course,
        ingredient: typeof task.prefs.ingredient === "string" ? task.prefs.ingredient.slice(0, 40) : null,
        taste: typeof task.prefs.taste === "string" ? task.prefs.taste.slice(0, 40) : null,
        pending: t.pending,
        compare: t.compare,
        offer: t.offer.map((d) => {
          const x = DISH_BY_ID[d];
          return { dishId: d, card: cardName(t.taskId, d), choose: chooseId(t.taskId, d), name: x.name, course: x.course, diet: dietOf(d), heat: x.spice, textures: x.textures.slice(0, 6), about: x.desc.slice(0, 160) };
        }),
        options: t.options.map((id) => ({ id, label: (labels[id] ?? id).slice(0, 60) })),
      };
    }),
    explain: b.explain,
    previous: previous ? statementNames(previous) : [],
  };
}

function parse(src: string) {
  try {
    return createParser(tablesaySchema as Parameters<typeof createParser>[0], "Turn").parse(src);
  } catch {
    return null;
  }
}

type El = { type: "element"; typeName: string; props: Record<string, unknown>; statementId?: string };
const isEl = (v: unknown): v is El => !!v && typeof v === "object" && (v as El).type === "element";

export function statementNames(src: string): string[] {
  return src
    .split("\n")
    .map((l) => l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1])
    .filter((x): x is string => !!x)
    .slice(0, 60);
}

/**
 * The model writes the line and the task sections; the host's holds, notes, questions and tray go in around them,
 * exactly as the composer writes them. A section the model wrote inline, or a host section it wrote itself, is
 * left out, and the result is still validated whole. A patch with no root is merged into the previous program.
 */
export function spliceHost(modelSrc: string, b: Brief, previous: string | null = null): string | null {
  let src = modelSrc.trim();
  if (!/^\s*root\s*=/m.test(src) && previous) src = mergeStatements(previous, src, "root");
  const r = parse(src);
  const root = r?.root as unknown;
  if (!isEl(root) || root.typeName !== "Turn") return null;
  const line = typeof root.props.line === "string" ? root.props.line : b.line;
  const sections = Array.isArray(root.props.sections) ? root.props.sections : [];
  const own = sections.filter((s): s is El => isEl(s) && MODEL_TYPES.has(s.typeName) && !!s.statementId && !HOST_TYPES.has(s.typeName)).map((s) => s.statementId!);
  // Keep a model-provided summary for validation. If omitted, include the host's chips.
  const hasSummary = sections.some((s) => isEl(s) && s.typeName === "OpenTasks" && s.statementId);
  const host = hostParts(hasSummary ? { ...b, openTasks: [] } : b);
  const patch = [`root = Turn(${JSON.stringify(line)}, [${[...host.before, ...own, ...host.after].join(", ")}])`, ...host.statements].join("\n");
  return mergeStatements(src, patch, "root");
}

/** The dishes an accepted program shows for each task, in order: its cards, or the two it compares. */
export function programVisible(src: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const r = parse(src);
  const root = r?.root as unknown;
  if (!isEl(root)) return out;
  for (const s of Array.isArray(root.props.sections) ? root.props.sections : []) {
    if (!isEl(s)) continue;
    const taskId = String(s.props.taskId ?? "");
    if (s.typeName === "DietMix") out.set(taskId, (Array.isArray(s.props.cards) ? s.props.cards : []).filter(isEl).map((c) => String(c.props.dishId)));
    if (s.typeName === "DishCompare") out.set(taskId, (Array.isArray(s.props.dishIds) ? s.props.dishIds : []).map(String));
  }
  return out;
}
