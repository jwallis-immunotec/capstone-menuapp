export type CookMethod =
  | "stovetop"
  | "oven"
  | "grill"
  | "slow_cooker"
  | "air_fryer"
  | "no_preference";

/** Pantry-first flow vs TheMealDB `search.php?s=` by recipe name. */
export type PlanMode = "pantry" | "by_name";

/** Messages for POST /api/meal/intake (Claude intake). */
export type IntakeChatMessage = { role: "user" | "assistant"; content: string };

export type MealPlanInput = {
  planMode: PlanMode;
  ingredients: string;
  /** Required when `planMode === "by_name"` (TheMealDB search). */
  mealNameQuery?: string;
  cuisine: string;
  cookMethod: CookMethod;
  timeMinutes: number;
  servings: number;
  dietaryNotes?: string;
};

export type NormalizedPantry = {
  items: string[];
  notes: string | null;
};

export type StyleProfile = {
  cuisineKey: string;
  cookMethod: CookMethod;
  timeMinutes: number;
  servings: number;
};

export type ExternalRecipe = {
  source: "themealdb" | "firecrawl";
  id: string;
  name: string;
  thumb: string | null;
  area: string | null;
  category: string | null;
  instructions: string | null;
  youtube: string | null;
  sourceUrl: string | null;
  ingredients: { ingredient: string; measure: string }[];
  /** From the source page when available (e.g. blog recipe card). */
  prepTime?: string | null;
  cookTime?: string | null;
  totalTime?: string | null;
  /** Yield as written, e.g. "4 servings" — used for display and scaling label. */
  recipeYield?: string | null;
};

export type DishSuggestion = {
  name: string;
  role: "entree" | "side";
  why: string;
  usesFromPantry: string[];
  mightNeed: string[];
  /** Populated when this dish comes from TheMealDB (or enriched with full detail). */
  recipe?: ExternalRecipe;
};

export type MealPlanResult = {
  summary: string;
  entree: DishSuggestion;
  sides: DishSuggestion[];
  shoppingGaps: string[];
  prepOrder: string[];
  agentNotes: {
    intake: string;
    searchByName: string;
    pantry: string;
    style: string;
    planner: string;
    themealdb: string;
  };
};
