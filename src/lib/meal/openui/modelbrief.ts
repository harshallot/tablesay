// The phone's half of a model composition. It writes the brief a model reads (structure and catalogue facts,
// never guest words), splices the host's own sections into whatever program comes back, and reads which dishes
// an accepted program shows. Validation stays in validate.ts and always runs on the spliced whole.
import { createParser, mergeStatements } from "@openuidev/lang-core";
import { audiencesLabel } from "../labels";
import type { ModelBrief } from "../turn/stageb";
import type { Meal } from "../types";
import { cardName, chooseId, sectionName, type Brief } from "./brief";
import { hostParts } from "./compose";
import { tablesaySchema } from "./schema";

const HOST_TYPES = new Set(["StatusNotice", "WaiterVoice", "ChoiceChips", "PartySize", "SpiceLevel", "BudgetPicker", "OrderTray"]);
const MODEL_TYPES = new Set(["DietMix", "DishCompare", "DishExplainer", "OpenTasks"]);

/** The phone owns navigation and dish facts. Only send ids for the current decision. */
export function modelBrief(b: Brief, m: Meal): ModelBrief {
  return {
    question: b.questions[0] ?? null,
    tasks: b.tasks.filter((t) => t.taskId === b.focus && !t.collapsed).map((t) => {
      const task = m.tasks.find((x) => x.id === t.taskId)!;
      return {
        taskId: t.taskId,
        section: sectionName(t.taskId),
        for: audiencesLabel(m, task.audienceIds).slice(0, 80),
        purpose: t.purpose,
        course: task.course,
        ingredient: typeof task.prefs.ingredient === "string" ? task.prefs.ingredient.slice(0, 40) : null,
        taste: typeof task.prefs.taste === "string" ? task.prefs.taste.slice(0, 40) : null,
        pending: t.pending,
        compare: t.compare,
        offer: t.offer.map((dishId) => ({ dishId, card: cardName(t.taskId, dishId), choose: chooseId(t.taskId, dishId) })),
        options: t.options,
      };
    }),
    compare: b.compare ? { dishIds: [...b.compare.dishIds], choose: [...b.compare.options] } : null,
    notOnMenu: b.notOnMenu?.dishIds.length ? { dishIds: [...b.notOnMenu.dishIds], choose: [...b.notOnMenu.options], why: [...b.notOnMenu.why] } : null,
    explain: b.explain,
    dietMix: b.dietMix ? { options: [...b.dietMix.options] } : null,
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
  const own = sections.filter((s): s is El => isEl(s) && MODEL_TYPES.has(s.typeName) && !!s.statementId && !HOST_TYPES.has(s.typeName)
    // The DietMix editor is host-written; a model copy is dropped and the host's is spliced in.
    && !(s.typeName === "DietMix" && String(s.props.taskId ?? "").startsWith("dietmix:"))).map((s) => s.statementId!);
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
    if (s.typeName === "DishCompare" && taskId) out.set(taskId, (Array.isArray(s.props.dishIds) ? s.props.dishIds : []).map(String));
  }
  return out;
}
