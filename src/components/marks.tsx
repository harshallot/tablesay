// Small marks shared by the menu and the plan. No dependencies, so the first scan stays light.
import type { Dish } from "@/data/types";

export function DietMark({ dish }: { dish: Dish }) {
  if (dish.veg === "unknown") return <span className="diet-mark unknown" role="img" aria-label="Veg status not listed, ask your server" title="Ask your server"><span /></span>;
  const veg = dish.veg === "yes";
  return (
    <span className={`diet-mark ${veg ? "veg" : "nonveg"}`} role="img" aria-label={veg ? "Veg" : "Non-veg"} title={veg ? "Veg" : "Non-veg"}>
      <span />
    </span>
  );
}

const HEAT: Record<Dish["spice"], number> = { none: 0, mild: 1, medium: 2, hot: 3, "n/a": 0 };
export function Heat({ dish }: { dish: Dish }) {
  const n = HEAT[dish.spice];
  if (!n) return null;
  return (
    <span className="heat" role="img" aria-label={`${dish.spice} heat`} title={`${dish.spice} heat`}>
      {"●".repeat(n)}
      <span className="dim">{"●".repeat(3 - n)}</span>
    </span>
  );
}

export const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
