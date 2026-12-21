// validateProgram: a program is shown only if every rule holds; otherwise it is rejected whole and the
// composer's program is shown instead. Nothing is ever patched. The same structure as ask/compose's validateAsk.
import { createParser } from "@openuidev/lang-core";
import { DISH_BY_ID } from "../../../data/menu";
import { cardName, chooseId, sectionName, sid, type Brief } from "./brief";
import { ENABLED, lintText } from "./spec";
import { tablesaySchema } from "./schema";

export type ProgramFail =
  | "empty" | "parse" | "incomplete" | "state" | "component" | "size" | "root" | "task_missing" | "host_missing" | "dish" | "option" | "action" | "name" | "text" | "ref";
export type ProgramChecked = { ok: true; program: string } | { ok: false; why: ProgramFail; detail?: string };

const MAX_NODES = 40;
const MAX_DEPTH = 4;
export { lintText };

type Node = { type: "element"; typeName: string; props: Record<string, unknown>; partial?: boolean; statementId?: string };
type Ast = { k: string; name?: string; fn?: boolean; args?: Ast[]; v?: unknown };
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && (v as Node).type === "element";
const isAst = (v: unknown): v is Ast => !!v && typeof v === "object" && typeof (v as Ast).k === "string";

export function validateProgram(src: string, brief: Brief): ProgramChecked {
  if (!src || !src.trim()) return { ok: false, why: "empty" };
  let r: ReturnType<ReturnType<typeof createParser>["parse"]>;
  try {
    r = createParser(tablesaySchema as Parameters<typeof createParser>[0], "Turn").parse(src);
  } catch {
    return { ok: false, why: "parse" };
  }
  if (r.meta.errors.length) return { ok: false, why: "parse", detail: r.meta.errors.map((e) => e.message ?? String(e)).join("; ").slice(0, 200) };
  if (r.meta.incomplete || r.meta.unresolved.length || r.meta.orphaned.length) return { ok: false, why: "incomplete" };
  if (Object.keys(r.stateDeclarations).length || r.queryStatements.length || r.mutationStatements.length || r.rootExpression) return { ok: false, why: "state" };
  const root = r.root as unknown;
  if (!isNode(root) || root.typeName !== "Turn" || root.partial) return { ok: false, why: "root" };
  if (!lintText(root.props.line)) return { ok: false, why: "text" };

  // Walk every element: enabled components only, within size limits, and every action a host @Do.
  const enabled = new Set<string>(ENABLED);
  const options = new Set(brief.options);
  const nodes: { n: Node; depth: number }[] = [];
  let bad: ProgramChecked | null = null;
  const walk = (v: unknown, depth: number) => {
    if (bad) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth));
    if (isNode(v)) {
      if (!enabled.has(v.typeName)) return void (bad = { ok: false, why: "component", detail: v.typeName });
      if (v.partial) return void (bad = { ok: false, why: "incomplete" });
      nodes.push({ n: v, depth });
      for (const p of Object.values(v.props)) walk(p, depth + 1);
      return;
    }
    if (isAst(v)) {
      // An action or a function call. Only @Do with one issued option id is allowed.
      if (v.k === "Comp" && v.fn) {
        if (v.name !== "Do") return void (bad = { ok: false, why: "action", detail: v.name });
        const id = v.args?.[0];
        if (v.args?.length !== 1 || !id || id.k !== "Str" || typeof id.v !== "string" || !options.has(id.v)) return void (bad = { ok: false, why: "option" });
        return;
      }
      return void (bad = { ok: false, why: "action", detail: v.k });
    }
    if (v && typeof v === "object") for (const p of Object.values(v)) walk(p, depth);
  };
  walk(root, 0);
  if (bad) return bad;
  if (nodes.length > MAX_NODES || nodes.some((x) => x.depth > MAX_DEPTH)) return { ok: false, why: "size" };

  const tasks = new Map(brief.tasks.map((t) => [t.taskId, t]));
  const questions = new Map(brief.questions.map((q) => [q.id, q]));
  const notes = new Map(brief.notes.map((n) => [n.id, n]));
  let summaries = false;
  const unexplained = new Set(brief.explain);
  let shownCompare = false;
  let shownMissing = false;
  let shownDietMix = false;
  let voice = false;
  const shownTasks = new Set<string>();
  const shownQuestions = new Set<string>();
  const shownHolds = new Set<string>();
  const doId = (a: unknown) => (isAst(a) && a.k === "Comp" && a.name === "Do" && a.args?.[0]?.k === "Str" ? String(a.args[0].v) : null);
  for (const { n } of nodes) {
    const p = n.props;
    switch (n.typeName) {
      case "Turn":
        if (n !== root) return { ok: false, why: "root" };
        break;
      case "StatusNotice":
        if (!brief.holds.includes(String(p.holdId))) return { ok: false, why: "ref" };
        shownHolds.add(String(p.holdId));
        break;
      case "WaiterVoice": {
        const note = notes.get(String(p.noteId));
        if (voice || !note || note.reason !== p.reason) return { ok: false, why: "ref" };
        voice = true;
        break;
      }
      case "PartySize":
      case "SpiceLevel":
      case "BudgetPicker":
      case "ChoiceChips": {
        const qq = questions.get(String(p.questionId));
        const ids = p.optionIds;
        if (!qq || shownQuestions.has(qq.id) || n.typeName !== (qq.component ?? "ChoiceChips") ||
            !Array.isArray(ids) || !ids.length || ids.length !== qq.options.length ||
            ids.some((id, i) => id !== qq.options[i] || !options.has(id))) return { ok: false, why: "option" };
        shownQuestions.add(qq.id);
        break;
      }
      case "OpenTasks": {
        if (unexplained.size || (!shownCompare && (brief.compare || brief.tasks.some((t) => t.compare))))
          return { ok: false, why: "host_missing", detail: "answer_before_navigation" };
        const items = p.items;
        if (summaries || !brief.openTasks.length || !Array.isArray(items) || items.length !== brief.openTasks.length)
          return { ok: false, why: "ref" };
        for (const [i, expected] of brief.openTasks.entries()) {
          const item = items[i];
          if (item?.label !== expected.label || doId(item.actionId) !== expected.actionId || !options.has(expected.actionId))
            return { ok: false, why: "option" };
        }
        summaries = true;
        break;
      }
      case "DietMix": {
        if (typeof p.taskId === "string" && p.taskId.startsWith("dietmix:")) {
          // The elicitation editor/summary: exactly the host's question, no cards, its exact options.
          const dm = brief.dietMix;
          if (!dm || shownDietMix || n.statementId !== "diet_mix" || p.taskId !== `dietmix:${dm.questionId}`) return { ok: false, why: "ref" };
          if (!Array.isArray(p.cards) || p.cards.length) return { ok: false, why: "dish" };
          if (!Array.isArray(p.optionIds) || p.optionIds.length !== dm.options.length || p.optionIds.some((id, i) => id !== dm.options[i]))
            return { ok: false, why: "option" };
          shownDietMix = true;
          break;
        }
        if (p.taskId === "") {
          // Not-on-menu alternatives: exactly the host's closest dishes, in order, named "missing", no options.
          const alt = brief.notOnMenu;
          const cards = Array.isArray(p.cards) ? p.cards : [];
          if (!alt?.dishIds.length || shownMissing || n.statementId !== "missing") return { ok: false, why: "ref" };
          if (!Array.isArray(p.optionIds) || p.optionIds.length) return { ok: false, why: "option" };
          if (cards.length !== alt.dishIds.length) return { ok: false, why: "dish" };
          for (const [i, c] of cards.entries()) {
            if (!isNode(c) || c.typeName !== "DishCard" || c.props.taskId !== "" || c.props.dishId !== alt.dishIds[i] || c.props.variant !== "compact") return { ok: false, why: "dish" };
          }
          shownMissing = true;
          break;
        }
        const t = tasks.get(String(p.taskId));
        if (!t || t.collapsed || shownTasks.size || t.taskId !== brief.focus) return { ok: false, why: "ref" };
        if (n.statementId !== sectionName(t.taskId)) return { ok: false, why: "name" };
        const cards = Array.isArray(p.cards) ? p.cards : [];
        if (cards.length > 3 || (!t.pending && !cards.length)) return { ok: false, why: "dish" };
        if (!Array.isArray(p.optionIds) || p.optionIds.some((id) => !t.options.includes(String(id)))) return { ok: false, why: "option" };
        const variant = cards.length <= 2 ? "full" : "compact";
        for (const [i, c] of cards.entries()) {
          if (!isNode(c) || c.typeName !== "DishCard" || c.props.taskId !== t.taskId || c.props.variant !== variant) return { ok: false, why: "dish" };
          if (t.scores[String(c.props.dishId)] < t.scores[t.offer[i]]) return { ok: false, why: "dish" };
        }
        shownTasks.add(t.taskId);
        break;
      }
      case "DishCard": {
        const d = String(p.dishId);
        if (p.taskId === "") {
          // A not-on-menu alternative card: a host-issued alternative with its Add option.
          const alt = brief.notOnMenu;
          const i = alt?.dishIds.indexOf(d) ?? -1;
          if (!alt || i < 0 || !DISH_BY_ID[d]) return { ok: false, why: "dish" };
          if (n.statementId !== cardName("", d)) return { ok: false, why: "name" };
          if (doId(p.choose) !== alt.options[i] || alt.options[i] !== `c_alt_${sid(d)}`) return { ok: false, why: "option" };
          break;
        }
        const t = tasks.get(String(p.taskId));
        if (!t || t.collapsed || !t.eligible.includes(d) || !DISH_BY_ID[d]) return { ok: false, why: "dish" };
        if (n.statementId !== cardName(t.taskId, d)) return { ok: false, why: "name" };
        if (doId(p.choose) !== chooseId(t.taskId, d)) return { ok: false, why: "option" };
        break;
      }
      case "DishCompare": {
        if (p.taskId === "") {
          // A task-less compare: exactly the pair the guest asked about, the host's pick options, named "compare".
          const c = brief.compare;
          const ids = p.dishIds;
          if (!c || shownCompare || !Array.isArray(ids) || ids.length !== 2 || ids[0] !== c.dishIds[0] || ids[1] !== c.dishIds[1]) return { ok: false, why: "dish" };
          if (n.statementId !== "compare") return { ok: false, why: "name" };
          if (doId(p.chooseA) !== c.options[0] || doId(p.chooseB) !== c.options[1]) return { ok: false, why: "option" };
          shownCompare = true;
          break;
        }
        const t = tasks.get(String(p.taskId));
        const ids = p.dishIds;
        if (!t || t.collapsed || shownTasks.size || t.taskId !== brief.focus || !Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1] || ids.some((d) => !t.eligible.includes(String(d)))) return { ok: false, why: "dish" };
        if (n.statementId !== sectionName(t.taskId)) return { ok: false, why: "name" };
        if (doId(p.chooseA) !== chooseId(t.taskId, String(ids[0])) || doId(p.chooseB) !== chooseId(t.taskId, String(ids[1]))) return { ok: false, why: "option" };
        if (t.compare && (ids[0] !== t.compare[0] || ids[1] !== t.compare[1])) return { ok: false, why: "dish" };
        shownCompare = true;
        shownTasks.add(t.taskId);
        break;
      }
      case "DishExplainer":
        unexplained.delete(String(p.dishId));
        if (!brief.explain.includes(String(p.dishId)) && !brief.tasks.some((t) => t.offer.includes(String(p.dishId)))) return { ok: false, why: "dish" };
        break;
      case "OrderTray":
        if (!brief.roundId || p.roundId !== brief.roundId || p.optionId !== "tray" || !options.has(p.optionId)) return { ok: false, why: "ref" };
        break;
    }
  }
  if ((brief.openTasks.length && !summaries) || (brief.notes.length && !voice)) return { ok: false, why: "host_missing" };
  for (const t of brief.tasks) if (!t.collapsed && !shownTasks.has(t.taskId)) return { ok: false, why: "task_missing", detail: t.taskId };
  if (unexplained.size) return { ok: false, why: "host_missing", detail: "explain" };
  // A compare the guest asked for is never left off the screen, in a task or task-less.
  if ((brief.compare || brief.tasks.some((t) => t.compare)) && !shownCompare) return { ok: false, why: "host_missing", detail: "compare" };
  // The closest alternatives to a dish we don't have are never left off the screen either.
  if (brief.notOnMenu?.dishIds.length && !shownMissing) return { ok: false, why: "host_missing", detail: "notOnMenu" };
  if (brief.dietMix && !shownDietMix) return { ok: false, why: "host_missing", detail: "dietMix" };
  // A question the guest has to answer, or a hold on the order, is never left off the screen.
  for (const x of brief.questions) if (!shownQuestions.has(x.id)) return { ok: false, why: "host_missing", detail: x.id };
  for (const h of brief.holds) if (!shownHolds.has(h)) return { ok: false, why: "host_missing", detail: h };
  return { ok: true, program: src.trim() };
}
