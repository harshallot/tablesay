import { MENU, type Allergen, type Dish } from "../data/menu";

/** What the table told us, from taps or typing. Everything here is checked in code, not by the model. */
export interface Party {
  nonveg: number;
  veg: number;
  jain: number;
  vegan: number;
  kids: number; // children, counted inside the groups above
  budget: number | null; // total for the table in rupees
  spice: "mild" | "medium" | "hot";
  avoid: Allergen[];
  note: string; // anything typed that the taps don't cover
}

export const EMPTY_PARTY: Party = { nonveg: 2, veg: 0, jain: 0, vegan: 0, kids: 0, budget: null, spice: "medium", avoid: [], note: "" };

export const headcount = (p: Party) => p.nonveg + p.veg + p.jain + p.vegan;

/** Whether one dish suits one kind of eater. */
export function suits(d: Dish, who: "nonveg" | "veg" | "jain" | "vegan" | "kid"): boolean {
  switch (who) {
    case "nonveg":
      return true;
    case "veg":
      return d.diet === "veg";
    case "jain":
      return d.diet === "veg" && d.jain;
    case "vegan":
      return d.diet === "veg" && d.vegan;
    case "kid":
      return d.kid && d.spice <= 1;
  }
}

/** Who at this table can eat a dish, as short labels. */
export function eaters(d: Dish, p: Party): string[] {
  const out: string[] = [];
  if (p.nonveg && suits(d, "nonveg")) out.push("Non-veg");
  if (p.veg && suits(d, "veg")) out.push("Veg");
  if (p.jain && suits(d, "jain")) out.push("Jain");
  if (p.vegan && suits(d, "vegan")) out.push("Vegan");
  if (p.kids && suits(d, "kid")) out.push("Kids");
  return out;
}

const SPICE_MAX = { mild: 1, medium: 2, hot: 3 } as const;

/**
 * The shortlist the model is allowed to pick from. Hard rules (allergens the table avoids,
 * dishes nobody here can eat, too spicy) are applied here, so the model never sees those dishes.
 */
export function shortlist(p: Party): Dish[] {
  return MENU.filter((d) => {
    if (d.allergens.some((a) => p.avoid.includes(a))) return false;
    if (eaters(d, p).length === 0) return false;
    if (d.spice > SPICE_MAX[p.spice]) return false;
    if (d.course === "kids" && p.kids === 0) return false;
    return true;
  });
}

/** One line per dish, short, so the model reads little. */
export function menuLines(dishes: Dish[]): string {
  return dishes
    .map((d) => {
      const tags = [d.diet, d.jain ? "jain-ok" : "", d.vegan ? "vegan" : "", d.kid ? "kid-ok" : "", `spice${d.spice}`, `serves${d.serves}`]
        .filter(Boolean)
        .join(",");
      return `${d.id}|${d.name}|${d.course}|₹${d.price}|${tags}|${d.desc}`;
    })
    .join("\n");
}

export function describeParty(p: Party): string {
  const parts = [
    `${headcount(p)} people`,
    p.nonveg ? `${p.nonveg} eat non-veg` : "",
    p.veg ? `${p.veg} vegetarian` : "",
    p.jain ? `${p.jain} Jain (no onion, garlic or root vegetables)` : "",
    p.vegan ? `${p.vegan} vegan` : "",
    p.kids ? `${p.kids} of them are kids` : "",
    p.budget ? `budget about ₹${p.budget} for the whole table, before taxes` : "no fixed budget",
    `spice: ${p.spice}`,
    p.avoid.length ? `avoid: ${p.avoid.join(", ")}` : "",
  ].filter(Boolean);
  return parts.join("; ") + (p.note.trim() ? `\nThey also said: "${p.note.trim().slice(0, 300)}"` : "");
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1, an: 1 };
const num = (s: string) => (/^\d+$/.test(s) ? parseInt(s, 10) : WORDS[s.toLowerCase()] ?? NaN);

/** Reads a typed sentence like "6 of us, ₹3000, two Jain, one kid" into taps. Best effort; taps stay editable. */
export function parseNote(text: string, base: Party): Party {
  const t = text.toLowerCase();
  const next: Party = { ...base, note: text };
  const N = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an)";
  const grab = (re: RegExp) => {
    const m = t.match(re);
    return m ? num(m[1]) : NaN;
  };
  const total = grab(new RegExp(`${N}\\s*(?:of us|people|persons|pax|guests|adults)`));
  const jain = grab(new RegExp(`${N}\\s*jain`));
  const vegan = grab(new RegExp(`${N}\\s*vegans?`));
  const veg = grab(new RegExp(`${N}\\s*(?:veg(?:etarian)?s?)\\b(?!an)`));
  const kids = grab(new RegExp(`${N}\\s*(?:kids?|child(?:ren)?|toddlers?)`));
  const budget = t.match(/(?:₹|rs\.?|inr|budget(?: of)?)\s*([\d,]{3,})/);
  if (!isNaN(jain)) next.jain = jain;
  if (!isNaN(vegan)) next.vegan = vegan;
  if (!isNaN(veg)) next.veg = veg;
  if (!isNaN(kids)) next.kids = kids;
  if (budget) next.budget = parseInt(budget[1].replace(/,/g, ""), 10);
  const nonvegCount = grab(new RegExp(`${N}\\s*(?:non[- ]?veg(?:etarians?)?|meat eaters?)`));
  if (!isNaN(nonvegCount)) next.nonveg = nonvegCount;
  if (!isNaN(total)) next.nonveg = Math.max(0, total - next.jain - next.vegan - next.veg);
  else if (isNaN(nonvegCount) && [jain, vegan, veg].some((x) => !isNaN(x))) next.nonveg = 0;
  if (/\ball veg|\bpure veg|\bno meat|\bvegetarian table/.test(t)) {
    next.veg += next.nonveg;
    next.nonveg = 0;
  }
  if (/\bmild|\bno spice|not spicy|less spicy/.test(t)) next.spice = "mild";
  else if (/\bspicy|\bhot\b|extra spice/.test(t)) next.spice = "hot";
  const avoid = new Set(next.avoid);
  if (/nut/.test(t)) avoid.add("nuts");
  if (/gluten|celiac|coeliac/.test(t)) avoid.add("gluten");
  if (/dairy|lactose/.test(t)) avoid.add("dairy");
  if (/shellfish|prawn allerg|seafood allerg/.test(t)) avoid.add("shellfish");
  next.avoid = [...avoid];
  return next;
}
