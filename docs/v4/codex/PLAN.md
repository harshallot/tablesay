# Tablesay V4: fix plan for Codex

> **Status, 24 December 2026:** most of this plan has shipped. See [the log](../LOG.md) for details and [the backlog](../team/BACKLOG.md) for current work.

Written 20 December 2026, against `v4` @ 077168c. Live build: https://tablesay.netlify.app.

Read `AGENTS.md` first. Its rules apply to every task here.

## Why this plan exists

V4 shipped with phases 5 and 6 skipped. A live test with two typed turns showed the conversation losing what the guest said. The UI also doesn't match the canvas. This plan fixes the conversation first, then the visuals.

**The two test turns.** These are the acceptance script for tasks 1–3.

> Turn 1: "We're four. Two of us are vegan. Get two masala chaas, and suggest a smoky starter for the vegans and something with paneer for the others."
>
> Turn 2: "Neither of those for the vegans, anything else? And add one paneer tikka for the others."

What went wrong live:

| # | Symptom | Root cause (as far as read) | Task |
|---|---|---|---|
| D1 | "For the other two" chip showed twice | `serve.ts` mints a fresh "others" audience on every `which_audience` ask (`mint("aud", \`${c.ref}:others\`)`, around line 450). It never reuses an existing partition of the root with the same count. | 1A |
| D2 | "Something with paneer" offered Chicken Lollipop | Stage A's schema has `taste` but no field for an ingredient. "Paneer" was dropped, and the task's `prefs` came back `{}`. | 1E, 3A |
| D3 | "Smoky" ignored for the vegans, with no honest "none available" | `brief.ts` (around line 209) sorts taste matches first but falls back silently when nothing matches | 3B |
| D4 | The pending chaas question vanished after turn 2 | Questions live only on the turn's `response.questions`. A new turn replaces them. They aren't kept in the meal. | 1B |
| D5 | "Neither" opened a new task, and declined dishes came back | Stage A returned `suggest` (new task) instead of `neither`. `serve.ts` `case "suggest"` always opens a new task, even when an open task for the same audience and course exists. | 1C |
| D6 | The "others" task stayed open after Paneer Tikka was added by name | `case "order"` stages the dish without `fulfils`. Only a tap on a suggestion card fulfils a task. | 1D |
| D7 | Jain twins (Jain Paneer Tikka and the like) took slots for non-Jain groups | `project.ts` `candidates()` includes every eligible dish, so twins sharing a `familyId` both appear | 3C |
| D8 | Every open task is shown at once, each with up to 3 cards | `compose.ts` renders every task in full | 2 |
| D9 | Model screens almost never appear | `STAGE_B_MS = 1_500` in `src/app/api/v4/turn/route.ts`. Stage B usually took 1.6–1.8 s, so the composer drew almost every screen. | 5 |
| D10 | The UI isn't the canvas | Phase 6 skipped | 6 |

Line numbers are approximate. Search for the quoted code.

---

## Task 1: Stop losing what the guest said

Branch `fix/turn-memory`. One PR, or one per sub-task if that's easier to review.

### 1A. One audience per real group (D1)

- In `src/lib/meal/turn/serve.ts`, where `which_audience` builds `rest`: before minting, look for an existing audience with `relation.kind === "partition"`, `relation.of === root`, `rules.length === 0` and `count === others`.
  - If one exists, use its id and leave `rest` undefined.
  - Otherwise mint it with a **stable** ref, `mint("aud", \`others:${others}\`)`, not one based on the change ref.
- Turn-local dedupe: if two asks in the same turn both need "the others", reuse the one already pushed (keep a `Map<number, string>` of count → id in scope).
- **Test** (`tests/meal-turn.test.ts`): run turn 1 with two items that each trigger `which_audience`. Assert one "others" audience in the meal and one chip in the brief's question options.

### 1B. Pending questions persist until they're answered (D4)

- Add to `Meal` in `src/lib/meal/types.ts`: `pending: PendingQuestion[]`. Each `PendingQuestion` is `{ id; kind; payload; askedTurnId; createdAt }`, with payload being the serialisable question as `serve.ts` builds it.
- Add ops `askPending` and `resolvePending` (by id) in `reduce.ts`. Add both to `UNDOABLE`, and register them as writes in `dispatch.ts`.
- **After a turn commits:** write each question from `response.questions` as `askPending`.
- **After an answer:** when a question is answered through its chip (`q_<id>…` action in `dispatch.ts`, around line 361) or superseded, write `resolvePending`. Superseded means the guest later orders the same dish for a named audience; check `dishId`.
- **Supersession** goes in `serve.ts`: if an `order` change names the same `dishId` as a pending `which_audience` and has `for` set, resolve the pending item instead of asking again.
- `brief.ts` builds `questions` from `m.pending`, not only from the latest response, so the chaas question survives turn 2.
- **Storage:** bump the store version only if the schema check needs it. Missing `pending` must read as `[]`, in `migrate.ts` and in `store.ts` load.
- **Tests:**
  - turn 1, then turn 2 (which doesn't mention chaas): the chaas chip is still in the brief after turn 2
  - tapping the chip stages 2 masala chaas for the chosen audience and removes the pending item
  - undo restores it

### 1C. "Neither" and "anything else" act on the existing task (D5)

- In `serve.ts` `case "suggest"`: before opening a task, find an open or clarify task whose `audienceIds` equal the target (as sets) and whose `course` matches, or whose course is null on either side.
  - If one exists, **don't open a new task.** Push a `browse` on it. Its `reject` is the dishes currently visible on that task, and only when the evidence says neither / none / not those / something else / anything else / other. Otherwise use `reject: []`.
  - Merge any new `taste` or `ingredient` into its prefs. Use an `openTask` write with the updated task, or add an `updatePrefs` op.
- In `src/lib/meal/turn/prompt.ts`, add to `STAGE_A_FIELDS`:
  `- "Neither of those", "not those", "anything else?" about suggestions already shown is op neither (or more), with targetRef set to that task's id from CONTEXT. Do not use suggest for it.`
- Make sure `project.ts` puts each open task's `id`, `audienceIds`, `course` and `shown` in the compact context, so the model can set `targetRef`.
- **Tests:**
  - stage A returns `suggest` for the vegans in turn 2: no new task, the old task's `rejected` holds the two dishes shown, and those dishes never reappear
  - stage A returns `neither` with `targetRef`: same result

### 1D. Ordering a dish by name fulfils the matching task (D6)

- In `serve.ts` `case "order"`, after a successful stage:
  - find open suggest tasks whose audience set equals `target`, or contains it, or is contained by it
  - keep those whose `candidates(...)`, ignoring `shown`, include the dish, or whose course matches the dish's course
  - if exactly one qualifies, set `fulfils: task.id` on the stage op
  - if several qualify, prefer one whose prefs match the dish (`ingredient` or `taste`)
- **Test:** turn 1, then turn 2. After turn 2 the "others" task is `fulfilled`, and the brief has no "others" suggestion section.

### 1E. Stage A keeps every preference (D2)

- In `src/lib/meal/turn/schema.ts`, add `ingredient: text(40).nullable()` to the change schema, the JSON-schema `required` list and its properties. Description: `A main ingredient asked for, as said: paneer, chicken, mushroom, corn...`.
- In `STAGE_A_FIELDS` (`prompt.ts`): `- "something with paneer" is op suggest with ingredient "paneer". Keep every taste and ingredient word the diner said.`
- In `serve.ts` `case "suggest"`: `prefs = { ...(c.taste ? { taste: c.taste } : {}), ...(c.ingredient ? { ingredient: c.ingredient } : {}) }`.
- Update any recorded fixtures and mocks of the stage A reply that the schema change breaks. Add `ingredient: null` to each.
- **Test:** a stage A reply with ingredient "paneer" opens a task with `prefs.ingredient === "paneer"`.

**Done when:** all the tests above pass, and the two test turns on a deploy preview show:

- one "others" chip
- the chaas question still answerable after turn 2
- no declined dish shown again
- the "others" task closed after Paneer Tikka is added

---

## Task 2: One decision per turn (D8)

Branch `fix/one-decision`. The canvas rule is 0–2 components per turn, plus the tray.

- In `brief.ts`, mark one task as **focus**. In order of preference:
  1. the task this turn touched (opened, browsed or merged into)
  2. the newest open task
- Put `focus: string | null` on `Brief`, and set `collapsed: true` on every other `BriefTask`.
- `compose.ts`:
  - **The focus task** keeps today's rendering: DietMix with up to 3 cards (2 in `full` variant when ≤2).
  - **Every other open task** becomes one summary chip in a new `OpenTasks` section. Each chip reads like "Vegan starters · 3 ideas" and has a `@Do` action `f_<taskId>`, which makes that task the focus on the next render.
  - Add a `focus` intent action in `brief.ts` (`kind: "intent", intent: "focus", taskId`). It re-composes without a model call.
- **Questions:** show at most **one** pending question in full (the oldest). Any more appear in `OpenTasks` as chips ("Who are the 2 masala chaas for?").
- **Notes:** at most one WaiterVoice line per turn. Merge `ack` and notes into it (WaiterVoice already takes the line, so pass a single combined line).
- **Registry:** register `OpenTasks` in `src/lib/meal/openui/registry.tsx`, add it to `schema.ts` and `validate.ts`, and add it to stage B's allowed component list in `stageb.ts` and `modelbrief.ts`, so a model program can use it. Its props are `[ { label, actionId } ]`, and every `actionId` must exist in the action map (the validator already checks `@Do`).
- **Tests** (`tests/meal-openui.test.ts`):
  - with three open tasks and two pending questions, the composed program has exactly one DietMix or DishCompare section, one ChoiceChips and one OpenTasks
  - it passes `validateProgram`
  - tapping a summary chip makes that task the focus

---

## Task 3: Rank by what was asked, and say so honestly

Branch `fix/ranking`.

### 3A. A shared matcher

Add `matchScore(dish, prefs)` in `src/lib/meal/policy.ts`, scoring against `prefs.ingredient` and `prefs.taste`:

| Points | When |
|---|---|
| +3 | `dish.ingredient` equals the ingredient, case-insensitive, singular or plural |
| +2 | the name or any alias contains the ingredient word |
| +2 | any `dish.textures` entry contains the taste |
| +1 | `desc` contains the taste |

### 3B. Rank and be honest (D3)

- In `brief.ts`, replace the taste-only sort (around line 209) with a stable sort by `matchScore`, highest first.
- If prefs ask for something and **no** eligible dish scores above 0, add a note:
  `No smoky starter suits ${audiencesLabel}. Here are the closest.`
  Use the real taste or ingredient word. Then show the unmatched pool as today.
- If the ingredient can't be met at all (vegans asking for paneer), say so plainly:
  `Paneer isn't vegan, so here are vegan starters instead.`
  Use `eligible()` with the audience to check.
- **Tests:**
  - "something with paneer" for a veg-but-not-vegan audience: the first visible card has `ingredient === "paneer"`
  - "smoky starter" for vegans: every visible dish is vegan; if none is smoky, the note is present

### 3C. Hide Jain twins from non-Jain groups (D7)

- In `project.ts` `candidates()`: when **no** target audience has the `jain` rule, drop any dish whose `familyId` is set **and** whose id starts with `jain-`, as long as the base dish with the same `familyId` is also eligible.
- When the audience **is** Jain, drop the base dish if its `jain` isn't `yes` (already true through `eligible`), so only the twin shows.
- **Test:** four non-Jain guests asking for paneer starters see no `jain-*` id. Two Jain guests asking for paneer see `jain-paneer-tikka`, not `paneer-tikka`.

**Done when** the two test turns on a deploy preview show:

- paneer dishes first for "the others"
- an honest line when nothing smoky is vegan
- no Jain twins for non-Jain groups

---

## Task 4: Turn voice on and test it

No code, unless testing finds bugs.

1. In Netlify (project `tablesay`), the owner sets `TABLESAY_VOICE_ENABLED=1` for production and redeploys. **Codex can't do this. Ask the owner.** Never touch `GEMINI_API_KEY`.
2. Test with real speech on a phone over 4G: the two test turns, spoken. Log the results in `docs/v4/LOG.md`:
   - what was heard
   - what was done
   - latency
3. Fix only what blocks the two test turns. Record anything else in the log.

---

## Task 5: Give stage B a real chance (D9)

Branch `perf/stage-b`.

1. In `src/app/api/v4/turn/route.ts`, read the budget from env:
   `const STAGE_B_MS = Number(process.env.TABLESAY_STAGE_B_MS ?? 2500);`
   Do the same for `STAGE_B_BUDGET_MS` in `dispatch.ts`, through a shared constant in `src/lib/meal/turn/stageb.ts` so they can't drift. The planning bridge already shows during the wait; check that it stays visible until stage B resolves or times out.
2. Shrink the stage B input. In `modelbrief.ts`, send only the **focus** task (task 2), its offer ids and the one pending question. Drop the descriptions of dishes the model can't choose.
3. Cap `max_tokens` for stage B at 700. It's 1500 today, and OpenUI programs for one decision are short.
4. Keep the system prompt byte-identical across turns, so Gemini's implicit prefix caching applies. Nothing per-turn may go in `STAGE_B_SYSTEM`.
5. Add a counter to the turn log, `composer: "b" | "composer" | "b_rejected" | "b_timeout"`. Then run `/v4/eval` with the existing typed set and report in `docs/v4/LOG.md`:
   - the share of turns drawn by stage B
   - p50 and p95 latency

   **Target:** stage B draws at least 70% of turns, and typed p95 is under 4 s.

---

## Task 6: The canvas visuals

Branch `ui/canvas`. Do it as **one PR per component**, in this order:

1. DishCard (with photos)
2. OrderTray (docked mini tray plus the full tray, lanes by group)
3. WaiterVoice
4. Menu home
5. ChoiceChips
6. DishCompare
7. DishExplainer
8. StatusNotice
9. DietMix
10. OpenTasks (new; style it like ChoiceChips' compact chips)

### Source of truth

`docs/v4/codex/canvas/`. Each component has a `X.dc.html` (the component with its props and markup) and an `XStates.dc.html` (every state side by side). The files expect a `support.js` runtime that isn't included. **Read them as markup and CSS, not as runnable pages.** Copy the class structure, spacing, radii, colours, type and keyframes into `src/app/v4/_shell/shell.css` or a co-located CSS module. Don't import the `.dc.html` files.

### Brand tokens

From `canvas/BrandSheet.dc.html`. Define these once as CSS custom properties on `.v4-shell`:

| Token | Value | Use |
|---|---|---|
| `--ts-tomato` | `#C0391F` | primary action, Add, Send |
| `--ts-tomato-deep` | `#9C2A16` | pressed |
| `--ts-saffron` | `#F6B23E` | highlight, glow, shine |
| `--ts-tamarind` | `#2B1A12` | text |
| `--ts-tamarind-soft` | `#5A3F30` | secondary text |
| `--ts-chai` | `#FFF7EF` | page background |
| `--ts-chai-deep` | `#FDE3C8` | card tint |
| `--ts-line` | `#E5CEB4` | borders |
| `--ts-leaf` | `#1E7A3C` | veg and confirmed |

**Type:** Varela Round for numbers, prices and headings. The system UI stack for body text. Check the exact usage in BrandSheet. Load Varela Round with `next/font/google`, not a `<link>`.

### Per component

- **The registry is the seam.** Change only the React component behind each name in `src/lib/meal/openui/registry.tsx`, and its CSS. Keep its props and `@Do` wiring identical, so the composer, stage B and the validator don't change. If a canvas state needs data the props don't carry (protein, photo, the "why I'd pick it" line), read it inside the component:
  - from `DISH_BY_ID` (`macros.protein` becomes "About N g protein"; `hasPhoto` and the photo URL come from the existing photo map)
  - or from `TurnContext`

  Never take it from model text.
- **"Why I'd pick it":** build it deterministically from the task prefs and `matchScore` (task 3), for example "Smoky and grilled, and it's vegan". Never use model prose.
- **Photos:** use the existing Wikimedia images with no credit line (a decision already made). Dishes with `hasPhoto: false` use the canvas's illustrated placeholder style from `DishCard.dc.html`.
- **Motion:** copy the keyframes from the canvas (`dc-floatA`, `dc-wiggleA`, `dc-shine`, `ms-pop` and the others), and respect `prefers-reduced-motion` as the canvas does.
- **OrderTray:**
  - **Docked state:** count, total, "For N · Table T", and per-head total.
  - **Full state:** lanes by audience label, steppers, the two-step Send (fill bar), then "Confirmed by your server".
  - Keep every write through `dispatch`.
- **Menu home** (`canvas/Main.dc.html` is the chosen design; MainB–MainH are earlier explorations, use only if Main lacks a state; the flow is in `FlowPlay.dc.html` and `FlowMap.dc.html`):
  - replaces the empty "What would you like?" start in `src/app/v4/_shell/Shell.tsx`
  - shows the greeting, "Not sure what to order? Ask or type…", "Plan a round", quick filters (Veg, Jain, Mild, Under ₹200), Mumbai favourites with steppers, and the View order bar
  - Filters and steppers dispatch existing ops (`browse` / `stage`). Add no new client-side state outside the store.
- **Layouts D1–D4** (`D1Step*.dc.html` and `TwoUp*.dc.html`): stacked answers, docked tray, sheet and interrupt. Folded turns become the canvas's green summary rows, with "Earlier in this order" pinned at the top.

### Tests

For each component, a render test in `tests/render.test.tsx` or `tests/padpass.test.tsx`:

- the key text and roles are present
- every button has an accessible name
- tapping fires the same action id as before

Keep keyboard and screen-reader behaviour at least as good as today.

**Done when:** on a phone-sized viewport (375×812), the deploy preview's two test turns look like `canvas/D1Step*.dc.html` and `TwoUpDocked.dc.html`, and every test passes.

---

## Out of scope for this plan

- the three-arm experiment
- the rest of phase 5 (porting the menu "+", dish sheet and old sheets through the dispatcher)
- the v2 → v3 import
- PortionPlanner, DrinkPairing, ProteinGoal and the other later canvas components
- renaming the GitHub repo

These are listed in the doc "Tablesay V4: what hasn't shipped". Don't start them unless asked.

## Reporting

After each PR, append to `docs/v4/LOG.md`:

- the date
- the PR number
- what changed
- test counts
- anything that didn't work as planned
