// A small, high-precision safety net under stage A. Its only power is hold and ask: it never routes a request and
// never rewrites one. It looks for the words that matter most (numbers, "vegan", "Jain", "allergy", allergen
// names) and reports any the reply's evidence doesn't cover. An uncovered allergy holds the whole table.

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, dozen: 12, half: 0.5, couple: 2, pair: 2,
};

/** Allergen words and the catalogue allergen they mean. "nuts" alone could be either kind, so it means both. */
export const ALLERGENS: Record<string, string[]> = {
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"],
  nut: ["tree_nut", "peanut"], nuts: ["tree_nut", "peanut"],
  cashew: ["tree_nut"], cashews: ["tree_nut"], almond: ["tree_nut"], almonds: ["tree_nut"], pistachio: ["tree_nut"],
  pistachios: ["tree_nut"], walnut: ["tree_nut"], walnuts: ["tree_nut"],
  milk: ["milk"], dairy: ["milk"], lactose: ["milk"],
  gluten: ["wheat"], wheat: ["wheat"],
  egg: ["egg"], eggs: ["egg"],
  fish: ["fish"],
  shellfish: ["crustacean"], prawn: ["crustacean"], prawns: ["crustacean"], shrimp: ["crustacean"], crab: ["crustacean"], lobster: ["crustacean"],
  sesame: ["sesame"], soy: ["soy"], soya: ["soy"], mustard: ["mustard"],
};

const words = (s: string) => s.toLowerCase().replace(/(\d),(\d)/g, "$1$2").match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];

function numbersIn(s: string): Set<number> {
  const out = new Set<number>();
  for (const w of words(s)) {
    if (/^\d/.test(w)) out.add(Number(w));
    else if (w in NUMBER_WORDS) out.add(NUMBER_WORDS[w]);
  }
  return out;
}

export interface Coverage {
  /** The input's safety words that no evidence covers, as said. */
  uncovered: string[];
  /** Catalogue allergens behind uncovered allergy words; "unspecified" when only "allergy" was said. */
  allergens: string[];
}

/**
 * Compares the diner's words with the evidence of every change and audience. An allergen is covered only by an
 * allergy restriction or exclusion that mentions it; the other words by any evidence that contains them.
 */
export function coverage(input: string, evidence: string[], allergyEvidence: string[]): Coverage {
  const said = words(input);
  // A dish word like "prawns" is an order, not an allergy. Allergen names count only in a sentence that also
  // says allergy, intolerance, avoid, can't have, no or without.
  const cued = new Set(
    input
      .split(/[.!?;\n]+/)
      .filter((x) => /\b(allerg\w*|intoleran\w*|avoid\w*|can'?t (?:have|eat)|cannot (?:have|eat)|no|without|free)\b/i.test(x))
      .flatMap(words),
  );
  const ev = evidence.join(" \n ");
  const evWords = new Set(words(ev));
  const evNums = numbersIn(ev);
  const allergyWords = new Set(words(allergyEvidence.join(" ")));
  const uncovered: string[] = [];
  const allergens = new Set<string>();
  const add = (w: string) => !uncovered.includes(w) && uncovered.push(w);

  for (const w of said) {
    if (/^\d/.test(w) || w in NUMBER_WORDS) {
      const n = /^\d/.test(w) ? Number(w) : NUMBER_WORDS[w];
      // "half of us" or "a couple" are counts too, but only when the reply used no number at all.
      if (["half", "couple", "pair", "dozen"].includes(w) ? evNums.size === 0 && !evWords.has(w) : !evNums.has(n) && !evWords.has(w)) add(w);
    } else if (w === "vegan" || w === "jain") {
      if (!evWords.has(w)) add(w);
    } else if (w.startsWith("allerg")) {
      if (!allergyEvidence.length) {
        add(w);
        allergens.add("unspecified");
      }
    } else if (w in ALLERGENS && cued.has(w)) {
      if (!allergyWords.has(w)) {
        add(w);
        for (const a of ALLERGENS[w]) allergens.add(a);
      }
    }
  }
  // An allergen named makes "unspecified" redundant.
  if (allergens.size > 1) allergens.delete("unspecified");
  return { uncovered, allergens: [...allergens] };
}

/** The catalogue allergens a stage A value names ("cashews" → tree_nut), or the value itself when unknown. */
export function normalizeAllergen(value: string): string[] {
  const w = words(value);
  const hits = new Set<string>();
  for (const x of w) for (const a of ALLERGENS[x] ?? []) hits.add(a);
  if (hits.size) return [...hits];
  const v = value.trim().toLowerCase().replace(/\s+/g, "_");
  return v ? [v] : [];
}
