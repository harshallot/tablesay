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

## Phase 3 · Shell, registry, dispatcher, composer

Branch `v4-p3-shell` → `v4`. With `NEXT_PUBLIC_TABLESAY_V4=1`, `/` is the V4 page (`src/app/v4/page.v4.tsx`, rewritten from `/`). With the flag off, the `.v4.tsx` page isn't even built. Every turn is written by the deterministic composer; stage B is phase 4. Current CSS, with V4's own rules in `src/app/v4/_shell/shell.css`.

What changed:
- **Shell** (`src/app/v4/_shell/`): header (wordmark, Menu button that pulses once after 20 s idle on a suggestion, table chip with a two-step "New group at this table"); the feed (pinned "Earlier in this order", folded turns with Edit, the active turn under what was said); the bridge (checklist from the meal's constraints, "Still working" with Stop at 6 s, menu picks at 15 s); the composer (mic, "Say anything, or tap", text); the docked tray with lanes by audience, steppers, Undo and two-step Send ("Yes, send Round 1" / "Not yet"); the 5 s undo toast; the menu sheet filtered to the active task's audience with "Show everything"; the server view (rounds, notes, allergy questions, Confirm order, Release hold).
- **Registry** `tablesay@1` (`src/lib/meal/openui/spec.ts`, `schema.ts`, `registry.tsx`): the 8 components plus `Turn`, props are references only, one custom action `@Do(actionId)`. Adapters read names, prices, quantities, diet marks and photos through `useMeal()` selectors. Snapshots of `library.prompt()` and `toJSONSchema()` in `tests/fixtures/v4/registry/`.
- **Validator** (`validate.ts`): every rule in Contracts, reject whole. Limits: 40 nodes, depth 4, text ≤ 140 characters with no digits, ₹ or allergy, health, safety, kitchen, wait, stock or popularity words.
- **Composer** (`brief.ts`, `compose.ts`): holds first, then notes, questions, one section per open or changed task (cards for 1–3 candidates, a compare for exactly 2 when asked, chips for a question), explainers and the tray. The choice depends only on the task's purpose, candidate count and pending question.
- **Dispatcher** (`dispatch.ts`): the only writer. Text, voice, `@Do` taps, steppers, menu adds, Send and the server-view acts each become guarded commits.
- **Turn log** (`turnlog.ts`): one active turn, the rest folded, the last 20 kept.

Field refinements (meanings unchanged):
- New op `turn` (writes the active turn and folds the previous one; not undoable). `Turn` gains `facts` (host-written question prompts, notes and "What I heard") and `did` (what the turn committed, in host words, for its folded line).
- `stage` gains `fulfils` (a choose tap closes its task in the same write). `BoundAction` gains `label`, an `ops` variant (several ops for one tap) and a `shell` variant (menu, edit, order, dismiss). `Task` gains `visible` (the page and dish ids on screen).
- `useMeal` caches per meal and per selector. Without it, a reused adapter showed the previous task.

Decisions recorded:
- Spoken changes, and any typed turn the coverage check held, wait under "What I heard" until the table taps "Looks right". Typed turns commit at once.
- A dish that some group can't eat offers "For the other two" (or three, four) when the groups are diet subsets, not only when they partition the table.
- Send is two writes: `saveRound` with one op id per proposal revision, then `showServer`. Confirm order and Release hold exist only in the server view.
- Op ids: a language turn's changes use `<eventId>:<changeId>`; a tap uses `<turnId>:<actionId>:<program hash>`, so a double tap on the same screen is one write; steppers get a fresh id per tap, so two deliberate taps count twice.
- React keys are `mealId:turnId:statementName`, and statement names carry the task and dish (`t_<task>`, `d_<task>_<dish>`), so a removed card can't hand its focused button to the next one.
- When a guest asks for a taste ("something crispy"), dishes with that texture come first among the ideas.

Evidence:
- `tests/meal-e2e.test.ts` runs §07 turns 1–4 typed, then the same meal by recorded voice (each turn confirmed with "Looks right"), from recorded stage A replies. After each step it asserts the meal: the party and groups, the "for the other two" tap (2 × lollipop), the vegan Jain guest narrowing the Jain ideas, "neither" turning down the vegans' two with no repeats, lollipop set to 3, a Jain choose (a second tap does nothing), a stepper −1, a reload (state identical), Undo (back to 3), and Send twice (saved once, history of one save and one show). It also checks each folded line.
- `npm run typecheck`, `npm run lint`, `npm test`: 334 pass, 0 fail.
- Flag off: `next build` of this branch and `v4` give the same JS and CSS files and the same home page HTML apart from the build id.
- Deploy preview, typed run at phone width (20 Dec). Turn 3 and the Jain add aren't pictured; the tray shows the Jain dish they added.

| Step | Screenshot |
|---|---|
| Turn 1: six, a Jain pair, two vegans, lollipop to start | ![](img/p3/01-turn1.png) |
| Turn 1 after a reload | ![](img/p3/02-turn1-after-reload.png) |
| Tap "For the other two": 2 × lollipop | ![](img/p3/03-tap-for-the-other-two.png) |
| Turn 2: one of the Jain pair is also vegan | ![](img/p3/04-turn2.png) |
| Turn 4: make the lollipop three | ![](img/p3/05-turn4.png) |
| Correction in the tray: one less lollipop | ![](img/p3/06-correction-one-less.jpg) |
| Undo: back to 3 | ![](img/p3/07-after-undo.png) |
| Send, armed | ![](img/p3/08-send-armed.jpg) |
| Round saved and shown | ![](img/p3/09-round-saved.png) |
| Server view | ![](img/p3/10-server-view.jpg) |
| Confirmed by the server | ![](img/p3/11-server-confirmed.png) |

- The preview run used 5 Gemini calls (turn 1 twice, turns 2, 3 and 4).

Fixed after the preview run: screenshot 5 shows turn 1's folded line reading "3 × Chicken Lollipop" (the lines as they are now) and turn 3 reading "No changes". Folded lines now come from `Turn.did`, written when the change commits: "Table of 6 · 3 groups noted · 2 × Chicken Lollipop", "1 group noted", "Asked for something different". A changed quantity now says "Done" rather than "Added". The e2e test checks all three.

Known gaps:
- The voice run is the recorded-reply e2e test; the preview browser has no microphone. Real recordings are still due before the release gate.
- The waiter line after the server confirms reads "Your round is saved." The guest-facing lint bans "server" and "confirm", so the status toast says "Confirmed by your server" instead.
- The six-person wording is still my reconstruction of §07.

## Phase 4 · Shipped short (20 Dec, Harshal's call: budget nearly out)

- Shipped: stage B with the composer as fallback (a+b) is the default arm, and V4 is on in production (`netlify.toml`, PR #8 and 9d887e8). A model's program shows only if it passes the validator within 1.5 s; otherwise the composer's does.
- Fixed in production: stage B now has its own rate allowance, so it no longer uses up the guest's six turns a minute (turn 4 of the smoke test was refused before the fix).
- Smoke test on tablesay.netlify.app, typed, six-person meal: turns 1–4, "For the other two", the Jain add, a reload, two-step Send and the server's Confirm order all worked, ending at "Confirmed by your server".
- Experiment stopped: only a+b typed ran (40 sessions, about 150 Gemini calls in phase 4). In it stage B usually landed near 1.6–1.8 s and missed the budget or dropped a task, so most screens came from the composer. Not run: the single arm, the spoken runs, the a+composer replay, the results table and the 1–5 helpfulness scoring.
- Untested: voice in production (TABLESAY_VOICE_ENABLED is unset there), real phones over 4G, the held-out paraphrase set, and phases 5 and 6, which are skipped.

## 20 Dec 2026 · Task 1 · [PR #10](https://github.com/harshallot/kesar-lantern-table/pull/10)

- D1 and D4. Each dish question offers the same group once. Answerable questions survive later turns and reloads. Answering or ordering the same dish for a named group clears the question with the write, so Undo restores it. Notices stay on their original turn. Older v3 meals load with an empty pending list.
- D2, D5 and D6. Stage A keeps ingredient and taste. Follow-ups reuse the matching task and reject only the dishes actually on screen. A named order can fulfil a matching request. The compact context already had task IDs and shown history, but the action map included unseen offers. Added the visible page and preferences for matching.
- Node 22 at `077168c` passed `npm ci`, lint, all 343 baseline tests and the production build. After the changes, lint and build passed and 356 tests passed, 0 failed, 0 skipped. One sandboxed run blocked 18 local server tests. They passed with loopback access.
- Both plan turns ran against mocked replies. Live preview testing is pending. Ingredient ranking remains in Task 3.

### 20 Dec 2026 · PR #10 · D1 live preview follow-up

- On the 375 × 812 preview at `503ee2a`, Gemini described both pairs as subsets. The earlier fixture described the other pair as a partition. Two identical chaas choices appeared. The second created a separate tray group for the drinks. The vegan suggestions changed without repeats, Paneer Tikka closed the other task, and Undo and reload kept the question.
- The turn service and pending questions now reuse a matching direct subset as well as a partition. The count must match and the group must have no rules. Nested and intersecting groups stay separate.
- Two regression tests failed before the fix and passed afterward. A policy test covers the group boundaries. Lint, all 359 tests and the production build passed. See the PR for live retest results.

## 20 Dec 2026 · Task 2 · [PR #11](https://github.com/harshallot/kesar-lantern-table/pull/11)

- D8. Expand one request and the oldest pending question. Other requests and questions share one OpenTasks row. A chip switches focus locally. Completing, declining or deferring the focused request opens the next one in asking order. Only displayed cards count as shown, switching tasks preserves Undo, and the acknowledgement and notices share a single waiter line.
- Node 22 at `a878707` passed `npm ci`, lint, all 359 baseline tests and the production build. At `3b90f36` lint and build passed and 365 tests passed, 0 failed, 0 skipped. The six-person replay now opens the Jain request before picking a dish. The original order and dietary checks still apply.
- The first preview showed a summary that repeated the chaas answer's wording and a model layout with three full cards. Shortened the summary and enforced the registry's compact variant for three cards. In the live response, two browse operations targeted the same vegan request. The screen still showed one new set with no repeats. Ingredient ranking and menu variants remain in Task 3.
- Live Gemini on the [PR preview](https://deploy-preview-11--tablesay.netlify.app/) at `3b90f36`, 375 × 812. [Turn 1](img/task-2/01-turn1-question.png) showed one chaas answer for the other two, a separate ideas chip and the vegan starters. [Turn 2](img/task-2/02-turn2-question.png) replaced all three suggestions, kept the question and closed the other request. [Paneer Tikka](img/task-2/03-tray-viewport.png) came to ₹420. [Adding two chaas](img/task-2/05-chosen-tray-viewport.png) made ₹610 in one group. [Undo](img/task-2/06-undo-viewport.png) restored the question and [reload](img/task-2/08-reload-question.png) kept it and the ₹420 tray.
- In a fresh session, [switching requests](img/task-2/10-others-question.png), switching back and [tapping “Not now”](img/task-2/12-advance-question.png) made zero extra turn API calls. The next request opened automatically.

## 20 Dec 2026 · Task 3 · [PR #12](https://github.com/harshallot/kesar-lantern-table/pull/12)

- 3A and 3B (D3). The old sort checked only textures. A shared matcher now scores ingredient, name and aliases, textures and description after eligibility checks. Ties keep catalogue order. Stage B receives the ingredient and cannot put a weaker match first. When the menu has no match, the waiter explains the closest options. Asking for alternatives gets a warm response while the cards load and when they appear.
- 3C (D7). For non-Jain requests, hide the Jain version when the regular dish is eligible. A declined regular dish cannot return as its twin. Jain groups and shared requests still use the full dietary checks.
- Node 22 at `6011a32` passed `npm ci`, lint, all 365 baseline tests and the production build. At `186ac30` lint and build passed and all 375 tests passed, 0 failed, 0 skipped. A new test initially assumed three smoky vegetarian starters. The catalogue has two, so the test now checks descending scores and the strongest match first.
- Both acceptance turns passed with mocked replies and then live on the [Vercel preview](https://tablesay-git-fix-ranking-burn-the-chat.vercel.app/) at `f3854ba`, 375 × 812. [Turn 1](img/task-3/01-turn-1.jpg) explained the smoky mismatch and showed [three vegan starters](img/task-3/02-vegan-starters.jpg). [Turn 2](img/task-3/03-turn-2.jpg) offered [three new starters](img/task-3/04-alternatives.jpg) warmly, closed the paneer request and kept the chaas question. No Jain twins appeared.
- [Paneer Tikka](img/task-3/05-tray.jpg) was ₹420. [Two chaas](img/task-3/06-chaas.jpg) brought the same group to ₹610. Undo and [reload](img/task-3/07-reload.jpg) restored the question and ₹420 tray. Nothing was sent to the server.
- A separate run confirmed [paneer in all three slots](img/task-3/08-paneer.jpg) and [warm loading copy](img/task-3/09-loading.jpg). One extra attempt returned an unreadable Stage A reply and left the tray empty. Retrying both turns succeeded.
- Task 6 follow-up. At 375 × 812 the input bar can cover the task option chips at the bottom. The layout is unchanged in this PR.

## 20 Dec 2026 · Task 4 · Voice

- Harshal tested voice on a real phone over mobile data. Both spoken acceptance turns passed.

## 20 Dec 2026 · Task 5 · [PR #13](https://github.com/harshallot/kesar-lantern-table/pull/13)

- D9. The route and dispatcher now share a 2,500 ms default deadline, configurable at build time with `TABLESAY_STAGE_B_MS`. Only the evaluation build can observe replies after that deadline. The static system prompt stays identical across turns. The 700-token response covers one focused decision. The brief carries the ranked offer and action IDs, selected question and any requested explainer IDs. The host supplies the summary chips and checks the whole screen before display.
- The turn log keeps the original outcome across taps. The [live typed evaluation](img/task-5/typed-eval.jpg) ran on a [protected Vercel build](https://tablesay-bmtqedqa5-burn-the-chat.vercel.app/v4/eval) of `7ab31a3` with the evaluation flag enabled for that build only. The usual PR preview returned 404 for this page. Ran `/v4/eval?arms=1&arm=a%2Bb&mode=typed&gap=500` with live Gemini, 40/40 sessions and 62/62 typed requests completed.
- Stage B drew **26/62 typed turns (41.9%)** and **26/35 attempted screens (74.3%)**. Outcomes were 26 `b`, 27 `composer`, 9 `b_rejected` and 0 `b_timeout`. The 70% target was missed across all turns and met among attempts. Under the existing rules, 27 turns went straight to the composer. Even accepting every attempt would give 35/62 (56.5%). Eligibility stays unchanged as requested.
- **Send to usable screen** across all 62 typed turns, including fallbacks, was **2,101 ms p50 and 3,086 ms p95**. The p95 met the under-4 s target. Acknowledgement was 1,342/1,818 ms and Stage B server time across 35 attempts was 915/1,091 ms (p50/p95). The evaluator uses nearest-rank percentiles and excludes local taps.
- Validation caught seven text failures, one incomplete program and one dish failure. Two scripted taps could not find their targets in `smoky-vegan` and `p-jain-friend`. Those sessions did not complete every action. All typed turns are included above.
- Node 22 at `9fc9688` passed `npm ci`, lint, all 375 baseline tests and the default build. At `7ab31a3`, lint, all 378 tests (0 failed, 0 skipped), the default build and the V4 evaluation build passed. In a local browser with recorded responses the bridge covered a 1.7 s success. With a 3.2 s reply it was visible at 2.23 s, the fallback was visible by 2.56 s and the late reply did not replace it.

- Follow-up for Stage B. Whenever `validateProgram` rejects a program, log its reason code and whether it failed the initial check or the check after rebuilding the brief. This will help diagnose the 9 fallbacks in 35 attempts without logging guest text or model output.

## 20 Dec 2026 · Task 6 · DishCard · [PR #14](https://github.com/harshallot/kesar-lantern-table/pull/14)

- Full and compact DishCards use the existing Wikimedia photo map, the illustrated fallback, catalogue prices, spice, portion and approximate protein. No serving temperature is recorded. “Best match” requires a unique positive top score among the visible offers. A tie or a miss gets no badge. The reason uses catalogue facts selected with the task preferences.
- Add still fulfils the request. The chosen card stays on screen with its own draft line and a version-checked `setQty` stepper. The next request stays folded and its cards stay out of the shown history until the guest taps Next or sends a turn. The host supplies the added line and the existing focus action. The OpenUI contract and validation are unchanged.
- The [side-by-side screenshots](https://github.com/harshallot/kesar-lantern-table/pull/14) cover recommended, added, sold out, compact and compact added states at 375 × 812. The canvas runtime was absent, so the comparison uses static reference markup and the isolated React card with identical catalogue fixtures. All dishes were available, so sold out used a local fixture. The compact thumbnail also gets the illustrated fallback. The first comparison caught the full stepper’s plus colour and compact spacing. Both were corrected.
- Node 22 at `756f2a0` passed `npm ci`, lint, 378 tests and the build. At `2d716dc`, lint, all 384 tests (0 failed, 0 skipped), the default build and V4 build passed. The six-person replay and auto-advance checks now expect the requested Next chip after a card tap.
- Both acceptance turns passed with live Gemini on the [Vercel preview](https://tablesay-git-ui-canvas-burn-the-chat.vercel.app/) at `2d716dc`, 375 × 812. [Turn 1](img/task-6/dish-card/turn-1.jpg) showed one “For the other two” choice and [three vegan starters](img/task-6/dish-card/turn-1-cards.jpg). [Turn 2](img/task-6/dish-card/turn-2.jpg) kept the chaas question, showed [three different starters](img/task-6/dish-card/turn-2-cards.jpg) in one vegan request and closed the other request. [Paneer Tikka](img/task-6/dish-card/tray.jpg) was ₹420. [Two chaas](img/task-6/dish-card/chaas.jpg) brought the same group to ₹610. Undo and reload restored the question and ₹420 tray.
- A further live check showed [one Best match](img/task-6/dish-card/badge.jpg) for smoky paneer. [Add kept only Paneer Tikka and the Next chip](img/task-6/dish-card/added-next.jpg). Stepping that line took the tray from ₹840 to ₹1,260 and back. Next opened the vegan request. After choosing Mango Ice Cream, sending a quantity change also opened the vegan request. The compact photo opened the correct dish explanation without changing the tray. Nothing was sent to the server.
- OrderTray follow-up. Fix the task option chips obscured by the input bar at 375 × 812 in the OrderTray PR.

## 20 Dec 2026 · Task 6A · OrderTray · [PR #15](https://github.com/harshallot/kesar-lantern-table/pull/15)

- Merged DishCard #14 into `v4` and branched `ui/order-tray` from `1c737db`. The dock shows count, table, total and a rounded estimate per person when the party size is known. The full tray uses audience lanes, catalogue amounts, notes and steppers. Held items are visible and excluded from counts and totals. The host review action and dispatcher are unchanged.
- Send still takes two taps. Editing the meal clears the first tap. The fill bar leads to a waiting state until the server confirms. The [local six-person check](img/task-6/order-tray/local-confirmed.jpg) covered two lanes, “Not yet”, editing, Undo, both Send steps, confirmation in Server view and locked lines after reload. No order was sent on Vercel.
- [Canvas and build comparisons](https://github.com/harshallot/kesar-lantern-table/pull/15) cover Empty, Draft, Sending, Sent and Mini plus the extra review step at 375 × 812. The export lacks `support.js`, so the references use the static markup with the same catalogue fixtures as the isolated React components. The plan adds group labels, steppers and a per-person estimate. The build uses actual server status and omits the sample kitchen ETA. The initial comparison caught a wrapped estimate and the local flow exposed a duplicate confirmation. Both were corrected.
- Node 22 on `1c737db` passed `npm ci`, lint, 384 tests and the build. At `7161130` lint, all 389 tests (0 failed, 0 skipped), the default build and the V4 build passed.
- Both live Gemini turns passed at 375 × 812 on the [PR's Vercel preview](https://tablesay-git-ui-order-tray-burn-the-chat.vercel.app/) at `7161130`. [Turn 1](img/task-6/order-tray/turn-1.jpg) had one “For the other two” answer and [three vegan starters](img/task-6/order-tray/turn-1-options.jpg). [Turn 2](img/task-6/order-tray/turn-2.jpg) kept the chaas question, replaced all three suggestions in [one vegan section](img/task-6/order-tray/turn-2-options.jpg), closed the others' request and added [Paneer Tikka for ₹420](img/task-6/order-tray/paneer.jpg). [Two chaas](img/task-6/order-tray/chaas.jpg) cleared the question and brought that group to ₹610. Undo and [reload](img/task-6/order-tray/reload.jpg) restored the question and ₹420 tray. The stepper changed the total to ₹840 and back.
- The feed now scrolls above the composer, tray and Undo. At maximum scroll the last option ended at y=653 with the input starting at y=669. [With Undo visible](img/task-6/order-tray/undo-options.jpg) the row ended at y=581 and Undo started at y=597. Tapping [Not now](img/task-6/order-tray/not-now.jpg) deferred the request and Undo restored it.
- Harshal set the remaining Task 6 order to B WaiterVoice, C Menu home, D ChoiceChips + StatusNotice + DietMix + OpenTasks, E DishCompare + DishExplainer, F layouts D1–D4 and folded green summary rows. Each batch waits for the previous PR's review. D and E group screenshots under a heading for each component.

## 21 Dec 2026 · Task 6A · Motion check · [PR #15](https://github.com/harshallot/kesar-lantern-table/pull/15)

- Compared all 12 keyframes and timings against the DishCard and OrderTray canvases. All were wired. The waiting ticket ran only twice, so `ot-ticket` now repeats every 0.8 s while waiting. The 1.6 s fill still runs once. Only Server view can confirm. The canvas uses `ot-rise` on the mini tray and on the confirmation, with no separate entry animation on the full sheet.
- In the local production build, the Add and quantity controls alternated `dc-floatA`/`dc-floatB` and `dc-wiggleA`/`dc-wiggleB`. Verified `dc-shine`, `ms-pop`, `ot-badge`, `ot-rise`, `ot-ticket`, `ot-fill`, `ot-spark` and `ot-bell` on their matching elements. In a separate local run with the built reduced-motion rules forced on, all 12 computed animations were off and the floats were hidden.
- The [375 × 812 recording](img/task-6/order-tray/add-to-confirmed.gif) uses a local Stage A fixture for the initial suggestions. The production UI handles Add, increment, opening the tray, both Send taps and confirmation in Server view. No live order was placed. Lint, all 390 tests and both default and V4 builds passed. The regression tests cover ticket looping, reduced motion and replacement of the waiting state by the confirmation.

## 21 Dec 2026 · Task 6A · Read-only tray · [PR #15](https://github.com/harshallot/kesar-lantern-table/pull/15)

- The tray opens [read-only](img/task-6/order-tray/chaas.jpg). [Change something](img/task-6/order-tray/chaas-edit.jpg) replaces each editable draft line’s quantity prefix with one stepper. Held, shown and confirmed lines stay read-only. Done editing, reopening and the first Send tap return to prefixed quantities. Group labels and “Send to your server” are unchanged. The existing dispatcher still applies each quantity change immediately.
- Updated the 375 × 812 canvas comparisons for Empty, Draft, Sending, Sent and [Mini](img/task-6/order-tray/build-mini.jpg), plus [editing](img/task-6/order-tray/build-edit.jpg) and [Send confirmation](img/task-6/order-tray/build-review.jpg). The [new recording](img/task-6/order-tray/add-to-confirmed.gif) covers Add, View round, Change something, a quantity change, Done editing, both Send taps and server confirmation using a local test meal.
- At `5fbf668` lint, 391 tests (0 failed, 0 skipped) and both production builds passed. The render tests now check one quantity per line, read-only confirmation, stale review, locked lines and mixed rounds. Both live turns passed on the [Vercel preview](https://tablesay-git-ui-order-tray-burn-the-chat.vercel.app/) at 375 × 812. [Turn 1](img/task-6/order-tray/turn-1-options.jpg) showed one chaas choice for the other two. [Turn 2](img/task-6/order-tray/turn-2-options.jpg) kept it, changed all three vegan offers and added ₹420 Paneer Tikka. The [docked mini tray](img/task-6/order-tray/docked-mini.jpg) showed three items and ₹610 after adding the two chaas. Edit and Done, closing in edit mode, Undo, reload, the ₹420 to ₹840 step and back, and the bottom option tap all passed. No live order was sent.

## 21 Dec 2026 · Task 6A · Staff access · [PR #15](https://github.com/harshallot/kesar-lantern-table/pull/15)

- The guest tray used to open an unauthenticated sheet containing submitted rounds, groups, notes and allergies. Anyone could release a hold or confirm an order. Both controls supplied the same trusted string. Undo could also remove an active allergy hold. The [guest tray](img/task-6/order-tray/chaas.jpg) now has no staff link. The reducer blocks that Undo, the old string, and approvals for a changed meal.
- Staff open `/server` on the same site in the table phone’s browser. A second tab can keep the guest receipt open. Review the allergen and group or the submitted round, choose the action, enter the staff PIN and tap the action again. Configure `TABLESAY_STAFF_PIN` privately on the server with 8–12 random digits and redeploy to enable it. No deployment settings changed. Without the PIN, [staff actions stay disabled](img/task-6/order-tray/staff-disabled.jpg).
- The server checks each action separately and returns no session. The only request fields are the action type and PIN. A running instance limits failed attempts to five per minute. The configured page displays the local meal before PIN entry. The PIN protects actions in the app. The meal is still browser-local, so someone able to edit browser storage could alter that copy.
- At `1c1deac` lint, 396 tests (0 failed, 0 skipped), and the default and V4 builds passed. Both acceptance turns passed on the [Vercel preview](https://tablesay-git-ui-order-tray-burn-the-chat.vercel.app/) at 375 × 812. The chaas question persisted, all three vegan suggestions changed, and ₹420 became ₹610 for the other two. Ordinary Undo and reload restored the question. A separate simulated peanut allergy survived [Undo](img/task-6/order-tray/hold-undo.jpg) and [reload](img/task-6/order-tray/hold-reload.jpg). No live order was sent.
- On the local production build with a disposable PIN, [a wrong PIN](img/task-6/order-tray/staff-denied.jpg) left the hold active after reload. [Staff approval](img/task-6/order-tray/staff-released.jpg) released it and kept the allergy visible. The [updated recording](img/task-6/order-tray/add-to-confirmed.gif) shows the guest flow, the separate staff tab and confirmation reaching the original receipt.

## 21 Dec 2026 · Task 6E · DishCompare and DishExplainer · [PR #16](https://github.com/harshallot/kesar-lantern-table/pull/16)

- Restyled DishCompare and DishExplainer to the canvas on `ui/compare-explainer` from `v4` @ `0c0feea`. Props, registry names and @Do wiring are unchanged. New CSS is in `src/app/v4/_shell/compare-explainer.css`; faces are in `src/lib/meal/openui/CompareExplainer.tsx`. Keyframes copied from the canvas: `cp-nudge`, `cp-stamp`, `de-chip`, `de-grow`, `de-step`, `de-chomp`, `ms-pop`, all off under `prefers-reduced-motion`.
- The compare badge reads "Best match" and only on the strictly higher `matchScore` card. Chosen is read from the meal (task fulfilled, exactly one of the pair in the round). Rows and verdict use catalogue fields and task prefs only; the canvas "Served" row and sample Jain Yes/Yes are not copied.
- The explainer shows the single catalogue ingredient chip plus description, taste bars derived from spice/textures/description, portion and serves, and "The short version" facts instead of invented eating steps. Its canvas footer buttons are not wired because the props carry no @Do action; an "In your round" status shows instead when the dish is in the meal.
- Canvas vs build screenshots at 375 × 812 for Deciding, Chosen, Mild and tangy and Spicy one are in the PR (SVG-wrapped JPEGs under `docs/v4/img/task-6/compare-explainer/`). Baseline on `0c0feea`: lint, 396 tests and build passed. After: lint, 400 tests (0 failed) and build passed, Node 24 locally.

## 21 Dec 2026 · Task 6E · DishExplainer photo header · [PR #16](https://github.com/harshallot/kesar-lantern-table/pull/16)

- DishExplainer now opens with the dish photo as a 140px header, reusing DishCard's `Photo` component, crop, radius and diet mark with no credit line; dishes with `hasPhoto` false show the illustrated plate placeholder. The photo fades in first (`de-photo`), then the `de-chip` / `de-grow` / `de-step` sequence; `prefers-reduced-motion` shows everything at once.
- Updated canvas vs build screenshots at 375 × 812 for both explainer states: Mild and tangy (Dahi Batata Puri, with photo) and Spicy one (Mutton Rassa, hot with no photo, placeholder shown), SVG-wrapped under `docs/v4/img/task-6/compare-explainer/`. Lint, 400 tests (0 failed) and build passed, Node 24 locally.

## 21 Dec 2026 · PR #16 · Stored taste estimates

- Ran scripts/taste-profiles.ts once with Gemini in an isolated Tablesay preview build. All 133 dishes passed the strict Zod check, including every catalogue ID. The checked-in file contains only estimated scores from 0 to 3 and up to three approved taste words per dish.
- DishExplainer and DishCompare now show those estimates. Spice still comes from the catalogue. No guest request triggers generation. Updated the old tests that inferred intensity from texture words and added schema and rendering tests.
- Node 22 lint, 402 tests and both builds passed. Vercel keeps preview secrets on the deployment, so the generation ran there without exporting credentials. The combined preview check is recorded with #18.

## 21 Dec 2026 · Fix · Compare from speech and typing · [PR #17](https://github.com/harshallot/kesar-lantern-table/pull/17)

- Stacked on PR #16 (`ui/compare-explainer`); merge #16 first. A language turn with intent `compare` resolving exactly two dishes now shows one DishCompare instead of two DishExplainers. If both dishes are visible in an open task, that task and its choose actions are used; otherwise a task-less compare carries the pair, the host Best-match verdict and two pick options (`c_cmp_<dish>`), and `validateProgram` checks the pair, statement name and pick ids exactly.
- Task-less picks stage for the whole table under the same audience and eligibility rules as ordering by name. If the dish does not suit someone, the pick asks who it is for via the existing `which_audience` question; other refusals surface as the existing refused note. "Best match" shows only when the turn stated prefs to score against. Stage A fields now name "A or B?", "should I have A or B" and "difference between A and B" as intent compare.
- Lint, 409 tests (0 failed; 400 on PR #16 + 9 new in `tests/compare-language.test.ts`) and build passed, Node 24 locally. The four phrases are covered as typed turns through the real stage A projection in tests. Live typing on the [Vercel preview](https://tablesay-git-fix-compare-from-language-burn-the-chat.vercel.app) (bot: Ready) could not be completed from the sandbox: headless Chromium failed on goto with `ERR_TUNNEL_CONNECTION_FAILED`, so no live screenshots are claimed. Speech cannot be tested headless; typed turns exercise the same language path. Nothing was merged.

## 21 Dec 2026 · Fix · Not on the menu · [PR #17](https://github.com/harshallot/kesar-lantern-table/pull/17)

- "What's mango lassi?" used to ack "I can tell you about the mango lassi." with no card, because the phrase resolves to no catalogue dish and nothing corrected the model. Now the host detects it deterministically (explain/compare intent, an unresolved phrase resolving to no dish, no focus ids; ambiguous phrases are not this case), overrides the ack with "Mango lassi isn't on our menu. Closest we have:", and offers the closest real alternatives as cards.
- Alternatives come from token overlap with the catalogue (`closestAlternatives` in `policy.ts`): "mango lassi" gives Sweet Lassi and Aam Panna, never an invented dish; a phrase with no close overlap ("unicorn soup") gets the plain notice and no cards. Card Add buttons stage for the whole table under the same audience and eligibility rules as ordering by name, asking who it is for when a dish does not suit someone; `validateProgram` requires the exact alternative cards, and the stage B brief carries them so a model program cannot drop or invent them.
- [Screenshot](img/compare-fix/not-on-menu.svg) at 375 × 812 from a local harness with the real DishCard faces and host note (dish photos do not load in the sandbox, so the photo boxes are blank; the second card's Add is below the fold). Lint, 413 tests (0 failed; 409 before + 4 new) and build passed, Node 24 locally. Live preview testing is left to the owner: the Vercel preview has Deployment Protection, so it cannot be opened from the sandbox. Nothing was merged.

## 21 Dec 2026 · Fix · Not-on-menu refinements · [PR #17](https://github.com/harshallot/kesar-lantern-table/pull/17)

- Protein line hides when protein is under 2 g on every card surface: DishCard (visible and screen-reader text), the DishCompare protein row (row omitted when both are under 2 g, "—" for the low side otherwise) and the DishExplainer facts (serves text stays). At 2 g or more it still reads "About N g protein".
- Not-on-menu alternatives now show as compact DishCards (thumbnail, name, price, +) instead of full cards, keeping the same `c_alt_<dish>` Add ids, ask-who behaviour and exact `validateProgram` checks. Each carries a host-written "Why I would pick it" line explaining the closeness from catalogue fields only ("Closest to a mango lassi: sweet and creamy." / "…sweet-sour and fruity."); the line rides in the host turn fact and stage B brief, so a model program cannot drop or replace it. A diet (Jain, vegan) is mentioned only when an audience at the table lives by that rule and the dish truly meets it.
- [Screenshot](img/compare-fix/not-on-menu.svg) updated at 375 × 812 from a local harness: both compact cards fully visible with why lines and + buttons, Aam Panna with no protein line (dish photos do not load in the sandbox, so the photo boxes are blank). Lint, 415 tests (0 failed; 413 before + 2 new) and build passed, Node 24 locally. Live preview testing is left to the owner (Deployment Protection). Nothing was merged.

## 21 Dec 2026 · PR #17 · Keep the remaining audience on a request

- Stage A now assigns “for the others”, “the rest” and “everyone else” to the remaining group. When a suggestion names that group but loses its reference, the host can recover an unambiguous link. A matching ingredient or taste can fulfil a request for that audience or a whole-table order after eligibility checks. Ties stay open.
- Compact alternatives now leave diet claims to the host reason even for screen readers. Kept the low-protein cutoff. The original #16 run lost the audience. The same two prompts passed on Vercel production v4 at 0c0feea and on the original #18 preview, so those runs did not establish a regression.
- Node 22 lint, 419 tests and both builds passed. Added mocked turn and rendering coverage. See #18 for the final stacked preview check.

## 21 Dec 2026 · Task 6D (part) · StatusNotice and DietMix · [PR #18](https://github.com/harshallot/kesar-lantern-table/pull/18)

- Stacked on PR #17 (`fix/compare-from-language`), itself stacked on PR #16; merge order #16, then #17, then this. StatusNotice and DietMix only from Task 6D; ChoiceChips and OpenTasks are not in this PR. Props and @Do wiring are identical, with no schema, composer, stage B or validator changes. New CSS is in `src/app/v4/_shell/status-dietmix.css`; faces are in `src/lib/meal/openui/StatusDietMix.tsx`.
- StatusNotice: allergy holds use the canvas allergy look (shield, `sn-pulse`, `sn-in`), conflict holds the canvas info look (the canvas has no conflict kind). Title and body keep the previous copy meaning; the allergen name and held dish names are read host-side from the store. `role="status"` is preserved and a released or missing hold renders nothing. Flagged in the PR instead of added: canvas kinds `sent`/`waiter`/`unavailable`/`info` and its action buttons, which the `{ holdId }` props cannot carry (allergy holds are released only from the server view), and canvas `role="alert"`.
- DietMix: the registry component is one task's section, restyled in the canvas visual language — Varela heading with diet marks from the task audiences' stored rules, diet line, allergy line in red when the table has an allergy restriction, white panel, canvas-style option chips firing the same host action ids. The task-less not-on-menu alternatives section from PR #17 keeps working in the same panel. Flagged in the PR instead of added: the canvas "Who eats what?" counts editor (steppers, subset rows, allergy chips, Done, confirmed summary with Change), which `{ taskId, cards, optionIds }` cannot carry.
- Canvas vs build screenshots at 375 × 812 for allergy, conflict, task section and task-less alternatives are in the PR (SVG-wrapped JPEGs under `docs/v4/img/task-6/status-dietmix/`; dish photos do not load in the sandbox, so photo boxes are blank). Lint, 418 tests (0 failed; 415 on PR #17 + 3 new render tests) and build passed, Node 24 locally. Live preview testing is left to the owner (Deployment Protection). Nothing was merged.

## 21 Dec 2026 · Task 6D (part) · DietMix elicitation · [PR #18](https://github.com/harshallot/kesar-lantern-table/pull/18)

- DietMix now asks who eats what before group suggestions when the mix is unknown. Host-deterministic triggers in `serve.ts`: a number of people only ("we are 8", total preset), a plural group order mentioning a category or diet ("we want starters", "something for everyone, some Jain" — Jain/vegan rows slide in when mentioned), and a plural preference ("we want to eat spicy" — editor first, then a mild/medium/hot ChoiceChips question, then suggestions; a specific level like "very spicy" skips the question). No trigger for a single person, a known mix, a direct dish order, or explain/compare.
- Counts live in audiences (veg and non-veg partition the table; Jain and vegan are subsets of veg, capped by it), never in component state. Steppers, allergy chips, Done and Change are host-issued action ids in the brief, checked exactly by `validateProgram`; the editor is a host section spliced around any model program, and the stage B brief carries its option ids so a model cannot invent counts or diets. Done advances to the spice question or to one suggestion task per side of the table; the confirmed summary ("3 veg (1 Jain) · 1 non-veg", allergy in red) persists with Change to reopen. A typed or spoken answer while the editor is open ("four of us, two veg, one Jain, no peanuts") is host-checked (counts sum, subsets fit) and advances the same way; an inconsistent answer re-asks with a status note and leaves the counts untouched.
- Canvas vs build screenshots at 375 × 812 for default veg/non-veg, Jain row, too-many and confirmed-with-allergy are in the PR (SVG-wrapped JPEGs under `docs/v4/img/task-6/status-dietmix/`). Allergy chips use catalogue allergens (Egg instead of the canvas Mushroom, which no dish carries); an allergy chip cannot be toggled off in the editor once its hold is active, because allergy holds are released only from the server view. Lint, 430 tests (0 failed; 418 before + 11 new in `tests/dietmix.test.ts` + 1 render test; brief/model-brief fixtures gained the new `dietMix` field) and build passed, Node 24 locally. Live preview testing is left to the owner (Deployment Protection). Nothing was merged.

## 21 Dec 2026 · Fix · DietMix allergy chips · [PR #18](https://github.com/harshallot/kesar-lantern-table/pull/18)

- Owner live-test found the allergy chips broken: each selection stacked a StatusNotice above the DietMix card and the chip could not be deselected. Root cause: the reducer raised one allergy hold per allergy constraint the moment it was declared, and loosening a held allergy is refused outside the server view. Now a declaration (chip tap or spoken) only creates the constraint that filters suggestions; a hold materialises only when a line in its scope exists to hold — from Done when a covered line is already staged, or from a later staging — and while the editor is unconfirmed it waits for Done. Active holds with nothing in scope are pruned on the next sync, which heals meals saved with the stacked notices, and the brief lists a notice only for a hold with a covered line.
- Chips are a normal multi-select toggle in the editor (selection in the store, undoable); deselecting removes every meal allergy constraint for that allergen, including one a spoken answer created, so voice declarations can be corrected by chip. After Done/Change a chip is locked only when a real hold covers a staged line, shown disabled with the reason in its label, tooltip and a note under the chips; the server view still releases it. Saving/showing a round covered by an allergy with no server-released hold stays blocked.
- [Screenshot](img/task-6/status-dietmix/dietmix-allergy-chips.svg) at 375 × 812 from a local harness: two allergies selected in the editor, no status cards above it. Lint, 434 tests (0 failed; 430 before + 3 DietMix + 1 reducer) and build passed, Node 24 locally. Live preview testing is left to the owner (Deployment Protection). Nothing was merged.

## 21 Dec 2026 · PR #18 · DietMix controls and combined review of #16–#18

- Skip opens table suggestions and keeps the requested course, preferences and stated restrictions. No mushroom and No paneer filter suggestions only. Neither holds existing lines. The disabled allergy chip explains how to ask staff for help. Release remains PIN-checked in /server. OpenUI also rejects any other issued action in the tray slot.
- The first live Skip test exposed a plural course with no results and a false order acknowledgement. Reproduced both in a regression test, normalised the course and corrected the waiter line. An extra test request also needed a retry. Final Node 22 lint, 443 tests and default and v4 builds passed.
- Live Gemini at 375 × 812 on the combined Vercel preview (6fdee79) passed both acceptance turns. The three vegan recommendations changed, the chaas question stayed open and the remaining group's paneer task closed with one ₹420 Paneer Tikka. The tray also reached ₹610 with two chaas and Undo restored the question in the earlier preview check.
- Pav Bhaji showed the stored estimate and catalogue spice. The comparison had both choices and picking Hara Bhara Kebab added ₹315. Mango lassi returned two compact alternatives with reasons, no low-protein line, and a vegan reason only for Aam Panna with a vegan rule. Verified Skip, Mushroom Tikka before and after filtering, and a locked Peanut chip over an unsent test order. No order was sent. Screenshots are in [combined preview](img/task-6/combined-preview).

## 21 Dec 2026 · Task 6B · WaiterVoice · [PR #19](https://github.com/harshallot/kesar-lantern-table/pull/19)

- Added the five WaiterVoice states from [the component](https://github.com/harshallot/kesar-lantern-table/blob/47195503c62ab528acc57a4aea34710d0419009f/docs/v4/codex/canvas/WaiterVoice.dc.html) and [its states](https://github.com/harshallot/kesar-lantern-table/blob/47195503c62ab528acc57a4aea34710d0419009f/docs/v4/codex/canvas/WaiterVoiceStates.dc.html). The guest’s words and one waiter reply scroll with the turn. The mic strip stays above the input and tray. The Speaking bell rocks on a text reply, with “Tap to talk” on the mic strip because there is no spoken playback. The app uses English greetings, the actual recorder status and checked turn content. The static comparisons use the sample copy.
- The recorder drives Listening. Conversion and pending turns show Thinking. Silence, a blocked or unsupported mic and missed replies offer typing, retry and the canvas examples. Examples go through the same typed dispatcher. Spoken proposals still need “Looks right”. The OpenUI contract, validator, recorder and meal operations are unchanged.
- Captured every canvas/build pair at 375 × 812 using the exported markup with the same animation time on both sides. The export has no support.js. Fixed a transcript width mismatch seen in the first comparison. Checked all 11 `wv-*` bindings and forced the compiled reduced-motion rules on locally for all five states. No WaiterVoice animation remained active. The [8.64 s recording](img/task-6/waiter-voice/listening-thinking.gif) uses a synthetic audio stream and a local fixture reply in the production build. It exercises recording, WAV conversion, waiting and [What I heard](img/task-6/waiter-voice/app-review.jpg). Cancel, Edit, Looks right and [blocked mic recovery](img/task-6/waiter-voice/app-missed.jpg) worked locally. No new real-phone speech test.
- Baseline `0c0feea` passed `npm ci`, lint, 396 tests and build. At `aacf823` lint, 402 tests (0 failed, 0 skipped) and both default and V4 production builds passed. Both typed acceptance turns passed with live Gemini on the [PR’s Vercel preview](https://tablesay-git-ui-waiter-voice-burn-the-chat.vercel.app/) at 375 × 812. [Turn 1](img/task-6/waiter-voice/turn-1.jpg) had one chaas option for the other two. [Turn 2](img/task-6/waiter-voice/turn-2.jpg) kept it, changed all three vegan suggestions without repeats and added ₹420 Paneer Tikka. [Two chaas in the same group](img/task-6/waiter-voice/chaas.jpg) made ₹610. [Undo and reload](img/task-6/waiter-voice/reload.jpg) restored the question and ₹420 tray. At maximum scroll the [last options](img/task-6/waiter-voice/turn-2-options.jpg) ended 16 px above the mic strip, or 16 px above [Undo](img/task-6/waiter-voice/undo-options.jpg) when visible. Not now and Undo both worked. No live order was sent.

## 21 Dec 2026 · PR #19 · WaiterVoice and empty tray after #16–#18

- Rebased on v4 at 4da1933. Preserved the comparison, explainer, StatusNotice, DietMix, language handling, static profiles, validation and render tests alongside WaiterVoice.
- The resting mic strip is 48 px with a 44 px mic. Its four soft layers keep drifting. Listening and Thinking ramp the faster, wider motion on those same layers and expand the strip to 96 px. Forced reduced motion on the production CSS left all five states static at 48 px with readable state labels and the mic and waveform cues.
- The empty mini tray is hidden. The first item slid the dock from 0 to 76 px in the 375 × 812 preview, and removing it returned to 0. A held-only round keeps its review path and hold amount without a zero total. Updated the old empty-tray assertion and added first item, last removal, held-only, motion and reduced-motion coverage.
- Node 22 lint, all 450 tests and both builds passed. On the Vercel preview at 1f0cece, both live Gemini acceptance turns passed with one chaas option, three different vegan ideas, a closed paneer request and ₹420 in the tray. Answering the question produced ₹610 in one group. Undo and reload restored the question and ₹420. The bottom options remained reachable with Undo visible. The explainer, two-dish comparison, mango lassi alternatives and No mushroom with Skip also passed.
- [Screenshots and recording](img/task-6/waiter-voice) include all five canvas comparisons and a 10.16 s sequence from neutral through listening and thinking back to neutral. The recording used the local production bundle with synthetic audio and a fixture transcript. The preview prompts were typed. No order was sent.

## 21 Dec 2026 · PR #21 · Elicitation + Menu home logic

- Started from v4 at `3e5cc93` after #20 and #19. Closed #9 as superseded.
- Wired single and multi ChoiceChips, confirmed answers with Change, PartySize, SpiceLevel and BudgetPicker through the host brief, both registries, validation, dispatch and undo. DietMix takes precedence over PartySize. Budget tiers use available catalogue medians and the table count.
- Added the approved pad cover, greeting and hints, Plan a round, combined menu filters, favourite steppers and feed navigation. The `dahi-batata-puri` key maps to catalogue ID `dahi-puri`.
- Node 22 lint, 454 tests (four new, zero failed or skipped) and both builds passed. An initial sandboxed run cancelled 18 tests. The complete rerun passed. Updated the registry snapshots and the existing heat test for SpiceLevel.
- [UI handoff](codex/UI-HANDOFF.md) covers the remaining design and test work. No styling, new motion, live previews or screenshots in this pass.

## 21 Dec 2026 · PR #23 · Polish + tests: elicitation + Menu home

- Visual and motion polish for ChoiceChips, PartySize, SpiceLevel, BudgetPicker and Menu home against the canvas and waiters-pad, styled through the handoff classNames and data-state values in `elicitation.css`. No logic, props, action ids or data flow changed for the polish. Keyframes: ms-pop, ms-draw, ms-rise, ms-fold, ps-hopA/B, ps-bumpA/B, ps-quipA/B, bp-dropA/B, bp-quipA/B, bp-steam, bp-shine, bp-star, sp-flicker, sp-sway, sp-rim, pad drift/flip/write in JS; all off under prefers-reduced-motion. Canvas sliders are segmented buttons/track and tier chips because the host issues buttons; PartySize big number is adults; ChoiceChips hints do not exist in host data.
- WaiterVoice leftovers: feed bottom padding equals the docked stack's live measured height plus 16px; the waiter line is host-written from everything the turn actually did (for example "I've looked for different starters for the two vegans and added the Paneer Tikka for the other two"), spliced over any model line. Two existing note-text assertions updated for the new line.
- Bug fix found by the new tests: typed "Plan a round" asked PartySize without plan set, so confirming opened no suggestions; the serve ask now sets it, like home_plan.
- Tests: 57 new (elicitation triggers/skips/confirms/Change/undo, budget tiers from catalogue medians, combined filters, favourite steppers, render states and action ids, waiter line, dock height). Lint, 512 tests (454 baseline, zero failed or skipped) and both default and V4 builds passed locally on Node 24.
- Live preview could not be verified from the sandbox: Vercel Deployment Protection returns an SSO redirect. The same acceptance script ran on the local V4 production build at 375 × 812 with scripted stage A replies through the real serve/dispatch/composer path: both acceptance turns, "we're six, something spicy under 300 each" (no DietMix, SpiceLevel only, then suggestions), "cheap snacks for the table" (PartySize, then BudgetPicker), and Menu home filter, favourite and Plan a round all passed; feed padding measured 207px against a 191px dock. Mic speech was not tested headless. Canvas-vs-build screenshots for every state are in [elicitation-polish](img/task-6/elicitation-polish).
- DietMix trigger narrowed at Harshal's direction: it opens only when a diet or allergy is mentioned, or the guest taps Plan a round (the tap now opens DietMix directly). Headcount-only, category-only and plural-spice turns no longer open it; "we're six, something spicy under 300 each" records party and budget, asks only SpiceLevel, and confirming shows cards within budget and level. A refinement for an existing diet audience does not reopen it, and zero-count editor rows are no longer written as audiences. Acceptance rerun locally: 18/18.
- Menu home pad ink now follows the real mic level: useRecorder measures RMS from its own stream through an analyser (the feed Pad.tsx used via subscribeLevel), MenuHome scales it as Pad.tsx did, and 0.6 remains only as the fallback when no level frame has arrived.
- Confirmed-state layout fix: the confirmed options box kept each component's editor grid (spice 4-column, party 7-column, budget 6-column), so as a nested grid in the summary row's auto column it claimed the width, squeezed the summary text into a narrow column and overlapped Change. Confirmed options now flex to just the Change button, the topic/summary column takes the full remaining width, and all four confirmed states render as the canvas compact row. Confirmed and acceptance screenshots regenerated; lint, 512 tests and both builds pass, acceptance rerun locally.

## 21 Dec 2026 · PR #24 · Layouts D1–D4 logic

- Added editable folded summaries, pinned history, tray states, modal menu and tray sheets, and interrupt/resume through the existing focus chip. [Layout handoff](codex/LAYOUT-HANDOFF.md) lists the visual work and remaining checks.
- Lint, all 515 tests (three new) and both builds passed after fixing a Menu home markup regression and preserving Next after Add. No live preview or screenshots this pass.

## 21 Dec 2026 · PR #25 · Polish + tests: layouts

- Visual and motion polish for layouts D1–D4 in `layouts.css`, styled through the LAYOUT-HANDOFF classNames and data-states; no logic, props or action ids changed. D1: pinned "Earlier in this order" bar outside the feed, green folded rows (#e3f1e6, tick, underlined Edit, 44px) with fold motion, editing card with 48px input. D2: docked tray rises in, expanded state softens its shadow. D3: native sheet dims via ::backdrop, panel slides up with the canvas drag handle and 24px top radius. D4: interrupted turn rises in, "Back to…" resume chip is dark with a saffron rim and return arrow. Keyframes ly-fold/ly-rise (from canvas d4-fold/d4-rise, toned for rows), ly-sheet-up, ly-dim, ly-resume-in; all off under prefers-reduced-motion. Exit motion on sheet dismissal is not matched: closed sheets unmount, so dismissal is instant.
- Tests: 11 new in `tests/layouts-polish.test.tsx` (CSS hooks, long folded history, tap-answer summaries, Edit cancel/unchanged/changed, pinned summary, dock height, sheet Tab wrapping, interrupt by explanation and by second task, resume after reload, declined/fulfilled offer no resume, Undo during interrupt). Lint, 526 tests (515 baseline) and both default and V4 builds passed locally.
- Local production run at 375 × 812 with scripted stage A through the real serve/dispatch/composer path: 18/18 checks passed — both acceptance turns, D1 walkthrough (diet mention, folded rows, starter cards, staged dish, dock), interrupt ("What is the pav bhaji?" while choosing vegan starters, Back chip, resume), tray sheet open and Escape close; feed padding 207px against a 191px dock. Live preview not verified from the sandbox (Vercel Deployment Protection). Canvas-vs-build screenshots per layout and D1 step are in [layouts-polish](img/task-6/layouts-polish); a short recording of interrupt/resume and the sheet was captured locally (binary, not committed).
- Review follow-up on #25 fixed a duplicate Menu home after hydration by giving the turn stack its own React key. A regression test covers the key collision. Lint, 527 tests, both builds and 39 local production checks at 375 × 812 passed, including the D1 walkthrough and both acceptance turns with scripted Stage A replies.

## 21 Dec 2026 · PR #26 · Layout and voice follow-up

- D4 shows the dish explanation or comparison before Back. Menu home collapses after the first request, the header restores it, mic bars move only while listening and Undo overlays the tray.
- Clear spoken turns act directly with the guest’s words above the waiter line. Voice review covers allergy or diet changes, five or more additions, unresolved dishes and the new Stage A unclear flag. Typed requests keep ordinary clarification questions.
- Lint, 531 tests, both builds and 56 local production checks at 375 × 812 passed, including D1 and both acceptance turns. The local model provider was disabled, so the checks used scripted Stage A replies and a simulated microphone.

## 21 Dec 2026 · PR #27 · Keep the conversation moving after a group headcount

- A new group size on its own opens “Who eats what?” under the waiter’s acknowledgement. Done opens ideas for each group. Skip opens table ideas without assuming a split. Undo removes the headcount and its prompt together. Corrections, open decisions and direct requests keep their existing flow.
- Lint, all 534 tests and both builds passed. All 60 local production checks at 375 × 812 passed with scripted Stage A and a simulated microphone, including both acceptance turns.
- On the Vercel preview at 375 × 812, typed “We are eight people.” with live Stage A. Tested Skip and a 5 veg / 3 non-veg split with No mushroom and Peanut followed by Done. Both showed three cards and let the guest add a dish with only one turn request.
