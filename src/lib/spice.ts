// The menu's heat filter. A chosen level keeps every dish at or below it; "none" keeps only no-heat dishes.
// Dishes with no heat rating (drinks, "n/a") are never hidden by it. null means no preference: no filter.
import type { Dish } from "@/data/menu";

export const MENU_HEAT = ["none", "mild", "medium", "hot"] as const;
export type MenuHeat = (typeof MENU_HEAT)[number];

export function spiceOk(dish: Pick<Dish, "spice">, pref: MenuHeat | null): boolean {
  if (pref === null) return true;
  const rank = MENU_HEAT.indexOf(dish.spice as MenuHeat);
  if (rank < 0) return true;
  return rank <= MENU_HEAT.indexOf(pref);
}

export const HEAT_LABEL: Record<MenuHeat, string> = { none: "No heat", mild: "Mild", medium: "Medium", hot: "Hot" };
