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
