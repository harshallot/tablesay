# Tablesay · a table menu that helps a group order

Just say it at the table. A phone menu for one table at a made-up Mumbai restaurant, in English. Scan the full menu straight away, or tell it "Six of us, two veg. Starters first." and get a shared round with the right number of plates, who each plate is for, and a per-person estimate. Not sure what you want? Swipe through a short deck in "Surprise me". Everything you add lands in one draft order that stays on the phone.

Built for the **Burn the Chat** buildathon (Application track) with [OpenUI](https://github.com/thesysdev/openui). The restaurant is made up, and this repo was first built as Kesar Lantern.

## What a guest can do

- **Scan the menu.** All 118 dishes in 21 sections, as text, with no photos loaded. Search covers dish names, their other common names and spellings. Filters for veg, Jain, vegan, not spicy and saved dishes. The plus adds a plate to the order, the heart saves an idea, and Undo takes either back.
- **"What is this?"** Tap a dish for what it is, how many it serves, the Jain or vegan change the kitchen can make, and a reference photo where one exists.
- **Help us order.** Type, tap or hold to talk. The planner asks the smallest useful question ("And the other four?"), then builds one round: starters only, or mains with breads ("How hungry are you?"). It can stay inside a budget for this round or the whole meal.
- **Surprise me.** A deck of up to six varied dishes. Right is "Sounds good" (saved, not ordered), left is "Not today". After two likes it offers to build a round from them, and "You choose" is always there.
- **Your order.** Rounds, extra plates, breads by name ("One garlic naan for Harshal, two butter roti for Rahul", then "one more naan"), a separate bar tally for the people drinking, a running estimate and an equal split. Save it as "our usual" for next time.

## Rules the code keeps, not the model

- **Counts and money are worked out on the phone.** Quantities, totals and the split come from the menu data, in whole paise. The model only picks dish ids from a short list the server has already filtered, and writes a few words.
- **Nothing unsafe or made up reaches the screen.** Unavailable dishes, alcohol and anything that clashes with a stated allergy are removed before the model sees the menu. An id that isn't on the list renders nothing.
- **Allergy notes only ever remove dishes.** Allergen data is unverified, every allergy note says the kitchen must confirm, and nothing is planned for a guest with an allergy.
- **Alcohol is drinkers only.** A plan, a swipe, "our usual" or a children's flow never adds a drink with alcohol. The bar tally is assigned by name and never split across the table.
- **Honest labels.** "Planned with AI" shows only when a model wrote the plan. If the model doesn't start in time or breaks off, the built-in planner takes over and the label says so.
- **Works with no key.** The built-in planner writes the same OpenUI Lang program from rules.

## How OpenUI is used

`src/lib/spec.ts` defines eight components as Zod schemas: `MealPlan`, `Course`, `DishPick`, `ShareMap`, `ShareRow`, `BillSplit`, `Note` and `Refine`. The same contracts feed:

- the **browser library** (`src/lib/library.tsx`), rendered with `<Renderer>` from `@openuidev/react-lang` as the program streams in, and
- the **system prompt** (`src/lib/prompt.ts`), made with `library.prompt()` for direct model calls or `generateSystemPrompt({ cloud: true })` for the OpenUI Gateway.

`Refine` chips use `useTriggerAction` to rebuild the round with the change.

## Speed

The first screen is the text menu with Starters open. The planner, Surprise me, the dish sheet and the order sheet load only when opened, and no dish photo is requested until a dish sheet is opened.

| Production build | First-load JS + CSS (gzip) |
| --- | --- |
| Kesar Lantern (before) | 307.3 KB |
| Tablesay (Preview 2) | 198.2 KB |

## Run it

```bash
npm install
cp .env.example .env.local   # optional
npm run dev
```

Open http://localhost:3000. Checks: `npm run typecheck`, `npm run lint` (types plus menu data checks), `npm test`, `npm run build`.

### Keys (all optional)

| Variable | What it does |
| --- | --- |
| `THESYS_API_KEY` | Uses the OpenUI Gateway. The default model, `google/gemini-3.6-flash-free`, is free. |
| `OPENUI_MODEL` | Any Gateway model id. |
| `GEMINI_API_KEY` | Calls Gemini through Google's OpenAI-compatible endpoint. |
| `GEMINI_MODEL` | Any Gemini model id (`gemini-3.5-flash-lite` by default). |
| `ANTHROPIC_API_KEY` | Calls Claude directly (`claude-haiku-5-5` by default). |
| `ANTHROPIC_MODEL` | Any Claude model id. |

The first key found is used, in that order. With none, the built-in planner is used.

### Voice notes (off by default)

| Variable | What it does |
| --- | --- |
| `TABLESAY_VOICE_ENABLED` | `1` turns voice notes on. Needs `GEMINI_API_KEY` too; without both, the mic button is hidden and uploads get 403. |
| `GEMINI_VOICE_MODEL` | Gemini model that reads the audio (`gemini-3.5-flash-lite` by default). |
| `GEMINI_VOICE_SCHEMA` | `off` asks for plain JSON instead of a JSON schema, if a model refuses the schema. |

The phone records after a tap (MediaRecorder), turns the clip into 16 kHz mono WAV with Web Audio, drops silence locally, and posts it to `/api/voice-intent`. The server sends it to Gemini with a fixed schema, checks the answer with zod, and returns preferences only: no prices, plates or orders. Audio and transcripts are never logged or saved; the retry clip lives in memory for two minutes at most. Limits: 30 seconds, 2 MB, one note at a time per phone, 6 a minute per phone, 30 a minute for the site.

## The menu

The catalogue lives in `data/tablesay-menu.csv`. After editing it, run `npm run menu:import`, which writes `src/data/menu.generated.ts` and `src/data/photos.generated.ts` and refuses rows with contradictory flags. Saved Kesar Lantern orders move to the same dish where one exists (`src/data/legacy.ts`); anything else is listed for the guest to pick again, never swapped silently.

## Files

```
data/tablesay-menu.csv         the catalogue: 118 dishes, 21 sections
scripts/import-menu.mjs     CSV to typed menu data, with checks (--check to verify only)
src/data/                   menu, photo data, theme, old-id mapping
src/lib/photo.ts            photoFor(dishId): the one place a dish photo comes from
src/lib/storageMigration.ts one-time copy of saved tables from the old storage prefix
src/lib/party.ts            who's eating, the note parser, bread asks
src/lib/candidates.ts       which dishes a round may use, and varied picks
src/lib/allocate.ts         plate counts, pieces, totals and the paise split
src/lib/localPlanner.ts     no-AI planner that writes OpenUI Lang
src/lib/table.ts            the draft order, shortlist, swipes, bar tally and our usual
src/lib/spec.ts, library.tsx, prompt.ts   OpenUI contracts, components and prompts
src/app/api/plan/route.ts   streams a round from the Gateway, Gemini or Claude, or the built-in planner
src/app/api/voice-intent/   a recorded voice note to checked preferences (Gemini audio)
src/lib/voiceIntent.ts, voiceGate.ts, wav.ts, useVoiceNote.ts   voice schema, limits, WAV encoder, recorder hook
src/components/             menu, help band, dish sheet, planner, Surprise me, order sheet
tests/                      data, planning, order, route, voice and Preview 2 regression tests
```

`preview/index.html` is the old static Kesar Lantern preview and is not part of the app.

## Not for real allergy decisions

Dish tags and allergen notes are a guide. Guests should always tell their server about allergies before ordering.

## Credits

- Capriola, © The Capriola Project Authors, SIL Open Font License 1.1 (`public/fonts/OFL.txt`).
- Reference photos come from Wikimedia Commons. Their authors and licenses are kept in `src/data/photos.generated.ts`; the app labels them "Reference photo" and shows no credit line. Generated images will replace them.

## License

MIT
