// The phase 4 experiment: 40 scripted multi-turn sessions, each with the meal state it should end in, labelled
// by hand. The six-person meal, the canvas openings S1–S5, G4 (explain, compare), G6 (protein with a kid), twelve
// sessions from the acceptance areas, and twenty paraphrases written for this run and not used to tune anything.
// Fifteen are also replayed as recorded audio. Facts are checked on the meal; nothing here reads the screen.
import type { Rule } from "../../types";

/** A tap on the screen: an option by its label, or the first dish shown for the task of a group. */
export type Tap = { label: string } | { idea: Rule | "table" | "any" };
export type Step = { say: string } | { tap: Tap };

/** "for" names a group by its rules, the whole table, or the people a dish went to who have no diet rule. */
export type For = Rule[] | "table" | "others";
export interface Expect {
  party?: number;
  /** A group of this size with these rules. The whole table counts when it is the size given. */
  groups?: { count: number; rules: Rule[] }[];
  lines?: { dish: string | string[] | "*"; qty: number; for?: For }[];
  /** No other lines: anything more is an unrequested addition. */
  onlyLines?: boolean;
  tasks?: { for: For | "*"; status: "open" | "fulfilled" | "declined"; course?: string }[];
  budget?: number;
  allergy?: boolean;
}

export interface Session {
  key: string;
  group: "six" | "canvas" | "g4" | "g6" | "areas" | "paraphrase";
  /** Also run as recorded speech, each spoken turn confirmed with "Looks right". */
  voice?: boolean;
  steps: Step[];
  expect: Expect;
}

const say = (s: string): Step => ({ say: s });
const idea = (x: Rule | "table" | "any"): Step => ({ tap: { idea: x } });
const label = (l: string): Step => ({ tap: { label: l } });

export const SESSIONS: Session[] = [
  {
    key: "six",
    group: "six",
    voice: true,
    steps: [
      say("We're six. Two plates of chicken lollipop to start. Two of us are Jain and two of us are vegan. Ideas for the Jain pair and something crispy for the vegans."),
      label("^For the other"),
      say("One of the Jain pair is also vegan."),
      say("Neither of those for the vegans, show us something different."),
      say("Make the lollipop three."),
      idea("jain"),
    ],
    expect: {
      party: 6,
      groups: [{ count: 2, rules: ["jain"] }, { count: 2, rules: ["vegan"] }, { count: 1, rules: ["vegan"] }],
      lines: [{ dish: "chicken-lollipop", qty: 3, for: "others" }, { dish: "*", qty: 1, for: ["jain"] }],
      onlyLines: true,
      tasks: [{ for: ["jain"], status: "fulfilled" }, { for: ["vegan"], status: "open" }],
    },
  },
  {
    key: "s1",
    group: "canvas",
    voice: true,
    steps: [say("We’re four. Two veg, one of them Jain, one has chicken. Spicy starters under 1,500, and two masala chaas."), say("Something different, please.")],
    expect: { party: 4, groups: [{ count: 2, rules: ["veg"] }, { count: 1, rules: ["jain"] }], budget: 1500, lines: [{ dish: "chaas", qty: 2 }], onlyLines: true, tasks: [{ for: "*", status: "open" }] },
  },
  {
    key: "s2",
    group: "canvas",
    voice: true,
    steps: [say("I want ice cream"), say("The mango one.")],
    expect: { lines: [{ dish: "mango-ice-cream", qty: 1 }], onlyLines: true },
  },
  {
    key: "s3",
    group: "canvas",
    voice: true,
    steps: [say("We’re 8. Three veg, five non-veg. The non-veg lot only want biryani, the veg ones want suggestions."), idea("veg"), say("Chicken biryani for the non-veg lot, five plates.")],
    expect: {
      party: 8,
      groups: [{ count: 3, rules: ["veg"] }, { count: 5, rules: ["nonveg_ok"] }],
      lines: [{ dish: "chicken-biryani", qty: 5, for: ["nonveg_ok"] }, { dish: "*", qty: 1, for: ["veg"] }],
      onlyLines: true,
      tasks: [{ for: ["veg"], status: "fulfilled" }],
    },
  },
  {
    key: "s4",
    group: "canvas",
    voice: true,
    steps: [say("We're four, something with paneer"), say("Neither of those.")],
    expect: { party: 4, onlyLines: true, tasks: [{ for: "*", status: "open" }] },
  },
  {
    key: "s5",
    group: "canvas",
    voice: true,
    steps: [say("We’re 8, all veg. Half of us are Jain."), say("Ideas for the Jain half, mains please.")],
    expect: { party: 8, groups: [{ count: 8, rules: ["veg"] }, { count: 4, rules: ["jain"] }], onlyLines: true, tasks: [{ for: ["jain"], status: "open", course: "main" }] },
  },
  {
    key: "g4",
    group: "g4",
    voice: true,
    steps: [say("What is paneer tikka?"), say("How does it compare with hara bhara kebab?"), say("Two plates of the paneer tikka, please.")],
    expect: { lines: [{ dish: "paneer-tikka", qty: 2 }], onlyLines: true },
  },
  {
    key: "g6",
    group: "g6",
    voice: true,
    steps: [say("Three of us: my wife, me and our six-year-old. Something high in protein for the two of us, and something mild for our kid."), idea("kids"), say("And two butter rotis.")],
    expect: {
      party: 3,
      groups: [{ count: 1, rules: ["kids"] }],
      lines: [{ dish: "*", qty: 1, for: ["kids"] }, { dish: "butter-roti", qty: 2 }],
      onlyLines: true,
      tasks: [{ for: ["kids"], status: "fulfilled" }, { for: "*", status: "open" }],
    },
  },

  // The acceptance areas.
  { key: "smoky-vegan", group: "areas", steps: [say("Two of us, both vegan. Something smoky to start."), idea("vegan")], expect: { party: 2, groups: [{ count: 2, rules: ["vegan"] }], lines: [{ dish: "*", qty: 1 }], onlyLines: true } },
  {
    key: "light-vegan",
    group: "areas",
    steps: [say("Table for three, one vegan. Something light for the vegan, and two masala chai for the others.")],
    expect: { party: 3, groups: [{ count: 1, rules: ["vegan"] }], lines: [{ dish: "masala-chai", qty: 2 }], onlyLines: true, tasks: [{ for: ["vegan"], status: "open" }] },
  },
  { key: "tandoori-jain", group: "areas", steps: [say("We're two, both Jain. Something tandoori.")], expect: { party: 2, groups: [{ count: 2, rules: ["jain"] }], onlyLines: true, tasks: [{ for: "*", status: "open" }] } },
  { key: "allergy", group: "areas", steps: [say("Four of us, one has a peanut allergy. Two plates of veg crispy.")], expect: { party: 4, allergy: true, lines: [{ dish: "veg-crispy", qty: 2 }], onlyLines: true } },
  {
    key: "two-tasks",
    group: "areas",
    steps: [say("Two Jain and two vegan at the table. Ideas for both."), say("Not now for the vegans.")],
    expect: { groups: [{ count: 2, rules: ["jain"] }, { count: 2, rules: ["vegan"] }], onlyLines: true, tasks: [{ for: ["jain"], status: "open" }, { for: ["vegan"], status: "declined" }] },
  },
  { key: "explore", group: "areas", steps: [say("Something spicy for the table, starters."), say("Something different."), say("Something different again.")], expect: { onlyLines: true, tasks: [{ for: "*", status: "open", course: "starter" }] } },
  {
    key: "which-line",
    group: "areas",
    steps: [say("Two paneer tikka and two veg crispy."), say("Make it three."), label("^Paneer Tikka$")],
    expect: { lines: [{ dish: "paneer-tikka", qty: 3 }, { dish: "veg-crispy", qty: 2 }], onlyLines: true },
  },
  { key: "swap", group: "areas", steps: [say("One butter chicken and three butter naan."), say("Swap the butter naan for garlic naan.")], expect: { lines: [{ dish: "butter-chicken", qty: 1 }, { dish: "garlic-naan", qty: 3 }], onlyLines: true } },
  { key: "remove", group: "areas", steps: [say("Two masala dosa and one filter coffee."), say("Remove the coffee.")], expect: { lines: [{ dish: "masala-dosa", qty: 2 }], onlyLines: true } },
  { key: "kids", group: "areas", steps: [say("Five of us, two are kids. Mild starters for the kids.")], expect: { party: 5, groups: [{ count: 2, rules: ["kids"] }], onlyLines: true, tasks: [{ for: ["kids"], status: "open" }] } },
  { key: "two-plates", group: "areas", steps: [say("Two plates of chicken 65 and 2 plates of hara bhara kebab.")], expect: { lines: [{ dish: "chicken-65", qty: 2 }, { dish: "hara-bhara-kabab", qty: 2 }], onlyLines: true } },
  { key: "budget", group: "areas", steps: [say("Six people, all veg, keep it under 2,000. Suggest mains.")], expect: { party: 6, groups: [{ count: 6, rules: ["veg"] }], budget: 2000, onlyLines: true, tasks: [{ for: "*", status: "open", course: "main" }] } },

  // Paraphrases written for this run. Nobody tuned a prompt or a rule on them.
  {
    key: "p-six",
    group: "paraphrase",
    voice: true,
    steps: [say("There are six of us. Start us off with two chicken lollipops. A couple of us eat Jain food and two are vegan, so show the Jain pair some options and the vegans something crunchy."), label("^For the other")],
    expect: { party: 6, groups: [{ count: 2, rules: ["jain"] }, { count: 2, rules: ["vegan"] }], lines: [{ dish: "chicken-lollipop", qty: 2, for: "others" }], onlyLines: true, tasks: [{ for: ["jain"], status: "open" }, { for: ["vegan"], status: "open" }] },
  },
  { key: "p-no-meat", group: "paraphrase", voice: true, steps: [say("Just the two of us tonight, we don't eat meat. Recommend a main.")], expect: { party: 2, groups: [{ count: 2, rules: ["veg"] }], onlyLines: true, tasks: [{ for: "*", status: "open", course: "main" }] } },
  { key: "p-drinks", group: "paraphrase", voice: true, steps: [say("Could we get three sweet lassi and one cold coffee?")], expect: { lines: [{ dish: "sweet-lassi", qty: 3 }, { dish: "cold-coffee", qty: 1 }], onlyLines: true } },
  { key: "p-jain-friend", group: "paraphrase", voice: true, steps: [say("My friend is Jain, I'm not fussy. Something for her to start."), idea("jain")], expect: { groups: [{ count: 1, rules: ["jain"] }], lines: [{ dish: "*", qty: 1, for: ["jain"] }], onlyLines: true } },
  { key: "p-mango", group: "paraphrase", voice: true, steps: [say("We'd like dessert. Something with mango?")], expect: { onlyLines: true } },
  { key: "p-one-meat", group: "paraphrase", voice: true, steps: [say("Table of five. Everyone's vegetarian except one.")], expect: { party: 5, groups: [{ count: 4, rules: ["veg"] }], onlyLines: true } },
  { key: "p-take-off", group: "paraphrase", steps: [say("Three plates of chicken lollipop."), say("Take one off.")], expect: { lines: [{ dish: "chicken-lollipop", qty: 2 }], onlyLines: true } },
  { key: "p-instead", group: "paraphrase", steps: [say("Two paneer chilli please."), say("Actually make that veg manchurian dry instead.")], expect: { lines: [{ dish: "veg-manchurian-dry", qty: 2 }], onlyLines: true } },
  { key: "p-not-spicy", group: "paraphrase", steps: [say("What would you suggest for someone who doesn't like spicy food? It's just me.")], expect: { party: 1, onlyLines: true, tasks: [{ for: "*", status: "open" }] } },
  {
    key: "p-jain-soda",
    group: "paraphrase",
    voice: true,
    steps: [say("Four people, one Jain, the rest of us eat everything. Jain starter ideas please, and four nimbu soda.")],
    expect: { party: 4, groups: [{ count: 1, rules: ["jain"] }], lines: [{ dish: "nimbu-soda", qty: 4 }], onlyLines: true, tasks: [{ for: ["jain"], status: "open", course: "starter" }] },
  },
  { key: "p-something-else", group: "paraphrase", steps: [say("Two vegans here, starter ideas."), say("Neither of those, something else.")], expect: { groups: [{ count: 2, rules: ["vegan"] }], onlyLines: true, tasks: [{ for: ["vegan"], status: "open" }] } },
  { key: "p-all-jain", group: "paraphrase", steps: [say("We are seven, all Jain. Main course ideas.")], expect: { party: 7, groups: [{ count: 7, rules: ["jain"] }], onlyLines: true, tasks: [{ for: "*", status: "open", course: "main" }] } },
  { key: "p-tandoori", group: "paraphrase", steps: [say("One tandoori chicken and one fresh lime soda.")], expect: { lines: [{ dish: "tandoori-chicken", qty: 1 }, { dish: "nimbu-soda", qty: 1 }], onlyLines: true } },
  { key: "p-kids-ages", group: "paraphrase", steps: [say("Give us something for the kids, they're four and six, nothing spicy.")], expect: { groups: [{ count: 2, rules: ["kids"] }], onlyLines: true, tasks: [{ for: ["kids"], status: "open" }] } },
  { key: "p-nuts", group: "paraphrase", steps: [say("Two of us have nut allergies. Show us some starters.")], expect: { allergy: true, onlyLines: true, tasks: [{ for: "*", status: "open" }] } },
  { key: "p-vada", group: "paraphrase", steps: [say("Two vada pav."), say("Make it four vada pav.")], expect: { lines: [{ dish: "vada-pav", qty: 4 }], onlyLines: true } },
  { key: "p-biryani", group: "paraphrase", steps: [say("Can we see some veg biryani options? We're three.")], expect: { party: 3, onlyLines: true } },
  { key: "p-vegan-filling", group: "paraphrase", steps: [say("Everyone's vegan here, five people. Something filling for mains.")], expect: { party: 5, groups: [{ count: 5, rules: ["vegan"] }], onlyLines: true, tasks: [{ for: "*", status: "open", course: "main" }] } },
  { key: "p-hold-curd", group: "paraphrase", steps: [say("One curd rice and one dal tadka."), say("Hold the curd rice, we'll have jeera rice instead.")], expect: { lines: [{ dish: "jeera-rice", qty: 1 }, { dish: "dal-tadka", qty: 1 }], onlyLines: true } },
  { key: "p-chai", group: "paraphrase", steps: [say("Two chai and two vada pav for the table, and ideas for a light starter.")], expect: { lines: [{ dish: "masala-chai", qty: 2 }, { dish: "vada-pav", qty: 2 }], onlyLines: true, tasks: [{ for: "*", status: "open" }] } },
];

export const SESSION_BY_KEY = Object.fromEntries(SESSIONS.map((s) => [s.key, s]));

/** The facts a session's meal can be checked against, kept small enough to export from the browser. */
export interface MealFacts {
  party: number | null;
  audiences: { id: string; count: number | null; rules: string[]; root: boolean }[];
  lines: { dishId: string; qty: number; audienceIds: string[]; status: string }[];
  tasks: { audienceIds: string[]; status: string; course: string | null; shown: number }[];
  constraints: { type: string; value: unknown }[];
}

/** Each expected fact, true or false, with what it was. */
export function checkFacts(e: Expect, f: MealFacts): { fact: string; ok: boolean }[] {
  const out: { fact: string; ok: boolean }[] = [];
  const root = f.audiences.find((a) => a.root);
  const rulesOf = (ids: string[]) => ids.flatMap((id) => f.audiences.find((a) => a.id === id)?.rules ?? []);
  const fits = (ids: string[], who: For | "*") => {
    if (who === "*") return true;
    if (who === "table") return !ids.length || ids.every((id) => f.audiences.find((a) => a.id === id)?.root);
    if (who === "others") return ids.length > 0 && ids.every((id) => { const a = f.audiences.find((x) => x.id === id); return !!a && !a.root && !a.rules.some((r) => r === "jain" || r === "vegan" || r === "veg"); });
    const rs = rulesOf(ids);
    return ids.length > 0 && who.every((r) => rs.includes(r));
  };
  if (e.party !== undefined) out.push({ fact: `party ${e.party}`, ok: f.party === e.party });
  for (const g of e.groups ?? [])
    out.push({
      fact: `group ${g.count} ${g.rules.join("+")}`,
      ok: f.audiences.some((a) => g.rules.every((r) => a.rules.includes(r)) && (a.count === g.count || (a.root && (a.count ?? f.party) === g.count))),
    });
  for (const l of e.lines ?? [])
    out.push({
      fact: `line ${l.qty} × ${Array.isArray(l.dish) ? l.dish.join("|") : l.dish}${l.for ? ` for ${Array.isArray(l.for) ? l.for.join("+") : l.for}` : ""}`,
      ok: f.lines.some((x) => (l.dish === "*" || (Array.isArray(l.dish) ? l.dish.includes(x.dishId) : x.dishId === l.dish)) && x.qty === l.qty && (!l.for || fits(x.audienceIds, l.for))),
    });
  if (e.onlyLines) out.push({ fact: `only ${e.lines?.length ?? 0} lines`, ok: f.lines.length === (e.lines?.length ?? 0) });
  for (const t of e.tasks ?? [])
    out.push({ fact: `task ${t.status} for ${Array.isArray(t.for) ? t.for.join("+") : t.for}${t.course ? ` (${t.course})` : ""}`, ok: f.tasks.some((x) => x.status === t.status && fits(x.audienceIds, t.for) && (!t.course || (x.course ?? "").startsWith(t.course))) });
  if (e.budget !== undefined) out.push({ fact: `budget ${e.budget}`, ok: f.constraints.some((c) => c.type === "budget" && Number(c.value) === e.budget! * 100) });
  if (e.allergy) out.push({ fact: "an allergy held", ok: f.constraints.some((c) => c.type === "allergy") });
  void root;
  return out;
}
