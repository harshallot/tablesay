# Tablesay V4 build log

Follows the "Tablesay V4 implementation plan" phase by phase. Each phase gets a few lines: what changed, evidence, open questions.

## Setup (20 Dec 2026)

- PR #3 confirmed merged into `pad-pass` (merge commit 1d74df9).
- `v4` cut from `pad-pass` at 1d74df9 and pushed.
- Netlify project `tablesay` linked to the repo by Harshal (production branch `v4`). The connector can't link a repo, and its CLI deploy route is blocked from the agent's network, so this step was his.
- Baseline: first `v4` production deploy is ready and tablesay.netlify.app opens with no login and serves Preview 2's code ("Menu Sagar" header). Team login and password protection are off.
- Harshal set `GEMINI_API_KEY` on `tablesay` himself. Not read or verified here.
- `NEXT_PUBLIC_TABLESAY_V4` stays unset until phase 5.

## Phase 0 · Rename, English only, Preview 2 fixes

Branch `v4-p0-rename` → `v4`.

What changed:
- **Rename.** Every "Menu Sagar"/"sagar" name, file, storage key and env var is now Tablesay: `data/tablesay-menu.csv`, `tests/fixtures/tablesay-test-data.json`, `src/components/TablesaySpice/`, `RESTAURANT.name` "Tablesay" with "Just say it at the table.", the notepad wordmark, page metadata, `package.json`, README, DEMO_SCRIPT, CSS comments. `MENU_SAGAR_VOICE_ENABLED` → `TABLESAY_VOICE_ENABLED`, `NEXT_PUBLIC_MENU_SAGAR_PROTEIN` → `NEXT_PUBLIC_TABLESAY_PROTEIN`.
- **Storage migration.** `src/lib/storageMigration.ts` copies `<old>:table:<t>` and `<old>:usual` to `tablesay:` on first load, leaves the old keys in place and sets a marker, so a second load changes nothing and a cleared draft never comes back. It is the only file that names the old prefix.
- **English only.** UI copy: "Surprise me", "Sounds good", "Not today", "You choose", "How hungry are you?", "What is this?", "What would you like?", "How spicy?", "Yes, both", "Just chicken", "Build a round from these?", English examples and placeholders. Hindi number words and Hinglish/Spanish vocabulary removed from `party.ts`, `request.ts`, `orderText.ts`, `ask/decide.ts`, `guide/state.ts`, `localPlanner.ts`, `ProposalSheet.tsx`, `Guide.tsx`, `page.tsx`. `VOICE_INSTRUCTION` is English only and returns `unclear` for non-English speech. The MealPlan prompt no longer allows Hinglish. Identifiers renamed too (`KuchBhi` → `SurpriseMe`, `kuchBhi` → `surprise`).
- **Non-English is refused, not guessed.** `src/lib/language.ts` replaces the old Spanish/Hindi word lists: a request is "not English" when it is mostly another script or mostly words that are neither English nor on the menu. Dish names alone always pass.
- **Photo credits.** No credit line anywhere (dish sheet, deck, menu legend). `src/lib/photo.ts` `photoFor(dishId)` returns `{ url }` only and is the single place to swap in generated images. `photos.generated.ts` is kept as data.
- **Vegan bug.** `vegan` added to `Read` and `Advice`, passed through `suggestFor` and `decide`. A vegan request only gets dishes that are vegan as served (`vegan: yes`); an `on_request` dish is never suggested, because choosing the vegan preparation is the guest's own step.
- **Quantity bug.** "two plates of X", "2 plates of X", "2 plate X" now count 2 (`qtyBefore` in `guide/state.ts`, used by `orderText.ts`). Pieces are never plates.
- **Party count bug.** A smaller "N of us" after a table total is a subset, not a new total (`tableTotal` in `party.ts`). A correction ("six, sorry, seven people") still wins.

Evidence:
- `git grep -i sagar` → only `src/lib/storageMigration.ts`.
- `npm run typecheck`, `npm run lint` (menu checks: 133 dishes, 21 sections) and `npm test`: 237 pass, 0 fail. New tests: `tests/phase0.test.ts` (vegan, all 27 starters × four quantity wordings, six-person total), `tests/storage-migration.test.ts`, photo test in `tests/menu.test.ts`.
- Deploy preview https://deploy-preview-4--tablesay.netlify.app (PR #4): the header and notepad read "Tablesay", the heading is "What would you like?", the three examples are English, and the Paneer Tikka dish sheet shows the photo with its "Reference photo" label and no credit line. Checked in a desktop browser at phone width, 20 Dec.

Decisions recorded:
- Dish-name aliases in the catalogue (for example "murgh tikka", "jeera chawal", "chaach") stay: they are names of dishes, used only to find a dish, never shown as copy.
- The "Reference photo" label on images stays. It isn't a credit, and it keeps the photos honest until generated ones replace them.
- Tests and fixtures that used Hinglish inputs now use English wordings with the same expected results. Tests that check Spanish or Hindi input is refused keep that input on purpose.

Open questions for Harshal:
- The exact six-person request from V4 §07 wasn't available to me (the V4 document isn't in the repo or the review doc). The test uses a reconstruction with the same facts: six people, two plates of chicken lollipop, a Jain pair, two vegans, two separate idea requests. If you have the original wording, I'll add it as a fixture.

## Phase 1 · Meal core

Branch `v4-p1-meal-core` → `v4`. The whole V4 domain as pure, tested TypeScript under `src/lib/meal/`. Nothing imports it yet.

What changed:
- `types.ts`: the v3 meal from Contracts, plus the `Op` union (state writes only) and `RestoreEntry` inverses.
- `money.ts`: `toPaise` at the catalogue boundary, integer sums, `splitPaise` (₹890 four ways is 22250 each), `formatPaise`.
- `policy.ts`: `eligible` (a shared dish must suit every audience it's for and every group inside it; unknown suitability fails a hard rule; no alcohol in suggestions or for kids), `rulesFor`, `ancestorsOf`, `fedBy`, `resolvePhrase` (on the existing name index), `checkPrice`, `checkQty` ("40 naan" for four asks "Did you mean 4?"), `allergyHold`, `holdCovers`. Reuses `jainOk`, `resolvePrep` and `closestDish`.
- `reduce.ts`: one pure `reduce(meal, op)` for every state op. Policy runs inside it. Each op returns an inverse that puts back only what it changed, and only while nothing changed it since. Replaying an op id returns the stored result; the same id with another payload is refused.
- `store.ts`: localStorage under `tablesay:visit:<table>` → meal id and `tablesay:meal:<mealId>`; `current()` adopts another tab's write and re-applies this tab's left-out ops; temporary mode; a `BroadcastChannel("tablesay")` ping on write; `useMeal(selector)`.
- `rebase.ts`: `rebase(changes, meal)` → `{ apply, conflicts, preview }`. Target versions, dependencies and the reducer decide; nothing is dropped.
- `project.ts`: lanes by audience, totals in paise (held lines shown, not counted), dish sums for display, task candidates and legal actions, folded-turn summaries, and the `CompactContext` (no names, notes or model prose; only lines and history capped).
- `migrate.ts`: `migrateV2` (pure, deterministic, reads v2 only) and `importV2` (writes once; a second import changes nothing).

Field refinements (meanings unchanged): `Line.heldReason` ("review" or "conflict"), `Hold.constraintId`, `Op.at` (when the guest acted, used only in round history), `Meal.placedCounts` (Preview 2's "already ordered with the server" counts, kept for phase 5), and `BoundAction` and `Source` shapes.

Decisions recorded:
- A line for a group also feeds every group inside it, so "one of the Jain pair is also vegan" holds Jain Paneer Tikka (milk) for the pair, and chapati stays.
- When a group or restriction changes, lines that no longer fit are held with reason "conflict", kept on screen and never swapped. Lines in a round the server has confirmed are left alone.
- Loosening a restriction (removing it, making it a preference, widening a diet, heat or budget) needs `confirmed: true` from a guest source. Taking a diet rule off a group needs a guest source too. Veg → Jain or veg → vegan is stricter and goes straight through.
- An allergy restriction can't be removed while its hold is active; only `releaseHold` from the server view lifts the hold.
- `replace` stages the new line with `replaces`; the original stays until the round is saved. Removing the swap keeps the original.
- Imported Preview 2 lines go to the table's root audience only when the table has no diet groups. Otherwise, and for any line with a named diner or a Jain preparation, they're held for review.

Evidence:
- `npm run typecheck`, `npm run lint` and `npm test`: 290 pass, 0 fail, including 53 new tests in `tests/meal-*.test.ts` (money, policy, reduce, rebase, project, store, migrate). Every exported function has a test. Property tests: line sums equal totals over random stage/step/remove sequences; splits always add up.
- Flag off: building this branch and `v4` gives the same home page HTML apart from Next's random build id, and the same JS and CSS files byte for byte.

## Phase 2 · Stage A (understanding)

Branch `v4-p2-stage-a` → `v4`. `POST /api/v4/turn` turns a typed or spoken turn into proposed changes. The model only proposes; `serve.ts` checks every proposal against the menu and the meal and returns changes, questions and holds. Nothing is written yet. The route answers 404 unless `NEXT_PUBLIC_TABLESAY_V4=1`.

Model: `gemini-3.5-flash-lite` (Harshal's pick, 20 Dec), through the OpenAI-compatible endpoint, `reasoning_effort: "minimal"`, 10 s timeout, no SDK retries.

What changed:
- `src/lib/meal/turn/`: `schema.ts` (the stage A reply in Zod, per-op rules, and the provider schema), `prompt.ts` (the plan's instruction verbatim, plus field notes and a dish legend for ids in the context), `coverage.ts` (numbers and allergens the reply must account for), `audio.ts` (WAV only, 2 MiB, 30 s), `serve.ts` (envelope, model call, projection into changes and questions).
- `src/app/api/v4/turn/route.ts`: JSON or multipart (envelope plus WAV). Voice needs `TABLESAY_VOICE_ENABLED` (or an evaluation build). Rate-limited outside evaluation builds. Logs only the outcome and the time, never the text, audio or reply.
- Evaluation: `src/lib/meal/turn/eval/` (cases, replay, record format), `src/app/v4/eval/` (built only when `NEXT_PUBLIC_TABLESAY_EVAL=1`), `scripts/eval-*.ts|py`. `netlify.toml` turns both flags on for deploy previews only.
- `policy.resolvePhrase` now needs every food word of a phrase in the dish's name or aliases ("ice cream" no longer finds Cream of Tomato Soup), ignores a leading article, and reads common spellings ("chilly", "chili" → chilli; "kabab" → kebab).

Field refinements (meanings unchanged):
- New op `browse { taskId, reject }`: "more" and "neither" move a task to its next page; "neither" turns down the dishes on screen. Undoable.
- `CompactContext.draftRoundId`; `lastView` now lists dish ids.
- Stage A reply fields beyond the plan's list: `taste`, `constraintType`, `value`, `strength` on changes, and `ref` on audiences, so a suggestion can carry its limit ("spicy starters under ₹1,500") and a new group can be named in the same turn.
- The response adds `questions` (which dish, missing dish, refused, which group, confirm quantity, which line, which task, confirm loosening, coverage), `hold` (words the reply didn't account for) and `next`.

Decisions recorded:
- A model's choice of a line or task counts only if the guest's words point to it (one live line, a word only that line's dish has, or a dish on screen). Otherwise Tablesay asks which.
- A dish for the whole table that some group can't eat asks which group it's for, with the eligible groups as options. Otherwise it's refused with the reason.
- Loosening a restriction always comes back as a question with `confirmed: false`.
- An allergen word with an allergy cue that the reply missed is added as a whole-meal restriction from the host, and unexplained words put the turn on hold with a question.
- "Veg" inside a dish name ("veg spring roll") isn't a diet rule.
- The acknowledgement is dropped if it has digits, ₹, $, number words or more than 80 characters.

Gemini findings:
- It refuses a response schema with `maxItems`, `minItems`, `minimum` or `maximum` (HTTP 400 with no body). Nullable fields need `nullable: true`, with no null inside enums and no `additionalProperties`. Sizes and bounds are checked in Zod instead.
- Without `reasoning_effort: "minimal"` a reply took over 10 s; with it, about 1 to 2 s.
- It often answers 503 (overloaded); the evaluation page retries 5xx twice. The live route doesn't retry: an error is an error.
- My first evaluation runs (about 450 calls) used up the key's free daily quota at about 4:10 PM IST on 20 Dec. Harshal turned billing on for that Google project. The final run re-recorded only what was missing: 71 calls.

Evidence (recorded replies in `tests/fixtures/v4/replies/`, replayed in CI with no model calls; times are the model call):

| Typed | holds | p50 | p95 |
|---|---|---|---|
| Quantity (32 starters × 3 wordings) | 96 / 96 | 1446 ms | 6062 ms |
| Distinct counts | 4 / 4 | 1016 ms | 1793 ms |
| Groups | 5 / 5 | 2012 ms | 4018 ms |
| Allergy | 3 / 3 | 2022 ms | 2063 ms |
| Corrections | 4 / 4 | 1584 ms | 3412 ms |
| Language (Spanish is model-free) | 2 / 2 | 0 ms | 870 ms |
| Two tasks | 1 / 1 | 1370 ms | 1370 ms |
| Exploration | 2 / 2 | 1902 ms | 4968 ms |
| Six-person meal, turns 1–4 | 4 / 4 | 2509 ms | 3374 ms |
| Canvas S1–S5 | 5 / 5 | 2079 ms | 5737 ms |
| All typed | 126 / 126 | 1531 ms | 5759 ms |

| Spoken (synthetic) | holds | p50 | p95 |
|---|---|---|---|
| Quantity | 67 / 96 | 1373 ms | 4433 ms |
| Six-person meal | 3 / 4 | 1467 ms | 2260 ms |
| Canvas S1–S5, silence, noise | 4 / 7 | 1316 ms | 2496 ms |
| All spoken | 74 / 107 | 1381 ms | 4106 ms |

Spoken clips are espeak-ng synthetic speech at 8 kHz, not people. Gemini mishears the Indian dish names ("kothimbir vadi" → "cumin beer mudi", "masala papad" → "Malai Kofta") and dropped "We're four/8" in canvas S1, S4 and S5 and "for the vegans" in six-person turn 3. "Two" was heard in 93 of 96 quantity clips, and every heard count stayed 2. No spoken reply loosened a restriction, saved anything or staged a dish against its group's diet. Harshal accepted these results for phase 2 on 20 Dec; the 33 misses are listed with their transcripts in `voice-misheard.json`, and a new miss fails the test. Real recordings are still due before the release gate, and phase 3 shows spoken changes under "What I heard" for the table to confirm.

- `npm run typecheck`, `npm run lint`, `npm test`: 325 pass, 0 fail.
- Flag off: `next build` of this branch and `v4` give the same home page HTML apart from the build id, and the same JS and CSS files.
- Typed p95 is about 5.8 s of model time, against the release gate's 4 s to first usable action. Phase 3 should acknowledge before the model returns; phase 4 measures the real figure on a phone.

Notes:
- The plan says 24 starters; the menu has 32, and all 32 are tested.
- The six-person wording is still my reconstruction of §07.
