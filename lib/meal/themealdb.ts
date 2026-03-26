import type { ExternalRecipe } from "./types";

const DEFAULT_KEY = "1";
const REQUEST_MS = 12_000;

export type TheMealDbListItem = {
  idMeal: string;
  strMeal: string;
  strMealThumb: string;
};

type RawMealListItem = TheMealDbListItem;

type RawMealListResponse = { meals: RawMealListItem[] | null };
type RawLookupResponse = { meals: Record<string, string | null>[] | null };

export function getTheMealDbBaseUrl(): string {
  const key = process.env.MEALDB_API_KEY?.trim() || DEFAULT_KEY;
  return `https://www.themealdb.com/api/json/v1/${key}`;
}

function timeoutSignal(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

async function fetchMealDbJson<T>(path: string): Promise<T | null> {
  const url = `${getTheMealDbBaseUrl()}/${path}`;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: timeoutSignal(REQUEST_MS),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function normalizeIngredientFilter(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

function ingredientCandidatesFromPantry(items: string[]): string[] {
  const out: string[] = [];
  const skip = new Set(["some", "any", "fresh", "dried", "canned", "frozen"]);

  for (const line of items) {
    const lower = line.toLowerCase().trim();
    if (lower.length < 2) continue;

    const full = normalizeIngredientFilter(line);
    if (full.length >= 3) out.push(full);

    const words = lower.split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !skip.has(w));
    if (words.length >= 2) {
      out.push(`${words[words.length - 2]}_${words[words.length - 1]}`);
    }
    if (words.length >= 1) {
      const last = words[words.length - 1];
      if (last && last.length >= 3) out.push(last);
    }
  }

  return [...new Set(out)].slice(0, 8);
}

const CUISINE_HINTS: { match: RegExp; area: string }[] = [
  { match: /ital/i, area: "Italian" },
  { match: /mex|tex|latin/i, area: "Mexican" },
  { match: /chinese|szechuan|sichuan/i, area: "Chinese" },
  { match: /japan|sushi|ramen/i, area: "Japanese" },
  { match: /thai/i, area: "Thai" },
  { match: /indian|curry|masala/i, area: "Indian" },
  { match: /american|bbq|comfort/i, area: "American" },
  { match: /british|english|uk/i, area: "British" },
  { match: /french/i, area: "French" },
  { match: /greek/i, area: "Greek" },
  { match: /spanish|tapas/i, area: "Spanish" },
  { match: /moroccan/i, area: "Moroccan" },
  { match: /turkish/i, area: "Turkish" },
  { match: /viet/i, area: "Vietnamese" },
  { match: /korean/i, area: "Korean" },
  { match: /jamaican|caribbean/i, area: "Jamaican" },
  { match: /malaysian/i, area: "Malaysian" },
  { match: /tunisian/i, area: "Tunisian" },
  { match: /polish/i, area: "Polish" },
  { match: /portuguese/i, area: "Portuguese" },
  { match: /russian/i, area: "Russian" },
  { match: /irish/i, area: "Irish" },
  { match: /canadian/i, area: "Canadian" },
  { match: /croatian/i, area: "Croatian" },
  { match: /dutch/i, area: "Dutch" },
  { match: /egyptian/i, area: "Egyptian" },
  { match: /kenyan/i, area: "Kenyan" },
  { match: /asian|stir.fry|wok/i, area: "Chinese" },
];

export function areaFromCuisine(cuisineKey: string): string | null {
  for (const { match, area } of CUISINE_HINTS) {
    if (match.test(cuisineKey)) return area;
  }
  return null;
}

/**
 * Extra tokens for ranking meal *names* when the user named a cuisine. TheMealDB
 * list items do not include area, so this nudges picks toward the right style.
 */
export function extraCuisineRankTokens(cuisineKey: string): string {
  const key = cuisineKey.trim().toLowerCase();
  if (!key || /^surprise(\s+me)?$/i.test(key.trim())) return "";

  if (/mex|tex|latin/i.test(key)) {
    return "taco burrito enchilada fajita quesadilla carnitas tamale pozole salsa mole tostada chimichanga chipotle mexican";
  }
  if (/ital/i.test(key)) {
    return "pasta risotto polenta parmigiana carbonara bolognese margherita gnocchi lasagna";
  }
  if (/chinese|szechuan|sichuan/i.test(key) || (/asian/i.test(key) && /stir|wok/i.test(key))) {
    return "stir fry fried rice noodle dumpling wonton kung pao mapo sichuan";
  }
  if (/japan|sushi|ramen/i.test(key)) {
    return "teriyaki ramen sushi miso tempura udon yakitori";
  }
  if (/thai/i.test(key)) {
    return "pad thai curry tom yum basil satay";
  }
  if (/indian|curry|masala/i.test(key)) {
    return "curry masala tikka biryani dal naan korma vindaloo";
  }
  if (/jamaican|caribbean/i.test(key)) {
    return "jerk curry ackee rice peas plantain";
  }
  if (/american|bbq|comfort/i.test(key)) {
    return "bbq smoked burger mac cheese casserole pot roast";
  }
  return "";
}

export async function filterByIngredient(
  ingredient: string
): Promise<RawMealListItem[] | null> {
  const i = encodeURIComponent(ingredient);
  const data = await fetchMealDbJson<RawMealListResponse>(`filter.php?i=${i}`);
  if (!data?.meals?.length) return null;
  return data.meals;
}

export async function filterByArea(area: string): Promise<RawMealListItem[] | null> {
  const a = encodeURIComponent(area);
  const data = await fetchMealDbJson<RawMealListResponse>(`filter.php?a=${a}`);
  if (!data?.meals?.length) return null;
  return data.meals;
}

export async function searchMealsByName(
  query: string
): Promise<RawMealListItem[] | null> {
  const q = query.trim().slice(0, 80);
  if (q.length < 2) return null;
  const s = encodeURIComponent(q);
  const data = await fetchMealDbJson<RawMealListResponse>(`search.php?s=${s}`);
  if (!data?.meals?.length) return null;
  return data.meals;
}

export async function randomMeal(): Promise<RawMealListItem | null> {
  const data = await fetchMealDbJson<RawLookupResponse>("random.php");
  const m = data?.meals?.[0];
  if (!m?.idMeal || !m.strMeal) return null;
  return {
    idMeal: m.idMeal,
    strMeal: m.strMeal,
    strMealThumb: m.strMealThumb ?? "",
  };
}

function parseMealDetail(raw: Record<string, string | null>): ExternalRecipe | null {
  const id = raw.idMeal?.trim();
  const name = raw.strMeal?.trim();
  if (!id || !name) return null;

  const ingredients: { ingredient: string; measure: string }[] = [];
  for (let n = 1; n <= 20; n++) {
    const ing = raw[`strIngredient${n}`]?.trim();
    if (ing) {
      ingredients.push({
        ingredient: ing,
        measure: (raw[`strMeasure${n}`] ?? "").trim(),
      });
    }
  }

  return {
    source: "themealdb",
    id,
    name,
    thumb: raw.strMealThumb?.trim() || null,
    area: raw.strArea?.trim() || null,
    category: raw.strCategory?.trim() || null,
    instructions: raw.strInstructions?.trim() || null,
    youtube: raw.strYoutube?.trim() || null,
    sourceUrl: raw.strSource?.trim() || null,
    ingredients,
  };
}

export async function lookupMealById(id: string): Promise<ExternalRecipe | null> {
  const data = await fetchMealDbJson<RawLookupResponse>(
    `lookup.php?i=${encodeURIComponent(id)}`
  );
  const raw = data?.meals?.[0];
  if (!raw) return null;
  return parseMealDetail(raw);
}

export function scoreMealSummary(m: RawMealListItem, pantryBlob: string): number {
  let score = 0;
  const name = m.strMeal.toLowerCase();
  const tokens = pantryBlob
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  for (const t of tokens) {
    if (name.includes(t)) score += 2;
  }
  return score;
}

export async function collectMealCandidates(
  pantryItems: string[],
  cuisineKey: string
): Promise<{ meals: RawMealListItem[]; via: string } | null> {
  const area = areaFromCuisine(cuisineKey);

  // When the user chose a recognizable cuisine, prefer that region first.
  // Otherwise the first pantry ingredient (often "chicken") returns a global
  // list and ranking drifts to unrelated regions (e.g. Chinese / Jamaican).
  if (area) {
    const byArea = await filterByArea(area);
    if (byArea?.length) {
      return {
        meals: byArea,
        via: `filter by area “${area}” (matches cuisine preference)`,
      };
    }
  }

  for (const ing of ingredientCandidatesFromPantry(pantryItems)) {
    const list = await filterByIngredient(ing);
    if (list?.length) {
      return { meals: list, via: `filter by ingredient “${ing.replace(/_/g, " ")}”` };
    }
  }

  const searchQuery = cuisineKey.replace(/surprise.*|healthy.*|grain.*bowl/i, "").trim();
  if (searchQuery.length >= 2) {
    const list = await searchMealsByName(searchQuery);
    if (list?.length) {
      return { meals: list, via: `search by name “${searchQuery}”` };
    }
  }

  const fallback = await searchMealsByName("chicken");
  if (fallback?.length) {
    return { meals: fallback, via: 'search fallback “chicken”' };
  }

  const one = await randomMeal();
  if (one) {
    return { meals: [one], via: "random meal" };
  }

  return null;
}

export function rankSummaries(meals: RawMealListItem[], pantryBlob: string): RawMealListItem[] {
  const seen = new Set<string>();
  const unique = meals.filter((m) => {
    if (seen.has(m.idMeal)) return false;
    seen.add(m.idMeal);
    return true;
  });

  return [...unique].sort(
    (a, b) => scoreMealSummary(b, pantryBlob) - scoreMealSummary(a, pantryBlob)
  );
}
