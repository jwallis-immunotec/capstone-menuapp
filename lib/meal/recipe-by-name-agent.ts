import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import {
  pickRecipeThumbFromWebItem,
  rankRecipeSearchResults,
  searchRecipeWebResults,
  type FirecrawlWebItem,
} from "./firecrawl-recipe";
import { parseRecipeIngredientRow } from "./shopping-list";
import { searchMealsByName, type TheMealDbListItem } from "./themealdb";
import type { ExternalRecipe } from "./types";

function normalizeEnvApiKey(raw: string | undefined): string | undefined {
  if (raw == null) return undefined;
  let k = raw.trim();
  while (k.endsWith(";")) {
    k = k.slice(0, -1).trim();
  }
  if (
    (k.startsWith('"') && k.endsWith('"')) ||
    (k.startsWith("'") && k.endsWith("'"))
  ) {
    k = k.slice(1, -1).trim();
  }
  return k || undefined;
}

function extractJsonObject(s: string): string {
  let t = s.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in model output.");
  }
  return t.slice(start, end + 1);
}

function hashUrl(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 20);
}

function optionalMetaString(
  o: Record<string, unknown>,
  key: string,
  maxLen: number
): string | null {
  const v = o[key];
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t.length) return null;
  return t.slice(0, maxLen);
}

/** Regex scan of recipe-page markdown for common time/yield lines. */
function extractRecipeMetadataFromMarkdown(markdown: string): Pick<
  ExternalRecipe,
  "prepTime" | "cookTime" | "totalTime" | "recipeYield"
> {
  const out: {
    prepTime: string | null;
    cookTime: string | null;
    totalTime: string | null;
    recipeYield: string | null;
  } = {
    prepTime: null,
    cookTime: null,
    totalTime: null,
    recipeYield: null,
  };

  const lines = markdown.split(/\r?\n/).slice(0, 100);
  for (const raw of lines) {
    const line = raw.replace(/\*\*/g, "").trim();
    if (!line) continue;

    if (!out.prepTime) {
      const m = line.match(
        /^(?:\*\s*)?(?:prep|preparation)\s*(?:time)?\s*[:\s.-]+\s*(.+)$/i
      );
      if (m?.[1] && !/ingredient/i.test(line)) {
        out.prepTime = m[1].trim().slice(0, 120);
      }
    }
    if (!out.cookTime) {
      const m = line.match(
        /^(?:\*\s*)?cook(?:ing)?\s*(?:time)?\s*[:\s.-]+\s*(.+)$/i
      );
      if (m?.[1] && !/ingredient/i.test(line)) {
        out.cookTime = m[1].trim().slice(0, 120);
      }
    }
    if (!out.totalTime) {
      const m = line.match(
        /^(?:\*\s*)?total\s*(?:time)?\s*[:\s.-]+\s*(.+)$/i
      );
      if (m?.[1]) {
        out.totalTime = m[1].trim().slice(0, 120);
      }
    }
    if (!out.recipeYield) {
      const m =
        line.match(
          /^(?:\*\s*)?(?:servings?|yield|makes)\s*[:\s.-]+\s*(.+)$/i
        ) ?? line.match(/^\s*(\d+)\s+servings?\b/i);
      if (m?.[1]) {
        out.recipeYield = m[1].trim().replace(/\s+$/u, "").slice(0, 120);
      }
    }
  }

  return {
    prepTime: out.prepTime,
    cookTime: out.cookTime,
    totalTime: out.totalTime,
    recipeYield: out.recipeYield,
  };
}

function mergeRecipeMeta(
  base: ExternalRecipe,
  meta: Pick<
    ExternalRecipe,
    "prepTime" | "cookTime" | "totalTime" | "recipeYield"
  >
): ExternalRecipe {
  return {
    ...base,
    prepTime: base.prepTime ?? meta.prepTime,
    cookTime: base.cookTime ?? meta.cookTime,
    totalTime: base.totalTime ?? meta.totalTime,
    recipeYield: base.recipeYield ?? meta.recipeYield,
  };
}

const EXTRACT_SYSTEM = `You convert recipe webpage markdown into structured data for a meal planning app.

Output a single JSON object only. No markdown fences, no commentary.

Shape:
{"name":"string","ingredients":[{"ingredient":"string","measure":"string"}],"instructions":"string","prepTime":"","cookTime":"","totalTime":"","recipeYield":""}

Rules:
- If the page is not a real food recipe (e.g. forum, shopping, unrelated article), return name "" and empty ingredients and instructions.
- name: the dish title only (short).
- ingredients: include EVERY line from the ingredients section. Never drop quantities.
- measure: the amount + unit exactly as shown (decimals like 1.5, fractions like 1/4 or 1 3/4, "1 can", "2 tbsp", counts like "2" for "2 jalapeños"). If the page shows a quantity before the food name, it belongs in measure — not in ingredient alone.
- ingredient: the food name plus short prep notes in parentheses or after a comma (e.g. "Red onion, chopped", "Black beans (drained)").
- Do not leave measure empty when the markdown line clearly shows a number or fraction before the ingredient name (including checkbox lists like "- [ ] 1.5 cup …").
- instructions: full cooking steps as plain text, preserve order; use newlines between steps if helpful.
- prepTime, cookTime, totalTime: human-readable times if clearly shown (e.g. "20 minutes", "1 hour"). Use "" if missing or unclear.
- recipeYield: servings or yield if shown (e.g. "4 servings", "Makes 12 cookies"). Use "" if missing.

Example: {"measure":"1.5 cup","ingredient":"red onion, chopped"}
Example: {"measure":"2","ingredient":"jalapeños (adjust to taste)"}`;

function isValidExtractedRecipe(
  name: string,
  ingredients: { ingredient: string; measure: string }[],
  instructions: string
): boolean {
  if (name.trim().length < 2) return false;
  const substantialIng = ingredients.filter(
    (r) => r.ingredient.trim().length > 1
  );
  return (
    substantialIng.length >= 2 ||
    (substantialIng.length >= 1 && instructions.trim().length >= 120)
  );
}

async function extractRecipeWithAnthropic(
  markdown: string,
  pageTitle: string,
  sourceUrl: string,
  userQuery: string
): Promise<ExternalRecipe | null> {
  const key = normalizeEnvApiKey(process.env.ANTHROPIC_API_KEY);
  if (!key) return null;

  const model =
    normalizeEnvApiKey(process.env.ANTHROPIC_MODEL) ?? "claude-haiku-4-5";

  const md = markdown.trim().slice(0, 14_000);
  const client = new Anthropic({ apiKey: key });
  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model,
      max_tokens: 4096,
      system: EXTRACT_SYSTEM,
      messages: [
        {
          role: "user",
          content: `Page title: ${pageTitle}\nURL: ${sourceUrl}\nUser search: ${userQuery}\n\n--- PAGE MARKDOWN ---\n${md}`,
        },
      ],
    });
  } catch {
    return null;
  }

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  const instructions =
    typeof o.instructions === "string" ? o.instructions.trim() : "";
  const rawIng = o.ingredients;
  const ingredients: { ingredient: string; measure: string }[] = [];
  if (Array.isArray(rawIng)) {
    for (const row of rawIng) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const ingredient =
        typeof r.ingredient === "string" ? r.ingredient.trim() : "";
      const measure = typeof r.measure === "string" ? r.measure.trim() : "";
      if (ingredient.length) ingredients.push({ ingredient, measure });
    }
  }

  const repaired = ingredients.map((row) => {
    const ms = row.measure.trim();
    const ing = row.ingredient.trim();
    if (ms || !ing) return { measure: ms, ingredient: ing };
    const split = parseRecipeIngredientRow(ing);
    if (split.measure)
      return { measure: split.measure, ingredient: split.ingredient };
    return row;
  });

  if (!isValidExtractedRecipe(name, repaired, instructions)) return null;

  return {
    source: "firecrawl",
    id: hashUrl(sourceUrl),
    name: name.slice(0, 200),
    thumb: null,
    area: null,
    category: null,
    instructions: instructions || null,
    youtube: null,
    sourceUrl,
    ingredients: repaired,
    prepTime: optionalMetaString(o, "prepTime", 120),
    cookTime: optionalMetaString(o, "cookTime", 120),
    totalTime: optionalMetaString(o, "totalTime", 120),
    recipeYield: optionalMetaString(o, "recipeYield", 120),
  };
}

function heuristicRecipeFromMarkdown(
  markdown: string,
  pageTitle: string,
  sourceUrl: string,
  userQuery: string
): ExternalRecipe | null {
  const lines = markdown.split(/\r?\n/);
  let name =
    pageTitle.replace(/\s*[-|•]\s*.*$/, "").trim() || userQuery;
  const h1 = markdown.match(/^#\s+(.+)$/m);
  if (h1?.[1]) name = h1[1].trim();

  const ingredients: { ingredient: string; measure: string }[] = [];
  let inIngredients = false;

  for (const line of lines) {
    if (/^#{1,3}\s*(ingredients|what you need|you will need)/i.test(line)) {
      inIngredients = true;
      continue;
    }
    if (
      inIngredients &&
      /^#{1,3}\s+/i.test(line) &&
      !/ingredient/i.test(line)
    ) {
      break;
    }
    if (inIngredients) {
      const m = line.match(/^\s*[-*•]\s*(?:\[[ xX]\]\s*)?(.+)$/);
      if (m?.[1]) {
        const raw = m[1].trim();
        const tabular = raw.split(/\s{2,}|\t+/);
        if (tabular.length >= 2) {
          ingredients.push({
            measure: tabular[0]!.trim(),
            ingredient: tabular.slice(1).join(" ").trim(),
          });
        } else {
          const split = parseRecipeIngredientRow(raw);
          ingredients.push({
            measure: split.measure,
            ingredient: split.ingredient,
          });
        }
      }
    }
  }

  let instructions: string | null = null;
  const lowerMd = markdown.toLowerCase();
  const idx = lowerMd.search(
    /#{1,3}\s*(instructions|method|directions|steps|preparation)/
  );
  if (idx !== -1) {
    const slice = markdown.slice(idx);
    const afterHeading = slice.replace(
      /^#{1,3}\s*(instructions|method|directions|steps|preparation)[^\n]*/i,
      ""
    );
    instructions = afterHeading.trim().slice(0, 12_000) || null;
  }

  if (!isValidExtractedRecipe(name, ingredients, instructions ?? "")) {
    return null;
  }

  return {
    source: "firecrawl",
    id: hashUrl(sourceUrl),
    name: name.slice(0, 200),
    thumb: null,
    area: null,
    category: null,
    instructions,
    youtube: null,
    sourceUrl,
    ingredients,
  };
}

function withThumb(recipe: ExternalRecipe, thumb: string | null): ExternalRecipe {
  return thumb ? { ...recipe, thumb } : recipe;
}

async function recipeFromFirecrawlResult(
  item: FirecrawlWebItem,
  userQuery: string
): Promise<ExternalRecipe | null> {
  const md = item.markdown?.trim() ?? "";
  if (md.length < 180) return null;

  const title = item.title?.trim() || userQuery;
  const url = item.url;
  const thumb = pickRecipeThumbFromWebItem(item);

  const meta = extractRecipeMetadataFromMarkdown(md);
  const fromAi = await extractRecipeWithAnthropic(md, title, url, userQuery);
  if (fromAi) {
    return withThumb(mergeRecipeMeta(fromAi, meta), thumb);
  }

  const heur = heuristicRecipeFromMarkdown(md, title, url, userQuery);
  return heur ? withThumb(mergeRecipeMeta(heur, meta), thumb) : null;
}

async function tryResolveViaFirecrawl(
  mealNameQuery: string,
  ctx: ByNameSearchContext
): Promise<
  | { ok: true; recipe: ExternalRecipe; note: string; via: string }
  | { ok: false }
> {
  const excludedNames = buildExcludedRecipeNameSet(ctx.excludeRecipeNames);
  const rows = await searchRecipeWebResults(mealNameQuery, {
    cuisine: ctx.cuisine,
  });
  if (!rows.length) return { ok: false };

  const ranked = rankRecipeSearchResults(rows);
  for (const item of ranked) {
    const recipe = await recipeFromFirecrawlResult(item, mealNameQuery.trim());
    if (recipe && !isExcludedRecipeName(recipe.name, excludedNames)) {
      return {
        ok: true,
        recipe,
        note: `Search-by-name agent (Firecrawl): extracted “${recipe.name}” from the web.`,
        via: item.url,
      };
    }
  }
  return { ok: false };
}

export async function resolveRecipeViaFirecrawlBackup(
  mealNameQuery: string,
  ctx: ByNameSearchContext = {}
): Promise<
  | { ok: true; recipe: ExternalRecipe; note: string; via: string }
  | { ok: false; note: string }
> {
  const q = mealNameQuery.trim();
  if (q.length < 2) {
    return { ok: false, note: "Firecrawl backup skipped: query too short." };
  }
  const firecrawlKey = normalizeEnvApiKey(process.env.FIRECRAWL_API_KEY);
  if (!firecrawlKey) {
    return {
      ok: false,
      note: "Firecrawl backup skipped (FIRECRAWL_API_KEY is not set).",
    };
  }
  const out = await tryResolveViaFirecrawl(q, ctx);
  if (!out.ok) {
    return {
      ok: false,
      note: `Firecrawl backup found no usable recipe for “${q}”.`,
    };
  }
  return out;
}

const ALT_QUERY_SYSTEM = `You are a recipe search assistant for TheMealDB (English dish titles only). The user's phrase often fails an exact API search. Propose short search strings that might match real entries: canonical English names, key ingredients, regional dish names, or simpler keywords (e.g. "pad thai" → "thai", "chicken curry").

Rules:
- Output a single JSON object only. No markdown fences, no extra text.
- Shape: {"queries":["..."]} with 3 to 6 distinct strings.
- Each query: 2–50 characters, plain text, no explanations.
- Do not duplicate the exact same string as the user's original query (they already tried it).
- If cuisine or dietary hints are given, bias queries toward them when plausible.

Example: user "something like mom's beef stew" → {"queries":["beef stew","irish stew","beef dumpling","meat stew","slow cooked beef"]}`;

export type ByNameSearchContext = {
  cuisine?: string;
  dietaryNotes?: string;
  /** When true, skip single-page Firecrawl extraction and return list-style results. */
  preferMultipleResults?: boolean;
  /** Recipe names that should be excluded for follow-up "another recipe" requests. */
  excludeRecipeNames?: string[];
};

function normalizeRecipeNameForMatch(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function buildExcludedRecipeNameSet(names: string[] | undefined): Set<string> {
  if (!names?.length) return new Set<string>();
  const out = new Set<string>();
  for (const n of names) {
    const k = normalizeRecipeNameForMatch(n);
    if (k) out.add(k);
  }
  return out;
}

function isExcludedRecipeName(name: string, excluded: Set<string>): boolean {
  if (excluded.size === 0) return false;
  return excluded.has(normalizeRecipeNameForMatch(name));
}

export type ResolvedByName =
  | {
      ok: true;
      channel: "firecrawl";
      recipe: ExternalRecipe;
      note: string;
      via: string;
    }
  | {
      ok: true;
      channel: "themealdb";
      meals: TheMealDbListItem[];
      note: string;
      via: string;
    }
  | { ok: false; note: string };

async function anthropicSearchQueries(
  mealNameQuery: string,
  ctx: ByNameSearchContext
): Promise<string[]> {
  const key = normalizeEnvApiKey(process.env.ANTHROPIC_API_KEY);
  if (!key) return [];

  const model =
    normalizeEnvApiKey(process.env.ANTHROPIC_MODEL) ?? "claude-haiku-4-5";

  const userParts = [
    `Original search (already tried, no results): "${mealNameQuery.trim()}"`,
  ];
  if (ctx.cuisine?.trim()) {
    userParts.push(`Cuisine hint: ${ctx.cuisine.trim()}`);
  }
  if (ctx.dietaryNotes?.trim()) {
    userParts.push(`Dietary: ${ctx.dietaryNotes.trim()}`);
  }

  const client = new Anthropic({ apiKey: key });
  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model,
      max_tokens: 400,
      system: ALT_QUERY_SYSTEM,
      messages: [{ role: "user", content: userParts.join("\n") }],
    });
  } catch {
    return [];
  }

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!text) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== "object") return [];
  const q = (parsed as Record<string, unknown>).queries;
  if (!Array.isArray(q)) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const originalLower = mealNameQuery.trim().toLowerCase();
  for (const item of q) {
    if (typeof item !== "string") continue;
    const s = item.trim().slice(0, 80);
    if (s.length < 2) continue;
    if (s.toLowerCase() === originalLower) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

/**
 * Resolves a dish by name: tries Firecrawl (web search + scrape + extract) first,
 * then TheMealDB with optional AI query expansion.
 */
export async function resolveMealsByNameWithAgent(
  mealNameQuery: string,
  ctx: ByNameSearchContext = {}
): Promise<ResolvedByName> {
  const q = mealNameQuery.trim();
  const excludedNames = buildExcludedRecipeNameSet(ctx.excludeRecipeNames);
  if (q.length < 2) {
    return {
      ok: false,
      note: "Enter a recipe name to search (at least 2 characters).",
    };
  }

  const firecrawlKey = normalizeEnvApiKey(process.env.FIRECRAWL_API_KEY);
  const firecrawlPrefix = firecrawlKey
    ? "Firecrawl tried first but did not yield a usable recipe page."
    : "Firecrawl skipped (FIRECRAWL_API_KEY is not set).";

  if (!ctx.preferMultipleResults) {
    const firecrawl = await tryResolveViaFirecrawl(q, ctx);
    if (firecrawl.ok) {
      return {
        ok: true,
        channel: "firecrawl",
        recipe: firecrawl.recipe,
        note: firecrawl.note,
        via: firecrawl.via,
      };
    }
  }

  if (ctx.preferMultipleResults) {
    const byId = new Map<string, TheMealDbListItem>();
    const addMeals = (rows: TheMealDbListItem[] | null | undefined) => {
      if (!rows?.length) return;
      for (const m of rows) {
        if (!m?.idMeal) continue;
        if (isExcludedRecipeName(m.strMeal, excludedNames)) continue;
        if (!byId.has(m.idMeal)) byId.set(m.idMeal, m);
      }
    };

    const direct = await searchMealsByName(q);
    addMeals(direct);

    if (byId.size < 2) {
      const altQueries = await anthropicSearchQueries(q, ctx);
      for (const alt of altQueries) {
        const list = await searchMealsByName(alt);
        addMeals(list);
        if (byId.size >= 6) break;
      }
    }

    const meals = [...byId.values()];
    if (meals.length >= 2) {
      return {
        ok: true,
        channel: "themealdb",
        meals,
        note: `Multi-recipe request: skipped Firecrawl single-page extraction. Search-by-name agent: collected ${meals.length} unique meal(s) across direct and expanded TheMealDB searches for “${q}”.`,
        via: `multi-search by name “${q}”`,
      };
    }

    return {
      ok: false,
      note: `Multi-recipe request found only ${meals.length} TheMealDB match(es) for “${q}”. Try a broader query or fewer constraints.`,
    };
  }

  const direct = await searchMealsByName(q);
  const directFiltered = (direct ?? []).filter(
    (m) => !isExcludedRecipeName(m.strMeal, excludedNames)
  );
  if (directFiltered.length) {
    const sourcePrefix = ctx.preferMultipleResults
      ? "Multi-recipe request: skipped Firecrawl single-page extraction."
      : firecrawlPrefix;
    return {
      ok: true,
      channel: "themealdb",
      meals: directFiltered,
      note: `${sourcePrefix} Search-by-name agent: ${directFiltered.length} meal(s) for “${q}” (TheMealDB).`,
      via: `search by name “${q}”`,
    };
  }

  const altQueries = await anthropicSearchQueries(q, ctx);
  for (const alt of altQueries) {
    const list = await searchMealsByName(alt);
    const filtered = (list ?? []).filter(
      (m) => !isExcludedRecipeName(m.strMeal, excludedNames)
    );
    if (filtered.length) {
      const sourcePrefix = ctx.preferMultipleResults
        ? "Multi-recipe request: skipped Firecrawl single-page extraction."
        : firecrawlPrefix;
      return {
        ok: true,
        channel: "themealdb",
        meals: filtered,
        note: `${sourcePrefix} Search-by-name agent (AI-expanded): ${filtered.length} meal(s) for “${alt}” (from query “${q}”, TheMealDB).`,
        via: `AI-expanded search “${alt}” (wanted “${q}”)`,
      };
    }
  }

  const aiHint =
    altQueries.length > 0
      ? " The AI could not find a matching TheMealDB title either."
      : normalizeEnvApiKey(process.env.ANTHROPIC_API_KEY)
        ? ""
        : " Enable ANTHROPIC_API_KEY for AI-assisted TheMealDB search.";

  const fcHint = firecrawlKey
    ? " Firecrawl did not yield a usable recipe page."
    : " Set FIRECRAWL_API_KEY to search the web first.";

  return {
    ok: false,
    note: `No recipe found for “${q}”.${fcHint}${aiHint} TheMealDB also had no matches.`,
  };
}
