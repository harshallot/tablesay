// The deterministic composer: OpenUI Lang for one turn, from the brief alone. No model, no scenario switches:
// what appears depends only on each task's purpose, its candidate count and any pending question. Every
// program it writes passes validateProgram, so it is also the fallback for a rejected model program.
import { cardName, chooseId, sectionName, sid, type Brief } from "./brief";

const q = (s: string) => JSON.stringify(s);
const list = (xs: string[]) => `[${xs.join(", ")}]`;

export function compose(b: Brief): string {
  const out: string[] = [];
  const sections: string[] = [];
  for (const h of b.holds) {
    const n = `h_${sid(h)}`;
    out.push(`${n} = StatusNotice(${q(h)})`);
    sections.push(n);
  }
  for (const n of b.notes) {
    const name = `w_${sid(n.id)}`;
    out.push(`${name} = WaiterVoice(${q(n.id)}, ${q(n.reason)})`);
    sections.push(name);
  }
  for (const x of b.questions) {
    const name = `a_${sid(x.id)}`;
    out.push(`${name} = ChoiceChips(${q(x.id)}, ${list(x.options.map(q))})`);
    sections.push(name);
  }
  for (const t of b.tasks) {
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
  for (const d of b.explain) {
    const name = `x_${sid(d)}`;
    out.push(`${name} = DishExplainer(${q(d)})`);
    sections.push(name);
  }
  if (b.roundId) {
    out.push(`tray = OrderTray(${q(b.roundId)}, "tray")`);
    sections.push("tray");
  }
  return [`root = Turn(${q(b.line)}, ${list(sections)})`, ...out].join("\n");
}
