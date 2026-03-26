import { NextResponse } from "next/server";
import { runMealPipeline } from "@/lib/meal/agents";
import type { CookMethod, MealPlanInput, PlanMode } from "@/lib/meal/types";

const COOK_METHODS: CookMethod[] = [
  "stovetop",
  "oven",
  "grill",
  "slow_cooker",
  "air_fryer",
  "no_preference",
];

function isCookMethod(x: unknown): x is CookMethod {
  return typeof x === "string" && COOK_METHODS.includes(x as CookMethod);
}

function isPlanMode(x: unknown): x is PlanMode {
  return x === "pantry" || x === "by_name";
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  const planMode: PlanMode = isPlanMode(b.planMode) ? b.planMode : "pantry";
  const mealNameQuery =
    typeof b.mealNameQuery === "string" ? b.mealNameQuery : undefined;
  const ingredients = typeof b.ingredients === "string" ? b.ingredients : "";
  const cuisine = typeof b.cuisine === "string" ? b.cuisine : "";
  const cookMethod = isCookMethod(b.cookMethod) ? b.cookMethod : "no_preference";
  const timeMinutes =
    typeof b.timeMinutes === "number" && Number.isFinite(b.timeMinutes)
      ? Math.round(b.timeMinutes)
      : 45;
  const servings =
    typeof b.servings === "number" && Number.isFinite(b.servings)
      ? Math.round(b.servings)
      : 2;
  const dietaryNotes =
    typeof b.dietaryNotes === "string" ? b.dietaryNotes : undefined;
  const excludeRecipeNames = Array.isArray(b.excludeRecipeNames)
    ? b.excludeRecipeNames
        .filter((x): x is string => typeof x === "string")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const input: MealPlanInput = {
    planMode,
    mealNameQuery,
    ingredients,
    cuisine,
    cookMethod,
    timeMinutes,
    servings,
    dietaryNotes,
  };

  const out = await runMealPipeline(input, {
    excludeRecipeNames,
  });
  if (!out.ok) {
    return NextResponse.json({ error: out.error }, { status: 400 });
  }

  return NextResponse.json(out.data);
}
