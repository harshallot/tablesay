// Restaurant-approved words about a few dishes, for the guided views. Edit freely: layout never depends on
// which dishes are here, and a dish without an entry simply shows its menu description.
// Every line must be true of the dish as the menu describes it. No stories, waits, offers or popularity.
import type { Lang } from "../lib/i18n";

type Text = Record<Lang, string>;

export interface DishContent {
  /** What it tastes like, in a sentence. */
  taste: Text;
  /** A short contrast line, used when two dishes are compared side by side. */
  short?: Text;
  /** How to eat it, when that helps a first-timer. */
  eat?: Text;
  /** What the dish is, when the name misleads. */
  identity?: Text;
  /** Kinds the guide may group by. */
  kinds?: ("chaat" | "street" | "maharashtrian" | "coastal")[];
}

export const CONTENT: Record<string, DishContent> = {
  "dahi-puri": {
    taste: {
      en: "Crisp hollow puris filled with potato, then sweet curd, green chutney and tangy tamarind.",
    },
    short: { en: "Mild, with sweet curd and tamarind." },
    eat: {
      en: "Eat each shell in one bite, before the curd softens it.",
    },
    kinds: ["chaat", "street"],
  },
  "sev-puri": {
    taste: {
      en: "Flat puris topped with potato, chutneys, onion and raw mango, under a shower of crunchy sev.",
    },
    short: { en: "Medium heat, with raw mango and sev." },
    eat: { en: "Eat it soon after it arrives, while the sev is crisp." },
    kinds: ["chaat", "street"],
  },
  "vada-pav": {
    taste: {
      en: "A hot potato vada in soft pav, with dry garlic chutney and a fried chilli.",
    },
    short: { en: "Medium heat, hot and filling." },
    kinds: ["street"],
  },
  "bombil-fry": {
    taste: {
      en: "Three fillets coated in semolina and fried till crisp, delicate inside.",
    },
    identity: {
      en: "Bombil is fish. “Bombay duck” is an old English name for it.",
    },
    kinds: ["coastal"],
  },
  "sabudana-vada": {
    taste: {
      en: "Golden sago and potato patties with crushed peanuts and cumin.",
    },
    kinds: ["maharashtrian"],
  },
  "kothimbir-vadi": {
    taste: {
      en: "Coriander and besan squares, steamed and then fried till the edges crunch.",
    },
    kinds: ["maharashtrian"],
  },
  "pav-bhaji": {
    taste: {
      en: "Potato, tomato and peas mashed on the tawa with butter, with two pav.",
    },
    kinds: ["street"],
  },
  "paneer-tikka": {
    taste: {
      en: "Hung-curd paneer, peppers and onion, charred in the tandoor, with mint chutney.",
    },
  },
};

/** Words worth explaining behind a link, keyed by the word as it appears in a dish name. */
export const GLOSSARY: Record<string, Text> = {
  sev: {
    en: "Thin, crunchy noodles of fried chickpea flour, scattered on top.",
  },
  pav: { en: "A soft bread roll." },
};

/** Regions the guide understands as "where the food is from". */
export const MUMBAI_CUISINES = ["mumbai", "maharashtrian", "coastal"] as const;
