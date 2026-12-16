# Kesar Lantern · a table menu that plans the meal

A QR-code table menu for groups. Tap who's at the table (or just type "6 of us, ₹3,000, two Jain, one kid"), and the screen builds a shared meal plan: courses, plates to share, who can eat what, and a live per-person split. Add the plan to your order in one tap, tweak it with follow-ups like "Less spicy", or save it as "our usual" for next time.

Built for the **Burn the Chat** buildathon (Application track) with [OpenUI](https://github.com/thesysdev/openui). Kesar Lantern is a made-up restaurant.

## Why it's built this way

- **Taps first, typing optional, voice only while you hold the button.** Nobody has to talk to their phone at dinner. Regulars can skip planning and reorder "our usual".
- **The model never does maths.** Allergen filtering, diet checks, prices, totals and the split all run in the browser from the menu data. The model only picks dish ids from a short, pre-filtered list and writes a few words, so a plan is about 2,500 tokens in and 500 out.
- **The model can't put an unsafe or made-up dish on screen.** Dishes with an allergen the table avoids are removed before the model sees the menu. An unknown dish id renders nothing. "Who eats what" is re-checked against the menu data, and every allergy note ends with "please confirm with your server".
- **Works with no key at all.** A built-in planner writes the same OpenUI Lang program from rules, so the demo never stalls.

## How OpenUI is used

`src/lib/spec.ts` defines eight components as Zod schemas: `MealPlan`, `Course`, `DishPick`, `ShareMap`, `ShareRow`, `BillSplit`, `Note` and `Refine`. The same contracts feed:

- the **browser library** (`src/lib/library.tsx`), rendered with `<Renderer>` from `@openuidev/react-lang` as the program streams in, and
- the **system prompt** (`src/lib/prompt.ts`), made with `library.prompt()` for direct model calls or `generateSystemPrompt({ cloud: true })` for the OpenUI Gateway, which checks and corrects the program while it streams.

`Refine` chips use `useTriggerAction`, which comes back through `onAction` as `continue_conversation` and rebuilds the plan with the change.

## Run it

```bash
npm install
cp .env.example .env.local   # optional
npm run dev
```

Open http://localhost:3000.

### Keys (all optional)

| Variable | What it does |
| --- | --- |
| `THESYS_API_KEY` | Uses the OpenUI Gateway. The default model, `google/gemini-3.6-flash-free`, is free. |
| `OPENUI_MODEL` | Any Gateway model id. |
| `GEMINI_API_KEY` | Calls Gemini through Google's OpenAI-compatible endpoint. A free Google AI Studio key works. |
| `GEMINI_MODEL` | Any Gemini model id (`gemini-3.5-flash-lite` by default). |
| `ANTHROPIC_API_KEY` | Calls Claude directly instead (`claude-haiku-5-5` by default). |
| `ANTHROPIC_MODEL` | Any Claude model id. |

With no key, the built-in planner is used and the screen says "Planned on this device, no AI used".

## Files

```
src/data/menu.ts          46 dishes with diet, Jain, vegan, spice, allergens, serves, kid-friendly
src/lib/party.ts          table needs, typed-sentence parser, shortlist sent to the model
src/lib/spec.ts           component contracts and prompt rules (shared)
src/lib/library.tsx       the components guests see
src/lib/prompt.ts         system prompts (server only)
src/lib/localPlanner.ts   no-AI planner that writes OpenUI Lang
src/app/api/plan/route.ts streams a plan from the Gateway, Claude, or the built-in planner
src/app/page.tsx          table screen: taps, plan, menu, our usual, order tray
```

## Not for real allergy decisions

Dish tags are a guide. Guests should always tell their server about allergies before ordering.

## License

MIT
