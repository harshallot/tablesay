// What one request can lead to, worked out on this phone (and again on the server) from today's menu.
// The model never sets a price, a count, availability, a preparation or an allergy decision: all of that
// is here, and the screen's single action comes from here too.
import { CONTENT, MUMBAI_CUISINES } from "../../data/content";
import { MENU, jainVersion } from "../../data/menu";
import type { Allergen, Dish } from "../../data/types";
import type { Prep } from "../table";
import type { GuideState } from "./state";

export type Action =
  | { kind: "add"; id: string; adds: { dishId: string; qty: number; prep: Prep | null; price: number }[]; total: number; only: boolean }
  | { kind: "compare"; dishIds: [string, string] }
  | { kind: "inspect"; dishIds: string[] }
  | { kind: "view"; dishId: string }
  | { kind: "staff" }
  | { kind: "menu" };

export type DropReason = "heat" | "budget" | "allergy" | "unavailable";

export interface Tasting {
  dishIds: string[];
  asked: number;
  total: number;
  /** Pieces on the table, when every plate has a known count. */
  bites: number | null;
  /** Pieces of each dish per person, when they share out evenly. */
  each: number | null;
  left: number | null;
  dropped: { dishId: string; reason: DropReason }[];
  /** Other dishes that would fit if they want to look beyond what they asked about. */
  wider: string[];
}

export interface Turn {
  goal: GuideState["goal"];
  people: number | null;
  /** Every dish id this view may show. Anything else in a composition is rejected. */
  allowed: string[];
  lead: string | null;
  partner: string | null;
  compare: [string, string] | null;
  tasting: Tasting | null;
  direct: { dishId: string; qty: number; prep: Prep | null; price: number }[];
  /** Dishes named that aren't on today's menu or can't be ordered now. */
  missing: string[];
  /** Dishes on hold because the menu lists an allergen someone mentioned. */
  held: { dishId: string; allergens: Allergen[] }[];
  /** Dishes from this choice that the draft already holds. Never edited from here. */
  inDraft: string[];
  action: Action;
  /** Secondary links, each one step. */
  more: ("another" | "add-one" | "widen" | "try-both")[];
}

const mildEnough = (d: Dish) => d.spice === "none" || d.spice === "mild" || d.spice === "n/a";
const hits = (d: Dish, allergens: Allergen[]) => allergens.filter((a) => d.allergens.includes(a) || (a === "wheat" && d.allergens.includes("gluten")));

/** Dishes worth leading with for a first taste: restaurant notes, a photo, sharing plates, gentler heat first. */
function rank(d: Dish, people: number | null) {
  const c = CONTENT[d.id];
  let r = 0;
  if (c?.eat) r += 2;
  if (c?.kinds?.includes("chaat")) r += 2;
  if (c) r += 1;
  if (mildEnough(d)) r += 1;
  if (d.hasPhoto) r += 1;
  if (people && d.pieces && d.pieces % people === 0) r += 1;
  return r;
}

function scopePool(s: GuideState, menu: Dish[]): Dish[] {
  const base = menu.filter((d) => !d.alcohol && (d.course === "starter" || d.course === "snack"));
  if (s.scope === "chaat") return base.filter((d) => CONTENT[d.id]?.kinds?.includes("chaat"));
  return base.filter((d) => (MUMBAI_CUISINES as readonly string[]).includes(d.cuisine));
}

function why(d: Dish, s: GuideState): DropReason | null {
  if (!d.available) return "unavailable";
  if (hits(d, s.allergens).length) return "allergy";
  if (s.mild && !mildEnough(d)) return "heat";
  return null;
}

function share(ids: string[], byId: Map<string, Dish>, people: number | null) {
  const ds = ids.map((id) => byId.get(id)!);
  const bites = ds.every((d) => d.pieces) ? ds.reduce((t, d) => t + (d.pieces ?? 0), 0) : null;
  const each = people && ds.every((d) => d.pieces && d.pieces % people === 0) ? Math.min(...ds.map((d) => d.pieces! / people)) : null;
  return { bites, each };
}

const idFor = (seq: number, adds: { dishId: string; qty: number; prep: Prep | null }[]) =>
  `g${seq}-${adds.map((a) => `${a.dishId}.${a.qty}.${a.prep ?? "r"}`).join("+")}`;

export function computeTurn(s: GuideState, draft: { dishId: string; prep?: Prep | null }[] = [], menu: Dish[] = MENU): Turn {
  const byId = new Map(menu.map((d) => [d.id, d]));
  const turn: Turn = {
    goal: s.goal, people: s.people, allowed: [], lead: null, partner: null, compare: null, tasting: null,
    direct: [], missing: [], held: [], inDraft: [], action: { kind: "menu" }, more: [],
  };
  const inDraft = (ids: string[]) => ids.filter((id) => draft.some((l) => l.dishId === id));
  const add = (adds: { dishId: string; qty: number; prep: Prep | null }[], only = false): Action => {
    const priced = adds.map((a) => ({ ...a, price: byId.get(a.dishId)!.price }));
    return { kind: "add", id: idFor(s.seq, adds), adds: priced, total: priced.reduce((t, a) => t + a.price * a.qty, 0), only };
  };

  if (s.goal === "allergy") {
    const named = s.focus.map((id) => byId.get(id)).filter((d): d is Dish => Boolean(d));
    turn.held = named.map((d) => ({ dishId: d.id, allergens: hits(d, s.allergens) })).filter((h) => h.allergens.length);
    turn.allowed = named.map((d) => d.id);
    // A dish with no listed allergen is not called safe: the notes are unverified, so staff still check.
    turn.action = { kind: "staff" };
    return turn;
  }

  const held = (d: Dish) => hits(d, s.allergens).length > 0;

  if (s.goal === "direct") {
    for (const r of s.direct) {
      const d = byId.get(r.dishId);
      if (!d || !d.available || d.alcohol) {
        turn.missing.push(r.dishId);
        continue;
      }
      if (held(d)) {
        turn.held.push({ dishId: d.id, allergens: hits(d, s.allergens) });
        continue;
      }
      // A Jain ask is the listed Jain dish (its own id and price). A dish with no listed Jain version stays out.
      const dish = r.prep === "jain" ? jainVersion(d) : d;
      if (!dish || !dish.available) {
        turn.missing.push(d.id);
        continue;
      }
      const prep = r.prep === "vegan" && dish.vegan === "on_request" ? "vegan" : null;
      turn.direct.push({ dishId: dish.id, qty: r.qty, prep, price: dish.price });
    }
    turn.allowed = turn.direct.map((l) => l.dishId);
    turn.action = turn.held.length ? { kind: "staff" } : turn.direct.length ? add(turn.direct) : { kind: "menu" };
    return turn;
  }

  if (s.goal === "identify") {
    const d = byId.get(s.focus[0] ?? "");
    if (!d) return turn;
    turn.lead = d.id;
    turn.allowed = [d.id];
    if (!d.available) turn.missing.push(d.id);
    if (held(d)) turn.held.push({ dishId: d.id, allergens: hits(d, s.allergens) });
    turn.action = { kind: "view", dishId: d.id };
    return turn;
  }

  if (s.goal === "compare") {
    const ids = s.focus.slice(-2).filter((id) => byId.has(id));
    if (ids.length < 2) return turn;
    turn.compare = [ids[0], ids[1]];
    turn.allowed = [...ids];
    turn.missing = ids.filter((id) => !byId.get(id)!.available);
    turn.held = ids.map((id) => byId.get(id)!).filter(held).map((d) => ({ dishId: d.id, allergens: hits(d, s.allergens) }));
    const ok = ids.filter((id) => !turn.missing.includes(id) && !turn.held.some((h) => h.dishId === id));
    // Choosing comes first; the total appears only once they ask for both plates.
    turn.action = ok.length ? { kind: "inspect", dishIds: ok } : { kind: "menu" };
    turn.more = ok.length === 2 ? ["try-both"] : [];
    return turn;
  }

  if (s.goal === "tasting") {
    const scope = scopePool(s, menu);
    // A tasting started from a comparison keeps those two dishes.
    const fromFocus = s.focus.length >= 2 && s.focus.every((id) => byId.has(id)) ? s.focus.slice(-s.kinds).map((id) => byId.get(id)!) : null;
    const pool = fromFocus ?? scope;
    const fits = pool.filter((d) => !why(d, s)).sort((a, b) => rank(b, s.people) - rank(a, s.people));
    const chosen: Dish[] = [];
    let spent = 0;
    for (const d of fits) {
      if (chosen.length >= s.kinds) break;
      if (s.budget !== null && spent + d.price > s.budget) continue;
      chosen.push(d);
      spent += d.price;
    }
    const dropped: Tasting["dropped"] = [];
    for (const d of pool) {
      if (chosen.includes(d)) continue;
      const r = why(d, s) ?? (s.budget !== null && fits.includes(d) ? "budget" : null);
      if (r) dropped.push({ dishId: d.id, reason: r });
    }
    let wider: string[] = [];
    if (chosen.length < s.kinds) {
      const wide = menu
        .filter((d) => !pool.includes(d) && !d.alcohol && (d.course === "starter" || d.course === "snack") && (MUMBAI_CUISINES as readonly string[]).includes(d.cuisine) && !why(d, s))
        .sort((a, b) => rank(b, s.people) - rank(a, s.people));
      wider = wide.map((d) => d.id).slice(0, 3);
      if (s.widen) {
        for (const d of wide) {
          if (chosen.length >= s.kinds) break;
          chosen.push(d);
          spent += d.price;
        }
        wider = [];
      }
    }
    const ids = chosen.map((d) => d.id);
    turn.tasting = { dishIds: ids, asked: s.kinds, total: spent, ...share(ids, byId, s.people), left: s.budget !== null ? s.budget - spent : null, dropped, wider };
    turn.allowed = [...new Set([...ids, ...dropped.map((x) => x.dishId), ...wider])];
    turn.inDraft = inDraft([...ids, ...dropped.map((x) => x.dishId)]);
    turn.action = ids.length ? add(ids.map((id) => ({ dishId: id, qty: 1, prep: null })), ids.length < s.kinds) : { kind: "menu" };
    if (wider.length) turn.more.push("widen");
    return turn;
  }

  if (s.goal === "discover") {
    const pool = scopePool(s, menu).filter((d) => !why(d, s)).sort((a, b) => rank(b, s.people) - rank(a, s.people));
    const fresh = pool.filter((d) => !s.seen.includes(d.id));
    const lead = fresh[0] ?? null;
    if (!lead) return turn;
    turn.lead = lead.id;
    const sameKind = (d: Dish) => (CONTENT[d.id]?.kinds ?? []).some((k) => CONTENT[lead.id]?.kinds?.includes(k));
    const partner = pool.find((d) => d !== lead && sameKind(d)) ?? pool.find((d) => d !== lead) ?? null;
    turn.partner = partner?.id ?? null;
    turn.allowed = [lead.id, ...(partner ? [partner.id] : [])];
    turn.action = partner ? { kind: "compare", dishIds: [lead.id, partner.id] } : add([{ dishId: lead.id, qty: 1, prep: null }]);
    turn.more = [...(fresh.length > 1 ? (["another"] as const) : []), ...(partner ? (["add-one"] as const) : [])];
    return turn;
  }

  return turn;
}
