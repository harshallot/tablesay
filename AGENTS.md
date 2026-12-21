# Tablesay: instructions for coding agents

Start with `docs/v4/codex/PLAN.md`. Do its tasks in order, one pull request per task, each into `v4`.

## Project

- Next.js 16.5, React 19.3, TypeScript, Zod 4, node:test via tsx, Node 22. Vercel deploys the `tablesay` project from `v4`. Use the public production domain linked in [README.md](README.md).
- V4 code lives in `src/lib/meal/` (the meal core, policy and dispatcher), `src/lib/meal/turn/` (stage A, stage B, serve), `src/lib/meal/openui/` (brief, composer, validator, component registry), `src/app/api/v4/turn/route.ts` (the turn route) and `src/app/v4/` (the page and shell).
- The catalogue lives in `data/menu.csv`. `npm run menu:import` regenerates `src/data/menu.generated.ts`. Don't edit the generated file by hand.
- Canvas designs to match are in `docs/v4/codex/canvas/`. Their index is `docs/v4/codex/canvas/README.md`.

## Commands

```
npm ci
npm run lint        # tsc --noEmit plus a catalogue check
npm test            # node --test over tests/*.test.ts(x)
npm run build
```

All three must pass before every PR.

## Rules that do not change

- **Product name:** Use Tablesay as the only product name in UI, copy, ids and file names. Keep legacy storage keys only for migration.
- **Language:** English only. Don't add Hinglish or Spanish.
- **The single writer:** every change to the meal goes through `dispatch.ts`, through ops reduced in `reduce.ts`. No component writes to the store directly.
- **OpenUI:** keep `$state`, `Query`, `Mutation` and builtins disabled. Never pass `toolProvider`. Every program must pass `validateProgram`.
- **Never invent facts:** no prices, dish ids, nutrition or allergy assurances from the model. Prices come only from the catalogue.
- **Jain:** offer only dishes with `jain = yes`. Never offer "on request" dishes as Jain.
- **Allergy holds** are released only from the server view.
- **Send** ends at "Confirmed by your server". No talk-back. One phone per table.
- **Secrets:** don't print, log or commit `GEMINI_API_KEY`. Don't change Netlify settings or the original Preview 2 Netlify project.
- Show protein to guests as "About N g protein". Macros are estimates.
- Add or update a test for every behaviour you change. Keep existing tests green unless the plan says to change one, and explain each change in the PR.
