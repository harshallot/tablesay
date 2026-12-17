// The guest's language. English by default; Spanish when they pick it or write in it.
// Dish names stay as the restaurant writes them. Saved on this phone, apart from the table's order,
// so a change of language never touches the draft.
import { RESTAURANT } from "../data/theme";

export type Lang = "en" | "es";
const KEY = `${RESTAURANT.storagePrefix}:lang`;
let lang: Lang = "en";
let loaded = false;
const subs = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const v = localStorage.getItem(KEY);
    if (v === "es" || v === "en") lang = v;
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
  if (next === lang) return;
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
  filters: { veg: "Veg", jain: "Jain", vegan: "Vegan", mild: "Not spicy", saved: "Saved" },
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

const es: Strings = {
  language: "Idioma",
  table: (t) => `Mesa ${t}`,
  helpTitle: "Os ayudamos a pedir",
  helpLine: "Preguntad lo que queráis, o decidnos cuántos sois y qué os apetece.",
  helpExample: "“Somos tres. ¿Qué se come en Bombay?”",
  talk: "Hablar",
  type: "Preguntar o escribir",
  menu: "Carta",
  back: "Volver",
  close: "Cerrar",
  searchPlaceholder: "Buscar paneer, vada pav, lassi…",
  filters: { veg: "Vegetariano", jain: "Jain", vegan: "Vegano", mild: "Sin picante", saved: "Guardados" },
  yourOrder: "Vuestro pedido",
  items: (n) => `${n} ${plural(n, "plato", "platos")}`,
  forPeople: (min, max) => `para ${min === max ? min : `${min}–${max}`} ${plural(max, "persona", "personas")}`,
  heat: { none: "Sin picante", mild: "Poco picante", medium: "Picante medio", hot: "Picante", "n/a": "" },
  pieces: (n) => `${n} ${plural(n, "unidad", "unidades")}`,
  requestJain: "Pedir preparación jain",
  requestVegan: "Pedir preparación vegana",
  jainRequested: "Preparación jain pedida",
  veganRequested: "Preparación vegana pedida",
  change: "Cambiar",
  confirmPrep: "Confirmad la preparación con el camarero.",
  allergenLine: (list) => `Figura ${list}. Consultad las alergias con el camarero.`,
  noAllergenLine: "No figura ningún alérgeno. No es una garantía: consultad las alergias con el camarero.",
  allergyHeld: (allergen) => `Alguien de la mesa ha mencionado una alergia a ${allergen}, y aquí figura ${allergen}. Preguntad al camarero antes de pedir.`,
  addPlate: (n, prep, price) => `Añadir ${n} ${plural(n, "plato", "platos")}${prep === "jain" ? " jain" : prep === "vegan" ? " veganos" : ""} · ${rupee(price)}`,
  addBar: "Añadir a la cuenta del bar",
  addNote: "Se añade a vuestro borrador. Enseñádselo al camarero.",
  prepNote: "La petición se queda en este plato del borrador.",
  changeQty: "Cambiar cantidad",
  save: "Guardar idea",
  saved: "Guardado",
  notToday: "Hoy no está disponible.",
  added: (n, name, prep) => `${n} × ${name} añadido${prep}`,
  prepTag: { jain: " · preparación jain", vegan: " · preparación vegana" },
  photoRef: "Foto de referencia",
  showServer: "Enseñar al camarero",
  forServer: "Para el camarero",
  serverGuide: "Para enseñar al camarero. Este pedido aún no se ha enviado a cocina.",
  backToOrder: "Volver a mi pedido",
  foodSubtotal: "Subtotal de comida",
  awaitingKitchen: "Pedida · cocina debe confirmar",
  draftOnly: "Es un borrador en este teléfono. Enseñádselo al camarero para pedir.",
  askPlaceholder: "Preguntad por un plato, un presupuesto o lo que os apetece",
  ask: "Preguntar",
  people: (n) => `${n} ${plural(n, "persona", "personas")}`,
  upTo: (n) => `Hasta ${rupee(n)} en total`,
  mild: "Suave",
  allergy: (a) => `Alergia: ${a}`,
  removeContext: (what) => `Quitar: ${what}`,
  seeAnother: "Ver otro plato",
  addToOrder: "Añadir al pedido",
  compareWith: (name) => `Comparar con ${name}`,
  tryBoth: "Probar los dos",
  addTheN: (n, price) => `Añadir los ${n} platos · ${rupee(price)}`,
  addOnly: (name, price) => `Añadir solo el ${name} · ${rupee(price)}`,
  addN: (n, price) => `Añadir ${n} al pedido · ${rupee(price)}`,
  addOne: (price) => `Añadir 1 plato · ${rupee(price)}`,
  budgetLeft: (n) => `Quedan ${rupee(n)} del presupuesto.`,
  justBrowsing: "Solo estáis explorando la carta.",
  notSent: "No se enviará a cocina.",
  orderUnchanged: "No hemos cambiado vuestro pedido.",
  keepBrowsing: "Podéis seguir mirando la carta.",
  savedOnPhone: "El pedido se guarda en este teléfono. Enseñádselo al camarero para pedir.",
  each: (_n, price) => `${rupee(price)} por unidad`,
  perPerson: (n) => `${n} cada uno`,
  bitesTotal: (n) => `Son ${n} bocados para compartir. Es una degustación ligera.`,
  tastingShare: (each) => `${each === 1 ? "Uno" : each === 2 ? "Dos" : each} de cada tipo por persona`,
  guideDiscover: "Un primer bocado de Bombay",
  guideCompare: "En qué se diferencian",
  guideOnly: "Un plato sigue encajando",
  guideOnlyMild: "Solo uno es suave",
  startWith: "Si queréis algo suave, os propongo empezar con este.",
  tasteEach: (n) => `Para probar, os tocan ${n === 1 ? "uno" : n === 2 ? "dos" : n} a cada uno.`,
  overLimit: (over, limit) => `Os pasaríais ${rupee(over)} de vuestro límite de ${rupee(limit)}.`,
  inspect: "Elegid uno para verlo",
  view: "Ver",
  bothPieces: (n) => `Los dos traen ${n} unidades.`,
  heatLabel: "Picante",
  priceLabel: "Precio",
  tasteLabel: "Sabor",
  tastingTitle: (n) => n === 1 ? "Un plato para probar" : `${["Dos", "Tres", "Cuatro"][n - 2] ?? "Varias"} formas de probar`,
  forN: (n) => `Para ${n}`,
  howToEat: "Cómo se come",
  whatIs: (term) => `¿Qué es el ${term}?`,
  onlyOneLeft: (n, asked) => (n === 0 ? "Ahora no encaja ninguno" : n === 1 ? "Solo uno encaja ahora" : `Solo encajan ${n} de ${asked}`),
  droppedBecause: (name, heat) => `${name} es de ${heat.toLowerCase()}, así que queda fuera.`,
  widenAsk: "¿Os apetece probar otro aperitivo suave además del chaat?",
  widenLink: "Ver más aperitivos suaves",
  inOrderAlready: (names) => `${names} ya está en vuestro pedido.`,
  direct: (n, name) => `${n} × ${name}`,
  oneEach: "Una unidad por persona",
  quantity: "Cantidad",
  checkKitchen: "Consultad con cocina",
  allergyLead: (allergen, dish) => `La carta indica ${allergen} en el ${dish}.`,
  allergyBody: "Nuestras notas de alérgenos no están verificadas, así que lo dejamos en espera. No se ha añadido ningún plato.",
  showQuestion: "Mostrar la pregunta al camarero",
  staffQuestion: en.staffQuestion,
  showYourServer: "Enseñad esto al camarero",
  guestNote: "Vuestra lista no ha cambiado. El camarero lo consultará con cocina.",
  thinking: "Preparándolo…",
  arrangedAI: "Organizado con IA a partir de la carta",
  arrangedLocal: "Organizado en este teléfono a partir de la carta",
  offlineNote: "No hemos podido contactar con el asistente; esto sale de la carta de este teléfono.",
  priceChanged: (name) => `El precio del ${name} ha cambiado. Revisadlo antes de añadir.`,
  unavailable: (name) => `${name} no está disponible ahora.`,
  alreadyAdded: "Ya está añadido.",
  addedToOrder: "Añadido a vuestro pedido.",
  undo: "Deshacer",
  planInstead: "Planificar una ronda para toda la mesa",
  nothingFound: "No lo hemos encontrado en la carta. Probad con el nombre de un plato o mirad la carta.",
  startOver: "Empezar de nuevo",
  dishNotOnMenu: "Ese plato no está en la carta de hoy.",
  identifyLead: (name) => name,
};

const STRINGS: Record<Lang, Strings> = { en, es };
export const strings = (l: Lang): Strings => STRINGS[l];

/** Allergen names as the guest reads them. */
export const ALLERGEN_WORDS: Record<Lang, Record<string, string>> = {
  en: { milk: "milk", wheat: "wheat", soy: "soy", egg: "egg", tree_nut: "tree nuts", mustard: "mustard", sesame: "sesame", peanut: "peanut", fish: "fish", crustacean: "shellfish", barley: "barley", gluten: "gluten", mollusc: "molluscs", celery: "celery", sulphite: "sulphites" },
  es: { milk: "leche", wheat: "trigo", soy: "soja", egg: "huevo", tree_nut: "frutos secos", mustard: "mostaza", sesame: "sésamo", peanut: "cacahuete", fish: "pescado", crustacean: "marisco", barley: "cebada", gluten: "gluten", mollusc: "moluscos", celery: "apio", sulphite: "sulfitos" },
};
export { rupee };
