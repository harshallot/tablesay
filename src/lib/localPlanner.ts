// A planner that needs no AI at all. It writes the same OpenUI Lang a model would, from rules,
// so the app works with no key and the demo never stalls on a network call.
import { DISH_BY_ID, jainOk, type Dish } from "../data/menu";
import { chooseDishes, eligible, type RoundCourse } from "./candidates";
import { headcount, kinds, planKinds, allergyGuests, type Party } from "./party";

export interface Mods { lessSpicy: boolean; moreChicken: boolean; cheaper: boolean }

/** Follow-up taps or typed asks become changes to the table. */
export function applyFollowUps(party: Party, followUps: string[]): { party: Party; mods: Mods } {
  const p: Party = { ...party, allergies: [...party.allergies] };
  const mods: Mods = { lessSpicy: false, moreChicken: false, cheaper: false };
  for (const raw of followUps) {
    const t = raw.toLowerCase();
    if (/less spic|milder|mild|kam teekha|no spice/.test(t)) {
      mods.lessSpicy = true;
      p.spice = "mild";
    }
    if (/spicier|more spic|teekha/.test(t) && !mods.lessSpicy) p.spice = "hot";
    if (/more chicken|chicken zyada|extra chicken/.test(t)) mods.moreChicken = true;
    if (/cheap|budget|kam paise|less money/.test(t)) mods.cheaper = true;
  }
  return { party: p, mods };
}

const q = (s: string) => JSON.stringify(s);
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const inWords = (n: number) => WORDS[n] ?? String(n);

function forWho(d: Dish, p: Party): string {
  const ks = planKinds(p);
  const fits = ks.filter((k) => k.ok(d));
  if (fits.length === ks.length) return "Everyone";
  if (fits.every((k) => k.key === "chicken" || k.key === "both")) return "Chicken lovers";
  if (fits.length === 1 && fits[0].key === "jain") return "Jain diners";
  return "Veg diners and anyone sharing";
}

function why(d: Dish): string {
  const first = d.desc.split(/[,.;]/)[0].trim();
  if (first.split(/\s+/).length <= 9) return first;
  const tex = d.textures[0] ? d.textures[0][0].toUpperCase() + d.textures[0].slice(1) : "";
  return [tex, d.spice === "hot" ? "with a kick" : d.spice === "none" || d.spice === "mild" ? "and mild" : "", d.ingredient && d.ingredient !== "mixed" ? d.ingredient : ""].filter(Boolean).join(", ").replace(", and", " and");
}

export function localPlan(party: Party, followUps: string[] = [], opts: { course?: RoundCourse; exclude?: string[]; liked?: string[]; previousRounds?: number } = {}): string {
  const { party: p, mods } = applyFollowUps(party, followUps);
  const course: RoundCourse = opts.course ?? (p.course === "mains" ? "mains" : "starters");
  const planP = mods.cheaper ? { ...p, budget: p.budget ?? 0 } : p;
  const exclude = [...(opts.exclude ?? [])];
  let { ids, overBudget } = chooseDishes(mods.cheaper ? { ...p, budget: null } : planP, course, exclude, opts.liked ?? [], opts.previousRounds ?? 0);
  if (mods.cheaper) {
    // Swap the dearest pick for the cheapest dish that suits the same groups.
    const pool = eligible(p, course, exclude);
    const dear = [...ids].sort((a, b) => DISH_BY_ID[b].price - DISH_BY_ID[a].price)[0];
    const ks = planKinds(p).filter((k) => k.ok(DISH_BY_ID[dear]));
    const alt = pool.filter((d) => !ids.includes(d.id) && d.price < DISH_BY_ID[dear].price && ks.every((k) => k.ok(d))).sort((a, b) => a.price - b.price)[0];
    if (alt) ids = ids.map((x) => (x === dear ? alt.id : x));
  }
  if (mods.moreChicken && !ids.some((id) => DISH_BY_ID[id].ingredient === "chicken" && ids.filter((x) => DISH_BY_ID[x].ingredient === "chicken").length > 1)) {
    const extra = eligible(p, course, exclude).find((d) => d.ingredient === "chicken" && !ids.includes(d.id));
    if (extra) ids = [...ids, extra.id];
  }

  const pool = eligible(p, course, exclude);
  const body: string[] = [];
  const pickIds = ids.map((id, i) => {
    const d = DISH_BY_ID[id];
    const swaps = pool.filter((x) => x.id !== id && !ids.includes(x.id) && planKinds(p).filter((k) => k.ok(d)).every((k) => k.ok(x)) && x.ingredient !== d.ingredient).slice(0, 2).map((x) => x.id);
    body.push(`p${i + 1} = DishPick(${q(id)}, 1, ${q(forWho(d, p))}, ${q(why(d))}${swaps.length ? `, [${swaps.map(q).join(", ")}]` : ""})`);
    return `p${i + 1}`;
  });
  const sections = ["c1"];
  body.unshift(`c1 = Course(${q(course === "mains" ? "Mains to share" : "To share first")}, [${pickIds.join(", ")}])`);

  if (course === "mains") {
    const breadsEach = p.hunger === "light" ? 1 : p.hunger === "hungry" ? 3 : 2;
    const people = planKinds(p).reduce((s, k) => s + k.count, 0);
    const jain = p.jain > 0;
    const bread = (jain ? ["butter-roti", "tandoori-roti"] : ["butter-roti", "garlic-naan"]).map((id) => DISH_BY_ID[id]).find((d) => d && eligible(p, "breads").includes(d));
    if (bread && people) {
      body.push(`b1 = DishPick(${q(bread.id)}, ${people * breadsEach}, "Everyone", ${q(`About ${inWords(breadsEach)} each, add more anytime`)}, ["tandoori-roti", "butter-naan"])`);
      body.push(`c2 = Course("Breads", [b1])`);
      sections.push("c2");
    }
  }

  const ks = planKinds(p);
  if (ks.length > 1) {
    const rows = ks.map((k, i) => {
      body.push(`r${i + 1} = ShareRow(${q(k.label)}, ${q(k.key)}, [${ids.filter((id) => k.ok(DISH_BY_ID[id])).map(q).join(", ")}])`);
      return `r${i + 1}`;
    });
    body.push(`share = ShareMap([${rows.join(", ")}])`);
    sections.push("share");
  }
  body.push(`bill = BillSplit("equal")`);
  sections.push("bill");

  const notes: [string, string][] = [];
  if (p.jain && ids.some((id) => DISH_BY_ID[id].jain === "on_request" && jainOk(DISH_BY_ID[id]))) notes.push(["jain", "Jain versions are made on request. Please confirm the change with your server."]);
  if (allergyGuests(p)) notes.push(["allergy", `We left out dishes listing ${p.allergies.map((a) => a.allergen.replace("_", " ")).join(", ")}, but our allergen notes aren't verified. The kitchen must confirm food for ${allergyGuests(p) === 1 ? "that guest" : "those guests"}.`]);
  if (overBudget) notes.push(["budget", "This is the leanest round that still gives everyone something, and it runs over your budget."]);
  if (course === "starters" && kinds(p).length && pool.length < 3) notes.push(["tip", "Only a few starters fit everyone. The full menu is still open below."]);
  notes.forEach(([kind, text], i) => {
    body.push(`n${i + 1} = Note(${q(kind)}, ${q(text)})`);
    sections.push(`n${i + 1}`);
  });
  const refine = [mods.lessSpicy ? "A bit spicier" : "Less spicy", restCount(p) ? "More chicken" : "Something crispy", "Make it cheaper"];
  body.push(`more = Refine([${refine.map(q).join(", ")}])`);
  sections.push("more");

  const n = headcount(p);
  const title = course === "mains" ? `Mains for ${inWords(n)}` : `Starters for ${inWords(n)}`;
  const covered = ks.map((k) => k.label).join(", ");
  return [`root = MealPlan(${q(title)}, ${q(covered ? `Planned for ${covered}.` : "A round to share.")}, [${sections.join(", ")}])`, ...body].join("\n");
}

const restCount = (p: Party) => kinds(p).filter((k) => k.key === "chicken" || k.key === "both").reduce((s, k) => s + k.count, 0);
