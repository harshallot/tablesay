// A planner that needs no AI at all. It writes the same OpenUI Lang a model would, from rules,
// so the app works with no key, and the demo never stalls on a network call.
import { DISH_BY_ID, type Course, type Dish } from "../data/menu";
import { headcount, shortlist, suits, type Party } from "./party";

type Who = "jain" | "vegan" | "veg" | "kid" | "nonveg";
interface Pick { dish: Dish; qty: number; forWho: string; why: string; swaps: string[] }

export interface Mods { cheaper: boolean; drinks: boolean; moreFood: boolean; noDessert: boolean }

/** Turns follow-up taps or typed asks into changes to the table and the plan. */
export function applyFollowUps(party: Party, followUps: string[], currentTotal?: number): { party: Party; mods: Mods } {
  const p: Party = { ...party, avoid: [...party.avoid] };
  const mods: Mods = { cheaper: false, drinks: false, moreFood: false, noDessert: false };
  for (const raw of followUps) {
    const t = raw.toLowerCase();
    if (/cheap|budget|less money|lower/.test(t)) {
      mods.cheaper = true;
      if (currentTotal) p.budget = Math.round((p.budget ? Math.min(p.budget, currentTotal) : currentTotal) * 0.85);
    }
    if (/less spic|milder|mild|no spice/.test(t)) p.spice = p.spice === "hot" ? "medium" : "mild";
    if (/spicier|more spic|hotter/.test(t)) p.spice = p.spice === "mild" ? "medium" : "hot";
    if (/drink|sherbet|lassi|soda/.test(t)) mods.drinks = true;
    if (/more food|hungry|bigger|add a (main|curry)/.test(t)) mods.moreFood = true;
    if (/skip dessert|no dessert|without dessert/.test(t)) mods.noDessert = true;
    if (/nut/.test(t) && /allerg|no |avoid|without/.test(t) && !p.avoid.includes("nuts")) p.avoid.push("nuts");
    if (/gluten/.test(t) && !p.avoid.includes("gluten")) p.avoid.push("gluten");
    if (/dairy|lactose/.test(t) && !p.avoid.includes("dairy")) p.avoid.push("dairy");
  }
  return { party: p, mods };
}

function groupsOf(p: Party): Who[] {
  const g: Who[] = [];
  if (p.jain) g.push("jain");
  if (p.vegan) g.push("vegan");
  if (p.veg) g.push("veg");
  if (p.kids) g.push("kid");
  if (p.nonveg) g.push("nonveg");
  return g;
}

const LABEL: Record<Who, (p: Party) => string> = {
  jain: (p) => (p.jain === 1 ? "Jain guest" : `The Jain ${p.jain === 2 ? "pair" : p.jain}`),
  vegan: (p) => (p.vegan === 1 ? "Vegan guest" : `Vegan ${p.vegan}`),
  veg: (p) => (p.veg === 1 ? "Veg guest" : `Veg ${p.veg}`),
  kid: (p) => (p.kids === 1 ? "The little one" : "Kids"),
  nonveg: (p) => (p.nonveg === 1 ? "Non-veg guest" : `Non-veg ${p.nonveg}`),
};

function score(d: Dish, groups: Who[], p: Party, cheap: boolean) {
  let s = groups.filter((g) => suits(d, g)).length * 2;
  if (d.signature) s += 2;
  if (p.spice === "hot") s += d.spice * 0.6;
  if (p.spice === "mild") s -= d.spice * 0.6;
  // Give the meat eaters something of their own, not only shared veg plates.
  if (p.nonveg >= Math.max(p.veg + p.jain + p.vegan, 1) && d.diet !== "veg") s += 1.5;
  s -= d.price / (cheap ? 120 : 600);
  return s;
}

function whoLabel(d: Dish, groups: Who[], p: Party): string {
  const fits = groups.filter((g) => suits(d, g));
  if (fits.length === groups.length) return "Everyone";
  if (fits.length === 1) return LABEL[fits[0]](p);
  if (!fits.includes("nonveg")) return "All the vegetarians";
  return fits.filter((g) => g !== "kid").map((g) => LABEL[g](p)).join(" and ");
}

const words = (s: string, n = 8) => s.split(/\s+/).slice(0, n).join(" ");

function whyFor(d: Dish, groups: Who[], target?: Who): string {
  if (target === "jain") return "Made without onion, garlic or roots";
  if (target === "vegan") return "No dairy, fits the vegan plate";
  if (target === "kid") return "Mild and easy for little ones";
  if (d.spice >= 3) return "Proper Kolhapuri heat";
  // Whole clauses only, so a reason never stops mid-phrase.
  let out = "";
  for (const part of d.desc.split(/[,.] /)) {
    const next = out ? `${out}, ${part}` : part;
    if (next.split(/\s+/).length > 7) break;
    out = next;
  }
  return out || words(d.desc, 7);
}

/** Greedy: first make sure each group has something, then add plates until there is enough food. */
function fill(pool: Dish[], groups: Who[], p: Party, servesTarget: number, maxPlates: number, cheap: boolean, wantMeat = false): Pick[] {
  const picks: Pick[] = [];
  const has = (id: string) => picks.some((x) => x.dish.id === id);
  // One dal is plenty; a second only when nothing else fits.
  const ranked = (filter: (d: Dish) => boolean) => {
    const all = pool.filter((d) => filter(d) && !has(d.id)).sort((a, b) => score(b, groups, p, cheap) - score(a, groups, p, cheap));
    const hasDal = picks.some((x) => x.dish.course === "dal");
    const rest = hasDal ? all.filter((d) => d.course !== "dal") : all;
    return rest.length ? rest : all;
  };
  const add = (d: Dish, target?: Who) => {
    const swaps = ranked((x) => x.id !== d.id && (target ? suits(x, target) : true)).slice(0, 2).map((x) => x.id);
    picks.push({ dish: d, qty: 1, forWho: whoLabel(d, groups, p), why: whyFor(d, groups, target), swaps });
  };
  for (const g of groups) {
    if (picks.some((x) => suits(x.dish, g))) continue;
    const best = ranked((d) => suits(d, g))[0];
    if (best && picks.length < maxPlates) add(best, g);
  }
  if (wantMeat && p.nonveg > 0 && !picks.some((x) => x.dish.diet !== "veg")) {
    const meat = ranked((d) => d.diet !== "veg")[0];
    if (meat) {
      if (picks.length >= maxPlates) picks.pop();
      add(meat);
    }
  }
  const served = () => picks.reduce((s, x) => s + x.dish.serves * x.qty, 0);
  while (served() < servesTarget && picks.length < maxPlates) {
    const next = ranked(() => true)[0];
    if (!next) break;
    add(next);
  }
  let i = 0;
  while (served() < servesTarget && picks.length) {
    picks[i % picks.length].qty += 1;
    i++;
  }
  return picks;
}

function inCourses(list: Dish[], ...courses: Course[]) {
  return list.filter((d) => courses.includes(d.course));
}

interface Built { title: string; summary: string; courses: { name: string; picks: Pick[] }[]; total: number; notes: [string, string][] }

function build(p: Party, mods: Mods, lean: boolean): Built {
  const list = shortlist(p);
  const groups = groupsOf(p);
  const n = Math.max(1, headcount(p));
  const adults = Math.max(1, n - p.kids);
  const extra = mods.moreFood ? 1.3 : 1;
  const cheap = lean || mods.cheaper;

  const starters = fill(inCourses(list, "small", "tandoor"), groups, p, Math.ceil(n * (lean ? 0.4 : 0.75)), lean ? 2 : Math.min(4, Math.ceil(n / 2.5) + 1), cheap, !lean || p.nonveg >= 3);
  const mains = fill(inCourses(list, "curry", "dal"), groups.filter((g) => g !== "kid" || p.kids === n), p, Math.ceil(n * (lean ? 0.85 : 1) * extra), Math.min(5, Math.ceil(n / 2) + 1), cheap, true);

  const sides: Pick[] = [];
  const breadPool = inCourses(list, "bread").filter((d) => groups.every((g) => g === "nonveg" || suits(d, g)));
  const bread = breadPool.sort((a, b) => (cheap ? a.price - b.price : b.price - a.price))[0] ?? inCourses(list, "bread")[0];
  if (bread) sides.push({ dish: bread, qty: Math.ceil(adults * 1.5) + p.kids, forWho: whoLabel(bread, groups, p), why: "About one and a half each", swaps: breadPool.filter((d) => d.id !== bread.id).slice(0, 2).map((d) => d.id) });
  if (n >= 4) {
    const rice = inCourses(list, "rice").filter((d) => groups.every((g) => g === "nonveg" || suits(d, g))).sort((a, b) => a.price - b.price)[0];
    if (rice) sides.push({ dish: rice, qty: Math.max(1, Math.floor(n / 4)), forWho: "Everyone", why: "To go with the curries", swaps: [] });
  }

  const courses: Built["courses"] = [
    { name: "To share first", picks: starters },
    { name: "Mains", picks: mains },
    { name: "Breads and rice", picks: sides },
  ];

  const last: Pick[] = [];
  if (p.kids) {
    const kidDish = inCourses(list, "kids").sort((a, b) => (a.diet === "veg" ? -1 : 1) - (b.diet === "veg" ? -1 : 1))[0];
    if (kidDish) last.push({ dish: kidDish, qty: p.kids, forWho: LABEL.kid(p), why: "A plate of their own, mild", swaps: inCourses(list, "kids").filter((d) => d.id !== kidDish.id).map((d) => d.id) });
  }
  if (!mods.noDessert) {
    const sweets = inCourses(list, "dessert").sort((a, b) => score(b, groups, p, cheap) - score(a, groups, p, cheap));
    const sweet = sweets.find((d) => groups.every((g) => g === "nonveg" || suits(d, g))) ?? sweets[0];
    if (sweet) last.push({ dish: sweet, qty: Math.max(1, Math.ceil(n / (lean ? 3 : 2) / sweet.serves)), forWho: whoLabel(sweet, groups, p), why: whyFor(sweet, groups), swaps: sweets.filter((d) => d.id !== sweet.id).slice(0, 2).map((d) => d.id) });
  }
  if (mods.drinks) {
    const drink = inCourses(list, "drink").find((d) => groups.every((g) => g === "nonveg" || suits(d, g)));
    if (drink) last.push({ dish: drink, qty: n, forWho: "Everyone", why: "One each, to cool things down", swaps: inCourses(list, "drink").filter((d) => d.id !== drink.id).slice(0, 2).map((d) => d.id) });
  }
  if (last.length) courses.push({ name: p.kids ? "For the kids, and something sweet" : "Something sweet", picks: last });

  const total = courses.flatMap((c) => c.picks).reduce((s, x) => s + x.dish.price * x.qty, 0);
  const notes: [string, string][] = [];
  const rules = [p.jain ? "Jain dishes are cooked on request" : "", p.avoid.length ? `we left out dishes with ${p.avoid.join(", ")}` : ""].filter(Boolean);
  if (rules.length) notes.push(["allergy", `${rules.join(", and ")[0].toUpperCase()}${rules.join(", and ").slice(1)}. Please confirm with your server before ordering.`]);
  if (p.kids) notes.push(["kids", "Kids' plates come out first if you ask."]);

  const kinds = [p.jain && `${p.jain} Jain`, p.vegan && `${p.vegan} vegan`, p.veg && `${p.veg} veg`, p.nonveg && `${p.nonveg} non-veg`].filter(Boolean).join(", ");
  return {
    title: n >= 6 ? `A shared spread for ${n}` : n === 1 ? "A meal for one" : `Dinner for ${n}`,
    summary: `Planned for ${kinds}${p.kids ? `, with ${p.kids === 1 ? "one kid" : `${p.kids} kids`}` : ""}, at ${p.spice} spice.`,
    courses,
    total,
    notes,
  };
}

const q = (s: string) => JSON.stringify(s);

export function localPlan(party: Party, followUps: string[] = [], currentTotal?: number): string {
  const { party: p, mods } = applyFollowUps(party, followUps, currentTotal);
  let plan = build(p, mods, mods.cheaper);
  if (p.budget && plan.total > p.budget) {
    const lean = build(p, mods, true);
    plan = lean;
    if (lean.total > p.budget) plan.notes.push(["budget", "This is the leanest plan that still feeds everyone, and it runs a little over your budget."]);
  }

  const lines: string[] = [];
  const sectionIds: string[] = [];
  const body: string[] = [];
  let pickNo = 0;
  plan.courses.forEach((c, ci) => {
    if (!c.picks.length) return;
    const ids = c.picks.map((x) => {
      const id = `p${++pickNo}`;
      body.push(`${id} = DishPick(${q(x.dish.id)}, ${x.qty}, ${q(x.forWho)}, ${q(x.why)}${x.swaps.length ? `, [${x.swaps.map(q).join(", ")}]` : ""})`);
      return id;
    });
    sectionIds.push(`c${ci + 1}`);
    body.push(`c${ci + 1} = Course(${q(c.name)}, [${ids.join(", ")}])`);
  });

  const groups = groupsOf(p).filter((g) => g !== "nonveg");
  if (groups.length) {
    const planned = plan.courses.flatMap((c) => c.picks.map((x) => x.dish));
    const rows = groups.map((g, i) => {
      body.push(`r${i + 1} = ShareRow(${q(LABEL[g](p))}, ${q(g)}, [${planned.filter((d) => suits(d, g)).map((d) => q(d.id)).join(", ")}])`);
      return `r${i + 1}`;
    });
    sectionIds.push("share");
    body.push(`share = ShareMap([${rows.join(", ")}])`);
  }
  sectionIds.push("bill");
  body.push(`bill = BillSplit(${q(p.kids ? "kids-free" : "equal")})`);
  plan.notes.forEach(([kind, text], i) => {
    sectionIds.push(`n${i + 1}`);
    body.push(`n${i + 1} = Note(${q(kind)}, ${q(text)})`);
  });
  const refine = [mods.cheaper ? "Even cheaper" : "Make it cheaper", p.spice === "mild" ? "A bit spicier" : "Less spicy", mods.drinks ? "More food" : "Add a drink each"];
  sectionIds.push("more");
  body.push(`more = Refine([${refine.map(q).join(", ")}])`);

  lines.push(`root = MealPlan(${q(plan.title)}, ${q(plan.summary)}, [${sectionIds.join(", ")}])`);
  return [...lines, ...body].join("\n");
}

export { DISH_BY_ID };
