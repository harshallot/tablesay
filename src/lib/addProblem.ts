// One wording for why an add didn't go in, shared by every screen that adds food.
import { DISH_BY_ID } from "../data/menu";
import type { OpResult } from "./table";

export function addProblemText(r: Extract<OpResult, { ok: false }>, fallback = "That wasn't saved. Your choice is still here."): string {
  const name = (r.dishId && DISH_BY_ID[r.dishId]?.name) || "That dish";
  switch (r.problem) {
    case "diet":
      return r.rule === "jain" ? `${name} isn't on the Jain menu, and your table said everyone is Jain. Nothing was added.` : `${name} isn't vegetarian, and your table said everyone eats veg. Nothing was added.`;
    case "unavailable":
    case "unknown":
      return `${name} isn't available right now. Nothing was added.`;
    case "price":
      return `The price of ${name} changed. Check it and add again.`;
    case "stale":
      return "A new table was started, so this wasn't saved.";
    case "storage":
      return "This phone couldn't save that just now. Your choice is still here, so try again.";
    case "conflict":
      return "That changed in another tab. Showing the latest order.";
    case "held":
      return `${name} is on hold for an allergy. Ask your server.`;
    default:
      return fallback;
  }
}
