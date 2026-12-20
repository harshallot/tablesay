// One-off catalogue job. Run with node --import tsx scripts/taste-profiles.ts
// in the Tablesay environment. Never called by a build or by a guest turn.
import OpenAI from "openai";
import { writeFile } from "node:fs/promises";
import { z } from "zod/v4";
import { MENU } from "../src/data/menu.generated";
import { TasteEstimate, TasteFile } from "../src/data/taste-schema";

const batchSize = 10;
const response = z.strictObject({ profiles: z.array(TasteEstimate) });
async function generate() {
  const client = new OpenAI({
    apiKey: process.env.GEMINI_API_KEY,
    baseURL: process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai/",
    timeout: 60_000, maxRetries: 2,
  });
  const model = process.env.GEMINI_MODEL || process.env.GEMINI_VOICE_MODEL || "gemini-3.5-flash-lite";
  const results = new Map<string, z.infer<typeof TasteEstimate>>();
  for (let start = 0; start < MENU.length; start += batchSize) {
    const dishes = MENU.slice(start, start + batchSize).map(({ name, desc, textures }) => ({ name, desc, textures }));
    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = await client.chat.completions.create({
        model, temperature: 0.1, max_tokens: 3000,
        response_format: { type: "json_schema", json_schema: {
          name: "tastes", strict: true, schema: z.toJSONSchema(response, { target: "draft-7" }),
        } },
        messages: [
          { role: "system", content: "Estimate the sensory profile of each dish in input order. Return exactly one profile per dish. For tangy, sweet, smoky, rich and fresh use integers 0 absent, 1 subtle, 2 noticeable, 3 pronounced. Use at most three distinct English taste words that best describe the dish from the allowed list. No spice levels, allergens, ingredients, nutrition, health claims or safety advice. No other fields." },
          { role: "user", content: JSON.stringify(dishes) },
        ],
      });
      const parsed = response.safeParse(JSON.parse(result.choices[0]?.message.content || "{}"));
      if (parsed.success && parsed.data.profiles.length === dishes.length) {
        parsed.data.profiles.forEach((profile, i) => results.set(MENU[start + i].id, profile));
        break;
      }
      if (attempt === 3) throw new Error("Invalid Gemini batch");
    }
    console.log("Estimated", results.size, "of", MENU.length);
  }
  const file = TasteFile.parse(Object.fromEntries(Array.from(results, ([id, profile]) => [id, { status: "estimated", ...profile }])));
  await writeFile("data/taste-profiles.json", JSON.stringify(file, null, 2) + "\n");
}
generate().catch((error) => {
  console.error("Taste generation failed", error instanceof OpenAI.APIError ? error.status : error.constructor.name);
  process.exitCode = 1;
});
