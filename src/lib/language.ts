// Tablesay reads English only. A request in another language is never guessed at: the caller shows
// "We can read English for now" and reads nothing from it. The test is how much of the request is
// English or a dish name, so no other language's words are listed here.
import { MENU } from "../data/menu";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const ENGLISH = new Set(`a about add added after again all allergic allergy also am an and another any anything are around as ask at
avoid bad be because before best better big bill bit both bowl bowls bread breads bring but by can cannot cant check cheap cheaper
choose cold come could course crispy crunchy cup cups curry dairy decide desserts dessert did different dinner dish dishes do does
dont drink drinks each eat eaters eating egg eggs else enough even every everyone everything extra fine first fish for four free
friends from full get give glass glasses go good got gram grams had half has have he heavy her here hers high him his hot how
hungry i ill im in instead is it its just keep kid kids kind kinds know large later least leave less let light like little lot
lots love lunch made make many maybe me meal meat medium mild milk mine more most much must my myself need new next nice no non
none not nothing now nut nuts of off ok okay on once one only or order ordered other others our ours out over people per person
piece pieces plate plates please plus portion portions price protein quick rather really regular rest rice round same say second
see serve served serves server share shared should show side six small so some someone something soon sorry spice spicy split
starter starters still such suggest sure sweet table take taste tell than thank thanks that the their them then there these they
thing things think third this those three to today together too total try two under up us use usual very veg vegan vegetarian
waiter want wanted wants was water way we well were what whats when where which while who whole why will with without would yes
you your yours zero five seven eight nine ten eleven twelve twenty hundred thousand rupees rs inr budget mains main snacks dessert
jain chicken paneer starters drinks breads cheese butter fried grilled smoky tandoori creamy tangy sour sweet salty savoury
recommend recommended ideas idea options option compare versus vs difference between surprise anyway already ok hi hello hey`.split(/\s+/));

let menuWords: Set<string> | null = null;
function dishWords(): Set<string> {
  if (!menuWords) {
    menuWords = new Set<string>();
    for (const d of MENU) for (const n of [d.name, ...d.aliases, d.category]) for (const w of fold(n).split(/[^\p{L}]+/u)) if (w.length > 1) menuWords.add(w);
  }
  return menuWords;
}

/**
 * True when a request is plainly not English: mostly another script, or mostly words that are neither
 * English nor on the menu. Short or unclear text is never refused, so a dish name alone still works.
 */
export function notEnglish(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, "");
  const latin = text.replace(/[^\p{Script=Latin}]/gu, "");
  if (letters.length >= 3 && latin.length < letters.length / 2) return true;
  const words = fold(text).replace(/['’]/g, "").split(/[^\p{L}]+/u).filter((w) => w.length > 1);
  if (words.length < 3) return false;
  const menu = dishWords();
  const known = (w: string) => ENGLISH.has(w) || ENGLISH.has(w.replace(/s$/, "")) || menu.has(w) || menu.has(w.replace(/s$/, ""));
  const unknown = words.filter((w) => !known(w)).length;
  return unknown >= 3 && unknown / words.length > 0.5;
}
