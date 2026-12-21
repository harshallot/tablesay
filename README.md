# Tablesay

[Try Tablesay](https://tablesay.netlify.app/)

Tablesay is a restaurant ordering app for a group sharing one phone. Guests can browse the menu, type a request or speak to the waiter. Tablesay remembers who each dish is for, suggests options that fit the group’s preferences and keeps a running total. Guests can edit the round before sending it to their server for confirmation.

## How Tablesay uses OpenUI

Gemini interprets each request. Tablesay checks the dishes, prices and dietary rules against the catalogue, then gives OpenUI a list of eligible dishes and actions. The [component registry](src/lib/meal/openui/registry.tsx) renders the result as interactive cards, comparisons, questions and a shared tray.

Tablesay [validates each OpenUI program](src/lib/meal/openui/validate.ts) before rendering it. If the model times out or omits a required component, a [local composer](src/lib/meal/openui/compose.ts) builds the screen. A guest’s tap sends a host-issued action ID through the [dispatcher](src/lib/meal/dispatch.ts).

## Run locally

Use Node.js 22 and npm. From the repository root, run `npm ci`. Create `.env.local` with the settings you need.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_TABLESAY_V4` | Copy this flag from the production section of [netlify.toml](netlify.toml) to serve the current app at the root. |
| `GEMINI_API_KEY` | Enables language requests. Keep this key on the server. |
| `TABLESAY_VOICE_ENABLED` | Optionally enable microphone input. Voice also requires Gemini. |
| `TABLESAY_STAFF_PIN` | Optionally enable staff actions at `/server`. Keep the PIN on the server. |
| `GEMINI_MODEL`, `GEMINI_VOICE_MODEL` | Optionally override the models for screen composition and turn interpretation. |

Run `npm run dev` and open [localhost:3000](http://localhost:3000). Restart the dev server after changing local settings.

## Menu and checks

Edit [data/menu.csv](data/menu.csv), then run `npm run menu:import` to regenerate the catalogue and photo credits. Guests should always discuss allergies with their server.

Run `npm run lint`, `npm test` and `npm run build` to check the project.

## License

The code is available under the [MIT License](LICENSE). See the separate credits for [Wikimedia Commons photos](src/data/photos.generated.ts), [Capriola](public/fonts/OFL.txt) and [Lucide](LICENSE-lucide.txt).
