// One-off import: data/tablesay-menu.csv (the editable source of truth) -> typed TS modules.
// Run with `npm run menu:import`. Validates everything first and writes nothing if a check fails.
// No dependencies: a small RFC 4180 parser handles quoted commas, quotes and UTF-8.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(root, "data/tablesay-menu.csv");

export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", i = 0, quoted = false;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r, n) => {
    if (r.length !== head.length) throw new Error(`row ${n + 2}: ${r.length} fields, expected ${head.length}`);
    return Object.fromEntries(head.map((h, j) => [h, r[j]]));
  });
}

const ENUMS = {
  course: ["starter", "snack", "main", "bread", "side", "drink", "bar", "dessert"],
  veg: ["yes", "no", "unknown"],
  jain: ["yes", "no", "on_request", "unknown"],
  vegan: ["yes", "no", "on_request", "unknown"],
  spice: ["none", "mild", "medium", "hot", "n/a"],
  sharing_default: ["shared", "individual", "drinkers_only"],
  contains_alcohol: ["yes", "no"],
  available: ["yes", "no"],
  allergen_status: ["unverified", "verified"],
  photo_status: ["demo_reference", "missing", "approved"],
  macro_status: ["estimated", "verified"],
};
const MACROS = ["kcal", "protein_g", "carbs_g", "fat_g"];
const ALLERGENS = ["milk", "wheat", "soy", "egg", "tree_nut", "mustard", "sesame", "peanut", "fish", "crustacean", "barley", "gluten", "mollusc", "celery", "sulphite"];
const PHOTO_HOSTS = ["thumb.wikimedia.org", "upload.wikimedia.org"];
const list = (s) => (s ? s.split("|").map((x) => x.trim()).filter(Boolean) : []);
const intOrNull = (s) => (s === "" ? null : Number(s));

export function validate(rows) {
  const errors = [];
  const err = (r, m) => errors.push(`${r.id || "?"}: ${m}`);
  const ids = new Set();
  for (const r of rows) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id)) err(r, "id is not a slug");
    if (ids.has(r.id)) err(r, "duplicate id");
    ids.add(r.id);
    for (const [k, allowed] of Object.entries(ENUMS)) if (!allowed.includes(r[k])) err(r, `${k}="${r[k]}" not in ${allowed.join("/")}`);
    if (!/^[1-9]\d*$/.test(r.price_inr)) err(r, `price "${r.price_inr}" is not a positive whole number`);
    if (!r.name.trim() || !r.category.trim()) err(r, "missing name or category");
    if (r.pieces_per_order !== "" && !/^[1-9]\d*$/.test(r.pieces_per_order)) err(r, "pieces_per_order not a positive integer");
    for (const k of ["serves_min", "serves_max"]) if (!/^[1-9]\d*$/.test(r[k])) err(r, `${k} not a positive integer`);
    if (Number(r.serves_min) > Number(r.serves_max)) err(r, "serves_min > serves_max");
    // Contradictory diet flags.
    if (r.veg !== "yes" && ["yes", "on_request"].includes(r.jain)) err(r, "Jain but not veg");
    if (r.veg !== "yes" && ["yes", "on_request"].includes(r.vegan)) err(r, "vegan but not veg");
    if (r.jain === "on_request" && !r.jain_change.trim()) err(r, "jain on_request without jain_change");
    // Jain as served means no onion, garlic, roots, ginger, mushroom, egg, honey or leavening, unless the text says it's left out.
    if (r.jain === "yes") {
      const said = r.description.toLowerCase().replace(/\b(without|no|omit)\b[^.]*/g, "");
      const hit = said.match(/\b(onions?|garlic|potato(es)?|ginger|carrots?|beet(root)?|radish|mushrooms?|eggs?|honey|yeast|leavened)\b/);
      if (hit) err(r, `Jain but the description mentions ${hit[0]}`);
    }
    if (r.vegan === "on_request" && !r.vegan_change.trim()) err(r, "vegan on_request without vegan_change");
    if (r.jain !== "on_request" && r.jain_change.trim()) err(r, "jain_change on a row that isn't on_request");
    if (r.vegan === "yes" && list(r.allergen_hints).some((a) => a === "milk" || a === "egg")) err(r, "vegan yes but hints milk/egg");
    for (const a of list(r.allergen_hints)) if (!ALLERGENS.includes(a)) err(r, `unknown allergen "${a}"`);
    // Macros are per order as sold. Energy must agree with 4/4/9 kcal per gram of protein, carbs and fat;
    // drinks with alcohol carry extra energy (7 kcal per gram of alcohol), so they may only exceed it.
    if (MACROS.every((k) => /^\d+(\.\d)?$/.test(r[k]))) {
      const [kcal, p, c, f] = MACROS.map((k) => Number(r[k]));
      const fromMacros = 4 * p + 4 * c + 9 * f;
      if (r.contains_alcohol === "yes" ? kcal < fromMacros : Math.abs(kcal - fromMacros) > Math.max(15, 0.08 * kcal)) err(r, `kcal ${kcal} doesn't match protein, carbs and fat (${fromMacros})`);
    } else err(r, "kcal, protein_g, carbs_g and fat_g must all be non-negative numbers");
    if ((r.contains_alcohol === "yes") !== (r.sharing_default === "drinkers_only")) err(r, "alcohol and drinkers_only must go together");
    if (r.contains_alcohol === "yes" && r.course !== "bar") err(r, "alcohol outside the bar course");
    if (r.photo_url) {
      try {
        const u = new URL(r.photo_url);
        if (u.protocol !== "https:" || !PHOTO_HOSTS.includes(u.hostname) || !u.pathname.startsWith("/wikipedia/commons/")) err(r, "photo host or path not allowed");
      } catch { err(r, "photo_url not a URL"); }
      if (!r.photo_author || !r.photo_license || !r.photo_source_url) err(r, "photo without full credit");
    } else if (r.photo_status === "demo_reference") err(r, "demo_reference without photo_url");
  }
  for (const r of rows) for (const p of list(r.pairs_with_ids)) if (!ids.has(p)) err(r, `pairs_with unknown id "${p}"`);
  // A family links a regular dish and its separately listed Jain version. Each keeps its own id, price and stock.
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    if (!r.family_id) continue;
    if (!byId[r.family_id]) err(r, `family_id unknown id "${r.family_id}"`);
    else if (byId[r.family_id].family_id !== r.family_id) err(r, "family root must name itself as its family");
  }
  const families = {};
  for (const r of rows) if (r.family_id) (families[r.family_id] ??= []).push(r);
  for (const [f, members] of Object.entries(families)) if (members.filter((m) => m.jain === "yes" && m.id !== f).length > 1) err(byId[f], "more than one listed Jain version in a family");
  return errors;
}

function toDish(r) {
  return {
    id: r.id, name: r.name, category: r.category, course: r.course, role: r.role, price: Number(r.price_inr), desc: r.description,
    veg: r.veg, jain: r.jain, vegan: r.vegan, jainChange: r.jain_change || undefined, veganChange: r.vegan_change || undefined,
    spice: r.spice, cuisine: r.cuisine, ingredient: r.primary_ingredient, bone: r.bone_style || undefined,
    textures: list(r.flavour_texture), aliases: list(r.search_aliases), pairs: list(r.pairs_with_ids),
    portion: r.portion_label, pieces: intOrNull(r.pieces_per_order), servesMin: Number(r.serves_min), servesMax: Number(r.serves_max),
    sharing: r.sharing_default, alcohol: r.contains_alcohol === "yes", available: r.available === "yes",
    allergens: list(r.allergen_hints), hasPhoto: !!r.photo_url,
    macros: { kcal: Number(r.kcal), protein: Number(r.protein_g), carbs: Number(r.carbs_g), fat: Number(r.fat_g), status: r.macro_status },
    ...(r.family_id ? { familyId: r.family_id } : {}),
  };
}
const toPhoto = (r) => ({ url: r.photo_url, source: r.photo_source_url, title: r.photo_title, author: r.photo_author, license: r.photo_license, licenseUrl: r.photo_license_url });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = parseCsv(readFileSync(SRC, "utf8"));
  const errors = validate(rows);
  if (errors.length) {
    console.error(`Menu not imported, ${errors.length} problems:\n` + errors.join("\n"));
    process.exit(1);
  }
  const sections = [...new Set(rows.map((r) => r.category))];
  const head = "// Generated by scripts/import-menu.mjs from data/tablesay-menu.csv. Edit the CSV and re-run `npm run menu:import`.\n";
  const dishes = rows.map(toDish);
  const photos = Object.fromEntries(rows.filter((r) => r.photo_url).map((r) => [r.id, toPhoto(r)]));
  const out = {
    "src/data/menu.generated.ts": head + `import type { Dish } from "./types";\n\nexport const SECTIONS = ${JSON.stringify(sections)} as const;\n\nexport const MENU: Dish[] = [\n${dishes.map((d) => "  " + JSON.stringify(d)).join(",\n")},\n];\n`,
    "src/data/photos.generated.ts": head + `// Kept apart from the menu so credits stay out of the first load and out of every model prompt.\nimport type { PhotoRef } from "./types";\n\nexport const PHOTOS: Record<string, PhotoRef> = ${JSON.stringify(photos, null, 1)};\n`,
  };
  if (process.argv.includes("--check")) {
    // CI and lint: the CSV is valid and the generated files match it.
    const stale = Object.entries(out).filter(([f, text]) => readFileSync(join(root, f), "utf8") !== text).map(([f]) => f);
    if (stale.length) {
      console.error(`Out of date with data/tablesay-menu.csv: ${stale.join(", ")}. Run npm run menu:import.`);
      process.exit(1);
    }
    console.log(`Menu checks pass: ${rows.length} dishes in ${sections.length} sections, generated files match the CSV.`);
    process.exit(0);
  }
  for (const [f, text] of Object.entries(out)) writeFileSync(join(root, f), text);
  const c = (k, v) => rows.filter((r) => r[k] === v).length;
  console.log(`Imported ${rows.length} dishes in ${sections.length} sections: ${c("veg", "yes")} veg, ${c("veg", "no")} non-veg, ${c("veg", "unknown")} unknown; ${c("jain", "yes")} Jain, ${c("jain", "on_request")} Jain on request; ${Object.keys(photos).length} reference photos; macros for ${rows.length} (${c("macro_status", "estimated")} estimated).`);
}
