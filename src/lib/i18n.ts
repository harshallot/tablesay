// The guest's language. English only for now (Hinglish is read as English). Dish names stay as the
// restaurant writes them. An older visit may have saved "es" on this phone: it is read as English and
// the stale setting is removed, and the table's order is never touched by it.
import { RESTAURANT } from "../data/theme";

export type Lang = "en";
const KEY = `${RESTAURANT.storagePrefix}:lang`;
let lang: Lang = "en";
let loaded = false;
const subs = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const v = localStorage.getItem(KEY);
    if (v !== null && v !== "en") localStorage.removeItem(KEY);
  } catch {
    /* private mode: English */
  }
}

export function getLang(): Lang {
  load();
  return lang;
}
export function setLang(next: Lang) {
  load();
  if (next !== "en" || next === lang) return;
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* keep it for this visit */
  }
  subs.forEach((f) => f());
}
/** Calls `f` whenever the language changes; returns the unsubscribe. */
export function subscribeLang(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
/** Test hook. */
export function __resetLang() {
  lang = "en";
  loaded = false;
}

const rupee = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const en = {
  language: "Language",
  table: (t: string) => `Table ${t}`,
  helpTitle: "Help us order",
  helpLine: "Ask anything, or tell us who's eating and what you're in the mood for.",
  helpExample: "“Three of us. What's good here?”",
  talk: "Tap to talk",
  type: "Ask or type",
  menu: "Menu",
  back: "Back",
  close: "Close",
  searchPlaceholder: "Search paneer, vada pav, lassi…",
  filters: { veg: "Veg", jain: "Jain", vegan: "Vegan", saved: "Saved" },
  yourOrder: "Your order",
  items: (n: number) => `${n} ${plural(n, "item", "items")}`,
  // dish detail
  forPeople: (min: number, max: number) => `for ${min === max ? min : `${min}–${max}`} ${plural(max, "person", "people")}`,
  heat: { none: "Not spicy", mild: "Mild", medium: "Medium heat", hot: "Spicy", "n/a": "" } as Record<string, string>,
  pieces: (n: number) => `${n} ${plural(n, "piece", "pieces")}`,
  requestJain: "Request Jain preparation",
  requestVegan: "Request vegan preparation",
  jainRequested: "Jain preparation requested",
  veganRequested: "Vegan preparation requested",
  change: "Change",
  confirmPrep: "Confirm the preparation with your server.",
  allergenLine: (list: string) => `${list} ${list.includes(",") ? "are" : "is"} listed. Check allergies with your server.`,
  noAllergenLine: "No allergens listed. That isn't a guarantee, so check allergies with your server.",
  allergyHeld: (allergen: string) => `Someone at your table mentioned a ${allergen} allergy, and ${allergen} is listed here. Ask your server before ordering.`,
  addPlate: (n: number, prep: "jain" | "vegan" | null, price: number) =>
    `Add ${n} ${prep === "jain" ? "Jain " : prep === "vegan" ? "vegan " : ""}${plural(n, "plate", "plates")} · ${rupee(price)}`,
  addBar: "Add to bar tally",
  addNote: "Adds to your draft. Show it to your server.",
  prepNote: "The request stays on this plate in your draft.",
  changeQty: "Change quantity",
  save: "Save idea",
  saved: "Saved",
  notToday: "Not available today.",
  added: (n: number, name: string, prep: string) => `${n} × ${name} added${prep}`,
  prepTag: { jain: " · Jain preparation", vegan: " · vegan preparation" },
  photoRef: "Reference photo",
  // order and server
  showServer: "Show my server",
  forServer: "For your server",
  serverGuide: "Show this to your server. This order hasn't been sent to the kitchen.",
  backToOrder: "Back to my order",
  foodSubtotal: "Food subtotal",
  awaitingKitchen: "Requested · kitchen to confirm",
  draftOnly: "This is a draft on this phone. Show it to your server to place the order.",
  // guide
  askPlaceholder: "Ask about a dish, a budget, or say what you'd like",
  ask: "Ask",
  people: (n: number) => `${n} ${plural(n, "person", "people")}`,
  upTo: (n: number) => `Up to ${rupee(n)} in all`,
  mild: "Mild",
  allergy: (a: string) => `${a} allergy`,
  removeContext: (what: string) => `Remove: ${what}`,
  seeAnother: "See another dish",
  addToOrder: "Add to order",
  compareWith: (name: string) => `Compare with ${name}`,
  tryBoth: "Try both",
  addTheN: (n: number, price: number) => `Add the ${n} dishes · ${rupee(price)}`,
  addOnly: (name: string, price: number) => `Add only the ${name} · ${rupee(price)}`,
  addN: (n: number, price: number) => `Add ${n} to the order · ${rupee(price)}`,
  addOne: (price: number) => `Add 1 plate · ${rupee(price)}`,
  budgetLeft: (n: number) => `${rupee(n)} of the budget left.`,
  justBrowsing: "You're only looking at the menu.",
  notSent: "Nothing is sent to the kitchen.",
  orderUnchanged: "We haven't changed your order.",
  keepBrowsing: "You can keep looking at the menu.",
  savedOnPhone: "The order is saved on this phone. Show it to your server to order.",
  each: (n: number, price: number) => `${rupee(price)} each`,
  perPerson: (n: number) => `${n} each`,
  bitesTotal: (n: number) => `That's ${n} pieces to share. It's a light tasting.`,
  tastingShare: (each: number) => `${each} of each per person`,
  guideDiscover: "A first taste of Mumbai",
  guideCompare: "How they differ",
  guideOnly: "One dish still fits",
  guideOnlyMild: "Only one is mild",
  startWith: "If you'd like something mild, start with this one.",
  tasteEach: (n: number) => `To taste, that's ${n} each.`,
  overLimit: (over: number, limit: number) => `This goes ${rupee(over)} over your ${rupee(limit)} limit.`,
  inspect: "Choose one to look at",
  view: "View",
  bothPieces: (n: number) => `Both come as ${n} pieces.`,
  heatLabel: "Heat",
  priceLabel: "Price",
  tasteLabel: "Taste",
  tastingTitle: (n: number) => n === 1 ? "One dish to taste" : `${["Two", "Three", "Four"][n - 2] ?? "A few"} ways to taste`,
  forN: (n: number) => `For ${n}`,
  howToEat: "How to eat it",
  whatIs: (term: string) => `What is ${term}?`,
  onlyOneLeft: (n: number, asked: number) => (n === 0 ? "None of these fit now" : `Only ${n} of the ${asked} fits now`),
  droppedBecause: (name: string, heat: string) => `${name} is ${heat.toLowerCase()}, so it's out.`,
  widenAsk: "Would you like another mild snack as well as the chaat?",
  widenLink: "See more mild snacks",
  inOrderAlready: (names: string) => `${names} is already in your order.`,
  direct: (n: number, name: string) => `${n} × ${name}`,
  oneEach: "One per person",
  quantity: "Quantity",
  // allergy hold
  checkKitchen: "Check with the kitchen",
  allergyLead: (allergen: string, dish: string) => `The menu lists ${allergen} for ${dish}.`,
  allergyBody: "Our allergen notes aren't verified, so we've put this on hold. No dishes were added.",
  showQuestion: "Show the question to your server",
  staffQuestion: (allergen: string, dish: string) =>
    `A guest at this table has a ${allergen} allergy. Our notes list ${allergen} for ${dish}. Please check the ingredients and cross-contact with the kitchen before this is ordered.`,
  showYourServer: "Show your server",
  guestNote: "Your list is unchanged. The server will check with the kitchen.",
  // states
  thinking: "Putting this together…",
  arrangedAI: "Arranged with AI from our menu",
  arrangedLocal: "Arranged on this phone from our menu",
  offlineNote: "We couldn't reach our assistant, so this comes from the menu on this phone.",
  unsupportedTitle: "We can read English or Hinglish for now",
  unsupportedBody: "Nothing was added to your order. Try it in English or Hinglish, or browse the full menu.",
  typeAgain: "Type it again",
  viewFullMenu: "View full menu",
  priceChanged: (name: string) => `${name}'s price has changed. Check the new price before adding.`,
  unavailable: (name: string) => `${name} isn't available right now.`,
  alreadyAdded: "Already added.",
  addedToOrder: "Added to your order.",
  undo: "Undo",
  planInstead: "Plan a round for the whole table",
  nothingFound: "We couldn't match that to the menu. Try a dish name, or browse the menu.",
  startOver: "Start over",
  dishNotOnMenu: "That dish isn't on today's menu.",
  identifyLead: (name: string) => name,
};

export type Strings = typeof en;

const STRINGS: Record<Lang, Strings> = { en };
export const strings = (l: Lang): Strings => STRINGS[l];

/** Allergen names as the guest reads them. */
export const ALLERGEN_WORDS: Record<Lang, Record<string, string>> = {
  en: { milk: "milk", wheat: "wheat", soy: "soy", egg: "egg", tree_nut: "tree nuts", mustard: "mustard", sesame: "sesame", peanut: "peanut", fish: "fish", crustacean: "shellfish", barley: "barley", gluten: "gluten", mollusc: "molluscs", celery: "celery", sulphite: "sulphites" },
};
export { rupee };
