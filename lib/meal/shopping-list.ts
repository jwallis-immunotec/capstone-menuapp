import type { DishSuggestion } from "./types";

/** Match `pantryAgent` splitting so client matches server behavior. */
export function pantryLinesFromUserText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [trimmed];
}

/** Same word-overlap idea as `pantryMatchesRecipeIngredient` in agents.ts */
export function ingredientLikelyInPantry(
  pantryLines: string[],
  ingredientName: string
): boolean {
  const ingWords = ingredientName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  if (ingWords.length === 0) return false;
  return pantryLines.some((line) => {
    const lineL = line.toLowerCase();
    return ingWords.some((w) => lineL.includes(w));
  });
}

export function normalizeIngredientKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export type ShoppingSubLine = {
  measure: string;
  ingredient: string;
  dishes: string[];
  inPantry: boolean;
};

export type ShoppingGroup = {
  key: string;
  /** Representative label (longest ingredient string in group). */
  label: string;
  lines: ShoppingSubLine[];
};

function formatLine(measure: string, ingredient: string): string {
  const { amount, item } = resolveRecipeAmountAndItem(measure, ingredient);
  return shoppingLineText(amount, item);
}

/** Plain-text line for copy, dedupe, and sorting. */
export function shoppingLineText(amount: string, item: string): string {
  const a = amount.trim();
  const i = item.trim();
  if (!i) return a;
  if (!a) return i;
  return `${a} ${i}`;
}

/**
 * TheMealDB / Firecrawl use separate measure + ingredient. When measure is empty,
 * amounts are often embedded at the start of `ingredient` ("2 cups flour", "1 15oz can …").
 */
export function resolveRecipeAmountAndItem(
  measure: string,
  ingredient: string
): { amount: string; item: string } {
  const m = measure.trim();
  const ing = ingredient.trim();
  if (!ing) return { amount: m, item: "" };
  if (m) return { amount: m, item: ing };

  const trailing = trySplitTrailingParenAmount(ing);
  if (trailing) return trailing;

  const leading = trySplitLeadingQuantity(ing);
  if (leading) return leading;

  const guess = inferApproxAmountFromDescription(ing);
  if (guess) return { amount: `~${guess}`, item: ing };

  return { amount: "", item: ing };
}

/**
 * Planner `recipeGaps` lines look like `ingredient (measure)` e.g. "Salt (1 tsp)".
 */
export function resolveGapLineAmountAndItem(text: string): {
  amount: string;
  item: string;
} {
  const raw = text.trim();
  if (!raw) return { amount: "", item: "" };

  const paren = trySplitTrailingParenAmount(raw);
  if (paren && paren.amount) return paren;

  const leading = trySplitLeadingQuantity(raw);
  if (leading) return leading;

  const guess = inferApproxAmountFromDescription(raw);
  if (guess) return { amount: `~${guess}`, item: raw };

  return { amount: "", item: raw };
}

const NON_SCALABLE_AMOUNT = /^(?:~|to taste|optional|as needed|a pinch)\b/i;

/** Vulgar fractions often pasted from recipe sites (e.g. "2 ½ lbs"). */
const UNICODE_VULGAR_FRAC: Record<string, number> = {
  "½": 0.5,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "¼": 0.25,
  "¾": 0.75,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};

function roundRecipeDisplay(n: number): string {
  if (!Number.isFinite(n)) return "";
  const r = Math.round(n * 1000) / 1000;
  if (Math.abs(r - Math.round(r)) < 1e-9) return String(Math.round(r));
  return String(Math.round(r * 100) / 100);
}

/**
 * Parses a leading number from yield text, e.g. "4 servings" → 4.
 */
export function parseYieldServingsFromText(
  yieldText: string | null | undefined
): number | null {
  if (!yieldText?.trim()) return null;
  const m = yieldText.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Best-effort scale of a recipe amount string for display (e.g. "2 cups" at 2× → "4 cups").
 */
export function scaleAmountString(amount: string, factor: number): string {
  if (factor === 1 || !amount.trim()) return amount;

  let a = amount.trim();
  let tilde = false;
  if (a.startsWith("~")) {
    tilde = true;
    a = a.slice(1).trim();
  }
  if (!a) return amount;
  if (NON_SCALABLE_AMOUNT.test(a)) return amount;

  const rangeRe =
    /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)(\s.*)?$/u;
  const rm = a.match(rangeRe);
  if (rm?.[1] && rm[2]) {
    const rest = rm[3] ?? "";
    const low = roundRecipeDisplay(Number(rm[1]) * factor);
    const high = roundRecipeDisplay(Number(rm[2]) * factor);
    const out = `${low}–${high}${rest}`;
    return tilde ? `~${out}` : out;
  }

  const mixed = a.match(/^(\d+)\s+(\d+)\/(\d+)(\s.*)?$/u);
  if (mixed?.[1] && mixed[2] && mixed[3]) {
    const v =
      Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    const rest = mixed[4] ?? "";
    const out = `${roundRecipeDisplay(v * factor)}${rest}`;
    return tilde ? `~${out}` : out;
  }

  const uMixed = a.match(
    /^(\d+)\s+([½⅓⅔¼¾⅛⅜⅝⅞])(\s.*)?$/u
  );
  if (uMixed?.[1] && uMixed[2]) {
    const fracVal = UNICODE_VULGAR_FRAC[uMixed[2]];
    if (fracVal != null) {
      const v = Number(uMixed[1]) + fracVal;
      const rest = uMixed[3] ?? "";
      const out = `${roundRecipeDisplay(v * factor)}${rest}`;
      return tilde ? `~${out}` : out;
    }
  }

  const uTight = a.match(
    /^(\d+)([½⅓⅔¼¾⅛⅜⅝⅞])(\s.*)?$/u
  );
  if (uTight?.[1] && uTight[2]) {
    const fracVal = UNICODE_VULGAR_FRAC[uTight[2]];
    if (fracVal != null) {
      const v = Number(uTight[1]) + fracVal;
      const rest = uTight[3] ?? "";
      const out = `${roundRecipeDisplay(v * factor)}${rest}`;
      return tilde ? `~${out}` : out;
    }
  }

  const uLead = a.match(/^([½⅓⅔¼¾⅛⅜⅝⅞])(\s.*)?$/u);
  if (uLead?.[1]) {
    const fracVal = UNICODE_VULGAR_FRAC[uLead[1]];
    if (fracVal != null) {
      const rest = uLead[2] ?? "";
      const out = `${roundRecipeDisplay(fracVal * factor)}${rest}`;
      return tilde ? `~${out}` : out;
    }
  }

  const frac = a.match(/^(\d+)\/(\d+)(\s.*)?$/u);
  if (frac?.[1] && frac[2]) {
    const v = Number(frac[1]) / Number(frac[2]);
    const rest = frac[3] ?? "";
    const out = `${roundRecipeDisplay(v * factor)}${rest}`;
    return tilde ? `~${out}` : out;
  }

  const dec = a.match(/^(\d+\.\d+|\d+)(\s.*)?$/u);
  if (dec?.[1]) {
    const v = Number(dec[1]);
    const rest = dec[2] ?? "";
    const out = `${roundRecipeDisplay(v * factor)}${rest}`;
    return tilde ? `~${out}` : out;
  }

  return amount;
}

/** Scale measure + ingredient for recipe card display (1× = as written). */
export function scaleIngredientRowForDisplay(
  measure: string,
  ingredient: string,
  factor: number
): { measure: string; ingredient: string } {
  if (factor === 1) return { measure, ingredient };
  const { amount, item } = resolveRecipeAmountAndItem(measure, ingredient);
  if (!amount.trim()) return { measure, ingredient };
  return { measure: scaleAmountString(amount, factor), ingredient: item };
}

/**
 * Many sources (TheMealDB rows, Firecrawl, etc.) put prose like "black beans, canned, drained"
 * in `ingredient` with an empty `measure`. Use common retail / recipe defaults so the list
 * is still shoppable; `~` marks these as estimates, not parsed from the recipe.
 */
const INFER_AMOUNT_RULES: { re: RegExp; amount: string }[] = [
  { re: /\b(brown|white)\s+rice,?\s*cooked\b/i, amount: "3 cups cooked" },
  { re: /\bquinoa,?\s*cooked\b|\bcooked\s+quinoa\b/i, amount: "2 cups cooked" },
  {
    re: /\bfire-?roasted\s+diced\s+tomatoes\b|\bdiced\s+tomatoes\b|\bcrushed\s+tomatoes\b|\btomato\s+sauce\b|\brotel\b/i,
    amount: "1 can (14–15 oz)",
  },
  {
    re: /\bblack beans\b|\bpinto beans\b|\b(kidney|navy)\s+beans\b/i,
    amount: "1 can (15 oz)",
  },
  { re: /\bcann?ed\s+beans\b/i, amount: "1 can (15 oz)" },
  { re: /\bfrozen corn\b|\bcorn kernels\b/i, amount: "1 cup" },
  {
    re: /\bjasmine\b.*\brice\b|\bbasmati\b.*\brice\b|\blong-?grain\b.*\brice\b|\b(brown|white)\s+rice\b/i,
    amount: "1 cup dry",
  },
  {
    re: /\bcheddar\b|\bmonterey\b|\bqueso\b|cheese,.*(grat|shred)/i,
    amount: "1 cup shredded",
  },
  { re: /\b(parmesan|feta|goat cheese)\b/i, amount: "1/2 cup" },
  {
    re: /\bcilantro\b|\bflat-?leaf parsley\b|\bbasil\b(?!\s+sauce)/i,
    amount: "1/2 cup chopped",
  },
  { re: /\bchicken\s+(broth|stock)\b|\bvegetable\s+broth\b/i, amount: "4 cups" },
  { re: /\bonion\b/i, amount: "1 medium" },
  {
    re: /\bbell\s+peppers?\b|\bjalape(ñ|n)os?\b/i,
    amount: "1–2 medium",
  },
  { re: /\bgarlic\b/i, amount: "3 cloves" },
  { re: /\blimes?\b/i, amount: "1" },
  { re: /\blemons?\b/i, amount: "1" },
  { re: /\btortillas?\b/i, amount: "8 small" },
  { re: /\bchicken\s+thighs?\b|\bchicken\s+breasts?\b/i, amount: "1–1.5 lb" },
  { re: /\bground\s+(beef|turkey|pork)\b/i, amount: "1 lb" },
  { re: /\b(honey|sugar|brown sugar)\b/i, amount: "2 tbsp" },
  { re: /\bolive oil\b|\bvegetable oil\b|\bneutral oil\b/i, amount: "3 tbsp" },
  { re: /\bavocados?\b/i, amount: "2" },
  { re: /\bsour cream\b/i, amount: "1/2 cup" },
  { re: /\bsalsa\b/i, amount: "1 cup" },
];

function inferApproxAmountFromDescription(description: string): string | null {
  const s = description.trim();
  if (!s) return null;
  for (const { re, amount } of INFER_AMOUNT_RULES) {
    if (re.test(s)) return amount;
  }
  return null;
}

/** "Name (amount)" — planner gaps use `ingredient (measure)` from recipeGaps. */
function trySplitTrailingParenAmount(s: string): { amount: string; item: string } | null {
  const m = s.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (!m) return null;
  const inner = m[2].trim();
  const outer = m[1].trim();
  if (!outer || !inner) return null;
  const looksLikeQty =
    /^\d/.test(inner) ||
    /^(a pinch|to taste|optional|as needed)\b/i.test(inner) ||
    /^(?:\d+\s*)?(?:oz\.?|ml|cups?|tbsp|tsp|lb|cans?|cloves?)\b/i.test(inner);
  if (!looksLikeQty) return null;
  return { amount: inner, item: outer };
}

const UNIT_WORD =
  "oz\\.?|cups?|cup|tablespoons?|tablespoon|teaspoons?|teaspoon|tbsp\\.?|tsp\\.?|lb\\.?|pounds?|ml|g|kg|l|cans?|cloves?|stalks?|slices?|large|medium|small|whole|pinch(?:es)?|dash(?:es)?";

/** e.g. "1 15oz can black beans", "1.5 can tomatoes" */
const LEADING_CAN = new RegExp(
  `^(\\d+(?:\\.\\d+)?(?:\\s+\\d+\\s*oz\\.?)?)\\s+(cans?)\\s+(.+)$`,
  "iu"
);

/**
 * Quantity before a unit: decimals (1.5), fractions (1/4, 1 3/4), ranges (1–2).
 */
const QTY_BEFORE_UNIT =
  "(?:\\d+\\/\\d+|\\d+\\s+\\d\\/\\d|\\d+(?:\\.\\d+)?)(?:\\s*[-–]\\s*\\d+(?:\\.\\d+)?)?";

/** e.g. "2 cups flour", "1.5 cup onion", "1/4 tsp salt" — unit word required. */
const LEADING_WITH_UNIT = new RegExp(
  `^(${QTY_BEFORE_UNIT})\\s+(${UNIT_WORD})(?:\\s+of)?\\s+(.+)$`,
  "iu"
);

const UNIT_AS_FIRST_WORD =
  /^(cups?|cup|tablespoons?|tablespoon|teaspoons?|teaspoon|tbsp\.?|tsp\.?|oz\.?|lb\.?|pounds?|ml|g|kg|l|cans?|cloves?|stalks?|slices?|large|medium|small|whole)\b/i;

/**
 * "2 Jalapeños", "3 garlic cloves" when there is no separate unit token
 * (handled after can / quantity+unit patterns).
 */
function trySplitLeadingCountOnly(s: string): { amount: string; item: string } | null {
  const m = s.match(/^(\d+(?:\.\d+)?)\s+(.+)$/u);
  if (!m?.[1] || !m[2]) return null;
  const rest = m[2].trim();
  if (rest.length < 2) return null;
  if (UNIT_AS_FIRST_WORD.test(rest)) return null;
  if (!/[A-Za-z\u00C0-\u024F]/.test(rest[0]) && rest[0] !== "(") return null;
  return { amount: m[1].trim(), item: rest };
}

function trySplitLeadingQuantity(s: string): { amount: string; item: string } | null {
  const can = s.match(LEADING_CAN);
  if (can?.[1] && can[2] && can[3]) {
    const item = can[3].trim();
    if (item.length < 2) return null;
    if (!/[A-Za-z]/.test(item[0]) && item[0] !== "(") return null;
    const amount = `${can[1]} ${can[2]}`.replace(/\s+/g, " ").trim();
    return { amount, item };
  }
  const u = s.match(LEADING_WITH_UNIT);
  if (u?.[1] && u[2] && u[3]) {
    const item = u[3].trim();
    if (item.length < 2) return null;
    if (!/[A-Za-z]/.test(item[0]) && item[0] !== "(") return null;
    const amount = `${u[1]} ${u[2]}`.replace(/\s+/g, " ").trim();
    return { amount, item };
  }
  return trySplitLeadingCountOnly(s);
}

/**
 * Split a single ingredient line into measure + ingredient (no "~" inference).
 * Used when Firecrawl/LLM leaves "1.5 cup Onion" in one string or for markdown bullets.
 */
export function parseRecipeIngredientRow(raw: string): {
  measure: string;
  ingredient: string;
} {
  const t = raw.trim();
  if (!t) return { measure: "", ingredient: "" };

  const trailing = trySplitTrailingParenAmount(t);
  if (trailing) {
    return { measure: trailing.amount, ingredient: trailing.item };
  }

  const leading = trySplitLeadingQuantity(t);
  if (leading) {
    return { measure: leading.amount, ingredient: leading.item };
  }

  return { measure: "", ingredient: t };
}

/** Collapse whitespace / case so equivalent lines merge (gaps vs recipe, API quirks). */
function normalizeLineTextForDedupe(display: string): string {
  return display
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Collect recipe ingredients from entree + sides, merge duplicates, flag pantry overlap.
 */
export function buildShoppingGroups(
  dishes: DishSuggestion[],
  pantryUserText: string
): ShoppingGroup[] {
  const pantryLines = pantryLinesFromUserText(pantryUserText);

  type AccLine = {
    measure: string;
    ingredient: string;
    dishes: string[];
    inPantry: boolean;
  };

  const byGroup = new Map<string, Map<string, AccLine>>();

  for (const dish of dishes) {
    const r = dish.recipe;
    if (!r?.ingredients?.length) continue;
    const dishName = dish.name.trim() || "Recipe";

    for (const row of r.ingredients) {
      const ingredient = row.ingredient.trim();
      if (!ingredient) continue;
      const measure = (row.measure ?? "").trim();
      const gKey = normalizeIngredientKey(ingredient);
      if (!gKey) continue;

      const inPantry = ingredientLikelyInPantry(pantryLines, ingredient);
      const lineKey = `${measure.toLowerCase()}\u0000${ingredient.toLowerCase()}`;

      let inner = byGroup.get(gKey);
      if (!inner) {
        inner = new Map();
        byGroup.set(gKey, inner);
      }

      const existing = inner.get(lineKey);
      if (existing) {
        existing.dishes = [...new Set([...existing.dishes, dishName])];
        existing.inPantry = existing.inPantry && inPantry;
      } else {
        inner.set(lineKey, {
          measure,
          ingredient,
          dishes: [dishName],
          inPantry,
        });
      }
    }
  }

  const groups: ShoppingGroup[] = [];

  for (const [gKey, inner] of byGroup) {
    const lines: ShoppingSubLine[] = [...inner.values()].map((l) => ({
      measure: l.measure,
      ingredient: l.ingredient,
      dishes: l.dishes,
      inPantry: l.inPantry,
    }));

    lines.sort((a, b) =>
      formatLine(a.measure, a.ingredient).localeCompare(
        formatLine(b.measure, b.ingredient)
      )
    );

    const label = lines.reduce((best, cur) =>
      cur.ingredient.length > best.length ? cur.ingredient : best,
      lines[0]?.ingredient ?? gKey
    );

    groups.push({ key: gKey, label, lines });
  }

  groups.sort((a, b) => a.label.localeCompare(b.label));

  return groups;
}

export function shoppingGroupsToPlainText(groups: ShoppingGroup[]): string {
  const lines: string[] = [];
  for (const g of groups) {
    for (const sl of g.lines) {
      const dishNote =
        sl.dishes.length > 0 ? ` — ${sl.dishes.join(", ")}` : "";
      lines.push(`${formatLine(sl.measure, sl.ingredient)}${dishNote}`);
    }
  }
  return lines.join("\n");
}

export type FlatShoppingItem = {
  id: string;
  /** Amount + item for dedupe, copy, sort. */
  text: string;
  amount: string;
  item: string;
};

export type ShoppingListSection = {
  id: string;
  title: string;
  items: FlatShoppingItem[];
};

/**
 * Shopping rows for a single dish: recipe ingredients in API order, or
 * `mightNeed` lines when there is no linked recipe yet.
 */
export function flatShoppingItemsForDish(
  dish: DishSuggestion,
  sectionId: string
): FlatShoppingItem[] {
  const rows: FlatShoppingItem[] = [];
  const r = dish.recipe;
  if (r?.ingredients?.length) {
    let i = 0;
    for (const row of r.ingredients) {
      const ingredient = row.ingredient.trim();
      if (!ingredient) continue;
      const measure = (row.measure ?? "").trim();
      const { amount, item } = resolveRecipeAmountAndItem(measure, ingredient);
      const text = shoppingLineText(amount, item);
      rows.push({
        id: `${sectionId}\u0000recipe\u0000${i++}`,
        text,
        amount,
        item,
      });
    }
  }
  if (rows.length === 0 && dish.mightNeed?.length) {
    dish.mightNeed.forEach((raw, i) => {
      const t = raw.trim();
      if (!t) return;
      const { amount, item } = resolveGapLineAmountAndItem(t);
      rows.push({
        id: `${sectionId}\u0000need\u0000${i}`,
        text: shoppingLineText(amount, item),
        amount,
        item,
      });
    });
  }
  return rows;
}

/**
 * One checklist section per recipe (entree, then each side), then plan-level extras.
 * Pass `sectionIds` (same length as `dishes`) when multiple independent lists need unique row ids (e.g. one list per recipe card).
 */
export function shoppingListSectionsByRecipe(
  dishes: DishSuggestion[],
  planExtras: string[],
  sectionIds?: string[]
): ShoppingListSection[] {
  const sections: ShoppingListSection[] = [];

  dishes.forEach((dish, index) => {
    const id =
      sectionIds?.[index] ?? `dish-${dish.role}-${index}`;
    const roleLabel = dish.role === "entree" ? "Entrée" : "Side";
    const dishName =
      dish.name.trim() || (dish.role === "entree" ? "Main" : "Side dish");
    const items = flatShoppingItemsForDish(dish, id);
    if (items.length > 0) {
      sections.push({ id, title: `${roleLabel}: ${dishName}`, items });
    }
  });

  // TODO: Revisit "Plan suggestions" UX and decide whether to re-enable this
  // as a standalone section or merge these rows into per-recipe sections.
  // const extraTrimmed = planExtras.map((s) => s.trim()).filter(Boolean);
  // if (extraTrimmed.length > 0) {
  //   const items: FlatShoppingItem[] = extraTrimmed.map((raw, i) => {
  //     const { amount, item } = resolveGapLineAmountAndItem(raw);
  //     return {
  //       id: `plan-extras\u0000${i}`,
  //       text: shoppingLineText(amount, item),
  //       amount,
  //       item,
  //     };
  //   });
  //   sections.push({
  //     id: "plan-extras",
  //     title: "Plan suggestions",
  //     items,
  //   });
  // }

  return sections;
}

/** One row per merged ingredient line, sorted A–Z for a simple checklist. */
export function flattenMergedShoppingItems(
  dishes: DishSuggestion[],
  pantryUserText: string,
  extraLines: string[]
): FlatShoppingItem[] {
  const groups = buildShoppingGroups(dishes, pantryUserText);
  const rows: FlatShoppingItem[] = [];
  for (const g of groups) {
    for (const sl of g.lines) {
      const id = `${g.key}\u0000${sl.measure}\u0000${sl.ingredient}`;
      const { amount, item } = resolveRecipeAmountAndItem(
        sl.measure,
        sl.ingredient
      );
      const text = shoppingLineText(amount, item);
      rows.push({ id, text, amount, item });
    }
  }
  for (let i = 0; i < extraLines.length; i++) {
    const raw = extraLines[i].trim();
    if (!raw) continue;
    const { amount, item } = resolveGapLineAmountAndItem(raw);
    const text = shoppingLineText(amount, item);
    rows.push({ id: `gap:${i}:${raw}`, text, amount, item });
  }

  const seen = new Set<string>();
  const deduped: FlatShoppingItem[] = [];
  for (const row of rows) {
    const key = normalizeLineTextForDedupe(row.text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  deduped.sort((a, b) => a.text.localeCompare(b.text));
  return deduped;
}
