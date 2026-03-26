import type {
  ExternalRecipe,
  MealPlanInput,
  MealPlanResult,
  NormalizedPantry,
  StyleProfile,
  DishSuggestion,
} from "./types";
import { normalizeCuisine, personalizeDishes, pickTemplate } from "./templates";
import {
  resolveRecipeViaFirecrawlBackup,
  resolveMealsByNameWithAgent,
  type ResolvedByName,
} from "./recipe-by-name-agent";
import {
  collectMealCandidates,
  extraCuisineRankTokens,
  lookupMealById,
  rankSummaries,
  type TheMealDbListItem,
} from "./themealdb";

export function intakeAgent(input: MealPlanInput): {
  ok: true;
  data: MealPlanInput;
  note: string;
} | { ok: false; error: string } {
  const planMode = input.planMode === "by_name" ? "by_name" : "pantry";
  const ingredients = input.ingredients?.trim() ?? "";
  const q = input.mealNameQuery?.trim() ?? "";

  if (input.servings < 1 || input.servings > 20) {
    return { ok: false, error: "Servings should be between 1 and 20." };
  }
  if (input.timeMinutes < 10 || input.timeMinutes > 240) {
    return { ok: false, error: "Time budget should be between 10 and 240 minutes." };
  }

  if (planMode === "by_name") {
    if (q.length < 2) {
      return {
        ok: false,
        error: "Enter a recipe name to search (at least 2 characters).",
      };
    }
    return {
      ok: true,
      data: {
        ...input,
        planMode,
        mealNameQuery: q,
        ingredients,
        cuisine: input.cuisine.trim() || "surprise me",
        dietaryNotes: input.dietaryNotes?.trim() || undefined,
      },
      note: `Intake: search-by-name mode; query “${q}” handed to the search-by-name agent.`,
    };
  }

  // If pantry list is missing but a recipe name exists, prefer name-search mode.
  if (ingredients.length < 2 && q.length >= 2) {
    return {
      ok: true,
      data: {
        ...input,
        planMode: "by_name",
        mealNameQuery: q,
        ingredients,
        cuisine: input.cuisine.trim() || "surprise me",
        dietaryNotes: input.dietaryNotes?.trim() || undefined,
      },
      note: `Intake: no pantry list detected; auto-switched to search-by-name for “${q}”.`,
    };
  }

  if (ingredients.length < 2) {
    return { ok: false, error: "Add at least a short list of what you have on hand." };
  }

  const cuisineRaw = input.cuisine.trim();
  const ingredientIntent = ingredients.toLowerCase();
  const hasStirFryIntent =
    /\bstir\s*[- ]?\s*fry\b|\bwok\b/.test(ingredientIntent) ||
    /\bstir\s*[- ]?\s*fry\b|\bwok\b/.test(cuisineRaw.toLowerCase());
  const normalizedCuisine =
    hasStirFryIntent && (!cuisineRaw || cuisineRaw.toLowerCase() === "surprise me")
      ? "asian stir-fry"
      : cuisineRaw || "surprise me";

  return {
    ok: true,
    data: {
      ...input,
      planMode,
      ingredients,
      cuisine: normalizedCuisine,
      dietaryNotes: input.dietaryNotes?.trim() || undefined,
    },
    note: hasStirFryIntent
      ? "Intake: pantry mode; detected stir-fry intent and mapped cuisine accordingly."
      : "Intake: pantry mode; collected preferences and validated basics.",
  };
}

export type SearchByNameContext = {
  cuisine?: string;
  dietaryNotes?: string;
  preferMultipleResults?: boolean;
  excludeRecipeNames?: string[];
};

/**
 * Intent agent for by-name queries: detect explicit requests for multiple
 * recipe options, so we avoid single-result flow.
 */
export function byNameMultiResultIntentAgent(query: string): {
  preferMultipleResults: boolean;
  note: string;
} {
  const q = query.trim();
  if (!q) {
    return {
      preferMultipleResults: false,
      note: "By-name intent agent: no query text; defaulted to single-recipe mode.",
    };
  }
  const qLower = q.toLowerCase();
  const hasCountCue = /\b(2|3|4|5|two|three|four|five)\b/.test(qLower);
  const hasMultiWord = /\b(multiple|several|many|few)\b/.test(qLower);
  const hasListCue = /\b(list|top|best|options|choices|variety)\b/.test(qLower);
  const hasPluralRecipes = /\brecipes\b/.test(qLower);
  const hasOrPattern = /\b.+\s+or\s+.+\b/.test(qLower);
  const hasSingleRecipeCue =
    /\b(recipe|copycat|version|style|make|cook)\b/.test(qLower) &&
    !hasPluralRecipes;

  const wantsMultiple =
    hasMultiWord ||
    ((hasCountCue || hasListCue || hasOrPattern) && hasPluralRecipes) ||
    (hasPluralRecipes && !hasSingleRecipeCue);
  return wantsMultiple
    ? {
        preferMultipleResults: true,
        note: "By-name intent agent: detected multi-recipe request.",
      }
    : {
        preferMultipleResults: false,
        note: "By-name intent agent: no multi-recipe cue; using single-recipe mode.",
      };
}

/**
 * Resolves a dish by name: Firecrawl web search + scrape first (needs
 * `FIRECRAWL_API_KEY`), then TheMealDB with optional AI query expansion.
 * Invoked after intake when `planMode === "by_name"`.
 */
export async function searchByNameAgent(
  query: string,
  context?: SearchByNameContext
): Promise<ResolvedByName> {
  return resolveMealsByNameWithAgent(query, {
    cuisine: context?.cuisine,
    dietaryNotes: context?.dietaryNotes,
    preferMultipleResults: context?.preferMultipleResults,
    excludeRecipeNames: context?.excludeRecipeNames,
  });
}

export type { ResolvedByName };

export function pantryAgent(ingredientsText: string): {
  pantry: NormalizedPantry;
  note: string;
} {
  const trimmed = ingredientsText.trim();
  if (!trimmed) {
    return {
      pantry: { items: [], notes: null },
      note: "No pantry list supplied; skipped normalization.",
    };
  }
  const parts = trimmed
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const items = parts.length ? parts : [trimmed];
  return {
    pantry: { items, notes: null },
    note: `Normalized ${items.length} pantry line(s) for matching.`,
  };
}

export function styleAgent(input: MealPlanInput): {
  profile: StyleProfile;
  note: string;
} {
  const cuisineKey = normalizeCuisine(input.cuisine);
  return {
    profile: {
      cuisineKey,
      cookMethod: input.cookMethod,
      timeMinutes: input.timeMinutes,
      servings: input.servings,
    },
    note: `Mapped style to cuisine “${cuisineKey}”, method ${input.cookMethod}, ~${input.timeMinutes} min.`,
  };
}

function pantryMatchesNeed(pantryLower: string[], need: string): string[] {
  const needWords = need
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  const hits: string[] = [];
  for (const line of pantryLower) {
    for (const w of needWords) {
      if (line.includes(w) || w.includes(line.slice(0, 5))) {
        hits.push(line);
        break;
      }
    }
  }
  return [...new Set(hits)];
}

function enrichWithPantry(
  entree: MealPlanResult["entree"],
  sides: MealPlanResult["sides"],
  pantryItems: string[]
): { entree: MealPlanResult["entree"]; sides: MealPlanResult["sides"] } {
  const pantryLower = pantryItems.map((p) => p.toLowerCase());

  const mapDish = (d: MealPlanResult["entree"]) => {
    const fromMightNeed = d.mightNeed.flatMap((n) => pantryMatchesNeed(pantryLower, n));
    const uses = [...new Set([...d.usesFromPantry, ...fromMightNeed])];
    const gaps = d.mightNeed.filter(
      (n) => pantryMatchesNeed(pantryLower, n).length === 0
    );
    return { ...d, usesFromPantry: uses, mightNeed: gaps };
  };

  return {
    entree: mapDish(entree),
    sides: sides.map(mapDish),
  };
}

export function plannerAgent(
  profile: StyleProfile,
  pantry: NormalizedPantry,
  dietaryNotes?: string
): { result: Omit<MealPlanResult, "agentNotes">; note: string } {
  const template = pickTemplate(
    profile.cuisineKey,
    profile.cookMethod,
    profile.timeMinutes
  );
  const { entree, sides } = personalizeDishes(template, pantry.items);
  const { entree: e2, sides: s2 } = enrichWithPantry(entree, sides, pantry.items);

  const shoppingGaps = [
    ...e2.mightNeed,
    ...s2.flatMap((x) => x.mightNeed),
  ];
  const uniqueGaps = [...new Set(shoppingGaps)];

  const prepOrder = [
    `Preheat or set up for ${profile.cookMethod === "no_preference" ? "your chosen method" : profile.cookMethod.replace("_", " ")}.`,
    "Start anything with long passive time (roasts, rice, beans) first.",
    "Cook the entrée; finish sides that are quick toward the end.",
    "Taste and adjust salt/acid before serving.",
  ];

  if (dietaryNotes) {
    prepOrder.push(`Double-check labels and substitutions for: ${dietaryNotes}`);
  }

  const summary = `For ~${profile.servings} serving(s) in about ${profile.timeMinutes} minutes — ${e2.name} with ${s2.map((x) => x.name).join(" and ")}.`;

  return {
    result: {
      summary,
      entree: e2,
      sides: s2,
      shoppingGaps: uniqueGaps,
      prepOrder,
    },
    note: "Selected a template, personalized with pantry overlap, and composed sides.",
  };
}

function pantryMatchesRecipeIngredient(
  pantryItems: string[],
  ingredientName: string
): boolean {
  const ingL = ingredientName.toLowerCase();
  const ingWords = ingL
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  return pantryItems.some((line) => {
    const lineL = line.toLowerCase();
    return ingWords.some((w) => lineL.includes(w));
  });
}

function pantryLinesUsedByRecipe(
  pantryItems: string[],
  recipe: ExternalRecipe
): string[] {
  const used: string[] = [];
  for (const line of pantryItems) {
    const hit = recipe.ingredients.some((row) =>
      pantryMatchesRecipeIngredient([line], row.ingredient)
    );
    if (hit) used.push(line);
  }
  return [...new Set(used)];
}

function recipeGaps(pantryItems: string[], recipe: ExternalRecipe): string[] {
  const gaps: string[] = [];
  for (const { ingredient, measure } of recipe.ingredients) {
    if (!pantryMatchesRecipeIngredient(pantryItems, ingredient)) {
      gaps.push(measure ? `${ingredient} (${measure})` : ingredient);
    }
  }
  return gaps;
}

function dishFromExternalRecipe(
  recipe: ExternalRecipe,
  role: "entree" | "side",
  via: string,
  pantryItems: string[]
): DishSuggestion {
  const meta = [recipe.area, recipe.category].filter(Boolean).join(" · ");
  const sourceLabel =
    recipe.source === "firecrawl"
      ? "the web (Firecrawl)"
      : "TheMealDB";
  return {
    name: recipe.name,
    role,
    why: `Live recipe from ${sourceLabel} (${via}).${meta ? ` ${meta}.` : ""} Open the card for ingredients and steps.`,
    usesFromPantry: pantryLinesUsedByRecipe(pantryItems, recipe),
    mightNeed: recipeGaps(pantryItems, recipe),
    recipe,
  };
}

function hasPreferredEntreeToken(name: string, tokens: string[]): boolean {
  const n = name.toLowerCase();
  return tokens.some((t) => {
    const tok = t.trim().toLowerCase();
    if (!tok) return false;
    return n.includes(tok);
  });
}

function entreeOnlyPlanFromRecipe(
  base: Omit<MealPlanResult, "agentNotes">,
  profile: StyleProfile,
  recipe: ExternalRecipe,
  via: string,
  pantryItems: string[]
): Omit<MealPlanResult, "agentNotes"> {
  const entree = dishFromExternalRecipe(recipe, "entree", via, pantryItems);
  const uniqueGaps = [...new Set(entree.mightNeed)];
  const prepLead =
    recipe.source === "firecrawl"
      ? "Ingredients and steps were extracted from the linked page — confirm amounts on the original site."
      : "Use TheMealDB recipe card below for full ingredient amounts, steps, and video links where available.";
  const prepOrder = [
    prepLead,
    ...base.prepOrder.filter((step) => !/finish sides/i.test(step)),
  ];
  const origin =
    recipe.source === "firecrawl"
      ? "Sourced from the web (Firecrawl; requested dish only; no suggested sides)."
      : "Live recipe from TheMealDB (requested dish only; no suggested sides).";
  const summary = `For ~${profile.servings} serving(s) in about ${profile.timeMinutes} minutes — ${entree.name}. ${origin}`;
  return {
    summary,
    entree,
    sides: [],
    shoppingGaps: uniqueGaps,
    prepOrder,
  };
}

async function mergeTheMealDbIntoPlan(
  base: Omit<MealPlanResult, "agentNotes">,
  pantry: NormalizedPantry,
  profile: StyleProfile,
  options?: {
    mealList?: { meals: TheMealDbListItem[]; via: string };
    rankBlob?: string;
    /** When true (specific recipe / search-by-name), only the top match is returned — no companion sides. */
    entreeOnlyNoSides?: boolean;
    /** If provided, keep base plan unless top TheMealDB entree name includes one of these tokens. */
    preferredEntreeTokens?: string[];
  }
): Promise<{ merged: Omit<MealPlanResult, "agentNotes">; note: string }> {
  const rankBlob =
    options?.rankBlob?.trim() ||
    [
      pantry.items.join(" "),
      profile.cuisineKey,
      extraCuisineRankTokens(profile.cuisineKey),
    ]
      .filter(Boolean)
      .join(" ");

  let collected: { meals: TheMealDbListItem[]; via: string } | null = null;

  if (options?.mealList?.meals.length) {
    collected = options.mealList;
  } else {
    try {
      collected = await collectMealCandidates(pantry.items, profile.cuisineKey);
    } catch {
      return {
        merged: base,
        note: "TheMealDB request failed; kept the template-based plan.",
      };
    }
  }

  if (!collected?.meals.length) {
    return {
      merged: base,
      note: "TheMealDB returned no meals for your filters; kept the template-based plan.",
    };
  }

  const rankedAll = rankSummaries(collected.meals, rankBlob);
  const ranked = options?.entreeOnlyNoSides
    ? rankedAll.slice(0, 1)
    : rankedAll.slice(0, 3);
  const lookups = await Promise.all(
    ranked.map((m) => lookupMealById(m.idMeal))
  );
  const recipes = lookups.filter((r): r is ExternalRecipe => r !== null);

  if (!recipes.length) {
    return {
      merged: base,
      note: "TheMealDB listed meals but detail lookup failed; kept the template-based plan.",
    };
  }

  const via = collected.via;
  const entree = dishFromExternalRecipe(recipes[0]!, "entree", via, pantry.items);
  const preferredTokens = options?.preferredEntreeTokens?.filter(Boolean) ?? [];
  if (
    preferredTokens.length > 0 &&
    !hasPreferredEntreeToken(entree.name, preferredTokens)
  ) {
    return {
      merged: base,
      note: `TheMealDB top hit (“${entree.name}”) did not match requested style (${preferredTokens.join(", ")}); kept template-based plan.`,
    };
  }

  let sides: DishSuggestion[];
  let summary: string;
  let prepOrder: string[];

  if (options?.entreeOnlyNoSides) {
    sides = [];
    const uniqueGaps = [...new Set(entree.mightNeed)];
    prepOrder = [
      "Use TheMealDB recipe card below for full ingredient amounts, steps, and video links where available.",
      ...base.prepOrder.filter((step) => !/finish sides/i.test(step)),
    ];
    summary = `For ~${profile.servings} serving(s) in about ${profile.timeMinutes} minutes — ${entree.name}. Live recipe from TheMealDB (requested dish only; no suggested sides).`;
    return {
      merged: {
        summary,
        entree,
        sides,
        shoppingGaps: uniqueGaps,
        prepOrder,
      },
      note: `TheMealDB: pulled recipe detail for “${entree.name}” via ${via} (entree only, no sides).`,
    };
  }

  if (recipes.length >= 3) {
    sides = [
      dishFromExternalRecipe(recipes[1]!, "side", via, pantry.items),
      dishFromExternalRecipe(recipes[2]!, "side", via, pantry.items),
    ];
  } else if (recipes.length === 2) {
    sides = [
      dishFromExternalRecipe(recipes[1]!, "side", via, pantry.items),
      base.sides[1] ?? base.sides[0]!,
    ];
  } else {
    sides = base.sides;
  }

  const shoppingGaps = [
    ...entree.mightNeed,
    ...sides.flatMap((s) => s.mightNeed),
  ];
  const uniqueGaps = [...new Set(shoppingGaps)];

  prepOrder = [
    "Use TheMealDB recipe cards below for full ingredient amounts, steps, and video links where available.",
    ...base.prepOrder,
  ];

  summary = `For ~${profile.servings} serving(s) in about ${profile.timeMinutes} minutes — ${entree.name} with ${sides.map((s) => s.name).join(" and ")}. Includes live recipes from TheMealDB.`;

  return {
    merged: {
      summary,
      entree,
      sides,
      shoppingGaps: uniqueGaps,
      prepOrder,
    },
    note: `TheMealDB: pulled ${recipes.length} recipe detail(s) via ${via}.`,
  };
}

export async function runMealPipeline(
  input: MealPlanInput,
  options?: { excludeRecipeNames?: string[] }
): Promise<{ ok: true; data: MealPlanResult } | { ok: false; error: string }> {
  const step1 = intakeAgent(input);
  if (!step1.ok) return step1;

  const data = step1.data;

  let searchByNameNote = "Search-by-name agent skipped (pantry mode).";
  let byNameIntentNote = "By-name intent agent skipped (pantry mode).";
  let nameSearchList: { meals: TheMealDbListItem[]; via: string } | undefined;
  let firecrawlRecipe: { recipe: ExternalRecipe; via: string } | undefined;
  let rankBlobExtra = "";
  let preferMultipleByNameResults = false;

  if (data.planMode === "by_name" && data.mealNameQuery) {
    const intent = byNameMultiResultIntentAgent(data.mealNameQuery);
    preferMultipleByNameResults = intent.preferMultipleResults;
    byNameIntentNote = intent.note;
    const sr = await searchByNameAgent(data.mealNameQuery, {
      cuisine: data.cuisine,
      dietaryNotes: data.dietaryNotes,
      preferMultipleResults: preferMultipleByNameResults,
      excludeRecipeNames: options?.excludeRecipeNames,
    });
    if (!sr.ok) {
      return {
        ok: false,
        error: preferMultipleByNameResults
          ? `${sr.note} Please broaden the dish name, remove a constraint, or ask for a wider cuisine style.`
          : `${sr.note} Try a different name or switch to “From what I have”.`,
      };
    }
    searchByNameNote = `${intent.note} ${sr.note}`;
    if (sr.channel === "firecrawl") {
      firecrawlRecipe = { recipe: sr.recipe, via: sr.via };
    } else {
      nameSearchList = { meals: sr.meals, via: sr.via };
    }
    rankBlobExtra = data.mealNameQuery;
  }

  const { pantry, note: pantryNote } = pantryAgent(data.ingredients);
  const { profile, note: styleNote } = styleAgent(data);
  const { result, note: plannerNote } = plannerAgent(
    profile,
    pantry,
    data.dietaryNotes
  );

  const rankBlob = [
    pantry.items.join(" "),
    profile.cuisineKey,
    extraCuisineRankTokens(profile.cuisineKey),
    rankBlobExtra,
  ]
    .filter(Boolean)
    .join(" ");
  const wantsStirFryStyle =
    data.planMode === "pantry" &&
    /\bstir\s*[- ]?\s*fry\b|\bwok\b/i.test(
      `${data.ingredients} ${data.cuisine} ${data.dietaryNotes ?? ""}`
    );

  let merged: Omit<MealPlanResult, "agentNotes">;
  let themealdbNote: string;

  if (firecrawlRecipe) {
    merged = entreeOnlyPlanFromRecipe(
      result,
      profile,
      firecrawlRecipe.recipe,
      firecrawlRecipe.via,
      pantry.items
    );
    themealdbNote = `Firecrawl: built plan from “${firecrawlRecipe.recipe.name}” (${firecrawlRecipe.via}).`;
  } else {
    const out = await mergeTheMealDbIntoPlan(
      result,
      pantry,
      profile,
      nameSearchList
        ? {
            mealList: nameSearchList,
            rankBlob,
            entreeOnlyNoSides: !preferMultipleByNameResults,
          }
        : wantsStirFryStyle
          ? { rankBlob, preferredEntreeTokens: ["stir-fry", "stir fry", "wok"] }
          : { rankBlob }
    );
    merged = out.merged;
    themealdbNote = out.note;

    // Pantry backup: if no external recipe made it into the plan, try Firecrawl.
    if (data.planMode === "pantry" && !merged.entree.recipe) {
      const pantryHint = pantry.items.slice(0, 4).join(", ");
      const backupQuery = [result.entree.name, pantryHint].filter(Boolean).join(" ");
      const fc = await resolveRecipeViaFirecrawlBackup(backupQuery, {
        cuisine: data.cuisine,
        dietaryNotes: data.dietaryNotes,
      });
      if (fc.ok) {
        merged = entreeOnlyPlanFromRecipe(
          result,
          profile,
          fc.recipe,
          fc.via,
          pantry.items
        );
        themealdbNote = `${themealdbNote} Firecrawl backup succeeded: ${fc.note}`;
      } else {
        themealdbNote = `${themealdbNote} ${fc.note}`;
      }
    }
  }

  return {
    ok: true,
    data: {
      ...merged,
      agentNotes: {
        intake: step1.note,
        searchByName:
          data.planMode === "by_name"
            ? searchByNameNote
            : `${byNameIntentNote} ${searchByNameNote}`,
        pantry: pantryNote,
        style: styleNote,
        planner: plannerNote,
        themealdb: themealdbNote,
      },
    },
  };
}
