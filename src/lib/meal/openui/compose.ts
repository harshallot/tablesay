// The deterministic composer: OpenUI Lang for one turn, from the brief alone. No model, no scenario switches:
// what appears depends only on each task's purpose, its candidate count and any pending question. Every
// program it writes passes validateProgram, so it is also the fallback for a rejected model program.
import { cardName, chooseId, sectionName, sid, type Brief } from "./brief";

const q = (s: string) => JSON.stringify(s);
const list = (xs: string[]) => `[${xs.join(", ")}]`;

/** The sections the host always writes itself: holds, notes and questions first, the tray last. */
export function hostParts(b: Brief): { before: string[]; after: string[]; statements: string[] } {
  const out: string[] = [];
  const before: string[] = [];
  const after: string[] = [];
  for (const h of b.holds) {
    const n = `h_${sid(h)}`;
    out.push(`${n} = StatusNotice(${q(h)})`);
    before.push(n);
  }
  for (const n of b.notes) {
    const name = `w_${sid(n.id)}`;
    out.push(`${name} = WaiterVoice(${q(n.id)}, ${q(n.reason)})`);
    before.push(name);
  }
  if (b.dietMix) {
    out.push(`diet_mix = DietMix(${q(`dietmix:${b.dietMix.questionId}`)}, [], ${list(b.dietMix.options.map(q))})`);
    before.push("diet_mix");
  }
  for (const x of b.questions) {
    const name = `a_${sid(x.id)}`;
    out.push(`${name} = ${x.component ?? "ChoiceChips"}(${q(x.id)}, ${list(x.options.map(q))})`);
    before.push(name);
  }
  if (b.openTasks.length) {
    const items = b.openTasks.map(({ label, actionId }) => `{label: ${q(label)}, actionId: @Do(${q(actionId)})}`);
    out.push(`open_tasks = OpenTasks(${list(items)})`);
    // Show the answer to a dish question before offering a way back to the task.
    const answering = b.explain.length || b.compare || b.tasks.some((t) => t.compare);
    (answering ? after : before).push("open_tasks");
  }
  if (b.roundId) {
    out.push(`tray = OrderTray(${q(b.roundId)}, "tray")`);
    after.push("tray");
  }
  return { before, after, statements: out };
}

export function compose(b: Brief): string {
  const host = hostParts(b);
  const out: string[] = [];
  const sections: string[] = [];
  for (const t of b.tasks) {
    if (t.collapsed) continue;
    const name = sectionName(t.taskId);
    const chooseable = t.visible.filter((d) => b.options.includes(chooseId(t.taskId, d)));
    if (t.compare && t.compare.every((d) => chooseable.includes(d))) {
      const [x, y] = t.compare;
      out.push(`${name} = DishCompare(${q(t.taskId)}, ${list([q(x), q(y)])}, @Do(${q(chooseId(t.taskId, x))}), @Do(${q(chooseId(t.taskId, y))}))`);
    } else {
      const cards = t.pending ? [] : chooseable;
      const variant = cards.length <= 2 ? "full" : "compact";
      for (const d of cards) out.push(`${cardName(t.taskId, d)} = DishCard(${q(t.taskId)}, ${q(d)}, ${q(variant)}, @Do(${q(chooseId(t.taskId, d))}))`);
      out.push(`${name} = DietMix(${q(t.taskId)}, ${list(cards.map((d) => cardName(t.taskId, d)))}, ${list(t.options.map(q))})`);
    }
    sections.push(name);
  }
  if (b.compare) {
    const [x, y] = b.compare.dishIds;
    out.push(`compare = DishCompare("", ${list([q(x), q(y)])}, @Do(${q(b.compare.options[0])}), @Do(${q(b.compare.options[1])}))`);
    sections.push("compare");
  }
  if (b.notOnMenu?.dishIds.length) {
    const cards = b.notOnMenu.dishIds.map((d, i) => {
      out.push(`${cardName("", d)} = DishCard("", ${q(d)}, "compact", @Do(${q(b.notOnMenu!.options[i])}))`);
      return cardName("", d);
    });
    out.push(`missing = DietMix("", ${list(cards)}, [])`);
    sections.push("missing");
  }
  for (const d of b.explain) {
    const name = `x_${sid(d)}`;
    out.push(`${name} = DishExplainer(${q(d)})`);
    sections.push(name);
  }
  return [`root = Turn(${q(b.line)}, ${list([...host.before, ...sections, ...host.after])})`, ...host.statements, ...out].join("\n");
}
