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
      es: "Puris huecos y crujientes rellenos de patata, con yogur dulce, chutney verde y tamarindo ácido.",
    },
    short: { en: "Mild, with sweet curd and tamarind.", es: "Suave, con yogur dulce y tamarindo." },
    eat: {
      en: "Eat each shell in one bite, before the curd softens it.",
      es: "Cada puri se come de un bocado, antes de que el yogur lo ablande.",
    },
    kinds: ["chaat", "street"],
  },
  "sev-puri": {
    taste: {
      en: "Flat puris topped with potato, chutneys, onion and raw mango, under a shower of crunchy sev.",
      es: "Puris planos con patata, chutneys, cebolla y mango verde, cubiertos de sev crujiente.",
    },
    short: { en: "Medium heat, with raw mango and sev.", es: "Picante medio, con mango verde y sev." },
    eat: { en: "Eat it soon after it arrives, while the sev is crisp.", es: "Se come en cuanto llega, mientras el sev está crujiente." },
    kinds: ["chaat", "street"],
  },
  "vada-pav": {
    taste: {
      en: "A hot potato vada in soft pav, with dry garlic chutney and a fried chilli.",
      es: "Un vada caliente de patata dentro de un pan pav, con chutney seco de ajo y una guindilla frita.",
    },
    short: { en: "Medium heat, hot and filling.", es: "Picante medio, caliente y saciante." },
    kinds: ["street"],
  },
  "bombil-fry": {
    taste: {
      en: "Three fillets coated in semolina and fried till crisp, delicate inside.",
      es: "Tres filetes rebozados en sémola y fritos hasta quedar crujientes, delicados por dentro.",
    },
    identity: {
      en: "Bombil is fish. “Bombay duck” is an old English name for it.",
      es: "El bombil es un pescado. “Bombay duck” es un antiguo nombre inglés.",
    },
    kinds: ["coastal"],
  },
  "sabudana-vada": {
    taste: {
      en: "Golden sago and potato patties with crushed peanuts and cumin.",
      es: "Croquetas doradas de sagú y patata con cacahuete triturado y comino.",
    },
    kinds: ["maharashtrian"],
  },
  "kothimbir-vadi": {
    taste: {
      en: "Coriander and besan squares, steamed and then fried till the edges crunch.",
      es: "Cuadrados de cilantro y harina de garbanzo, cocidos al vapor y fritos hasta que los bordes crujen.",
    },
    kinds: ["maharashtrian"],
  },
  "pav-bhaji": {
    taste: {
      en: "Potato, tomato and peas mashed on the tawa with butter, with two pav.",
      es: "Patata, tomate y guisantes machacados en la plancha con mantequilla, con dos panes pav.",
    },
    kinds: ["street"],
  },
  "paneer-tikka": {
    taste: {
      en: "Hung-curd paneer, peppers and onion, charred in the tandoor, with mint chutney.",
      es: "Paneer marinado en yogur con pimiento y cebolla, asado en el tandoor, con chutney de menta.",
    },
  },
};

/** Words worth explaining behind a link, keyed by the word as it appears in a dish name. */
export const GLOSSARY: Record<string, Text> = {
  sev: {
    en: "Thin, crunchy noodles of fried chickpea flour, scattered on top.",
    es: "Fideos finos y crujientes de harina de garbanzo frita, que se esparcen por encima.",
  },
  pav: { en: "A soft bread roll.", es: "Un panecillo blando." },
};

/** Regions the guide understands as "where the food is from". */
export const MUMBAI_CUISINES = ["mumbai", "maharashtrian", "coastal"] as const;
