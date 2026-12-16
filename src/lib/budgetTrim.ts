// Small models are poor at sums. When a table sets a budget, the server reads the plates the model
// picked, adds up the real menu prices, and trims plate counts until the plan fits. No extra AI call.
import { DISH_BY_ID, type Course } from "@/data/menu";

const PICK = /DishPick\(\s*"([^"]+)"\s*,\s*(\d+)/g;

// Plates that are easiest to give up come first.
const TRIM_ORDER: Course[] = ["drink", "dessert", "bread", "rice", "small", "tandoor", "dal", "curry", "kids"];

export function planTotal(program: string): number {
  let total = 0;
  for (const m of program.matchAll(PICK)) total += (DISH_BY_ID[m[1]]?.price ?? 0) * Number(m[2]);
  return total;
}

export function trimToBudget(program: string, budget: number | null, headcount: number): string {
  if (!budget) return program;
  const picks = [...program.matchAll(PICK)].map((m) => ({ at: m.index!, text: m[0], id: m[1], qty: Number(m[2]) }));
  let total = picks.reduce((s, p) => s + (DISH_BY_ID[p.id]?.price ?? 0) * p.qty, 0);
  // Keep at least this many plates of bread so mains still have something to go with them.
  const minBread = Math.max(1, Math.ceil(headcount * 0.75));
  for (const course of TRIM_ORDER) {
    for (const p of picks.filter((x) => DISH_BY_ID[x.id]?.course === course).sort((a, b) => DISH_BY_ID[b.id].price - DISH_BY_ID[a.id].price)) {
      const floor = course === "bread" ? minBread : 1;
      while (total > budget && p.qty > floor) {
        p.qty -= 1;
        total -= DISH_BY_ID[p.id].price;
      }
    }
    if (total <= budget) break;
  }
  let out = "";
  let last = 0;
  for (const p of picks) {
    out += program.slice(last, p.at) + p.text.replace(/(\d+)$/, String(p.qty));
    last = p.at + p.text.length;
  }
  return out + program.slice(last);
}
