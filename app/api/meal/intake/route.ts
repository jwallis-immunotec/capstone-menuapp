import { NextResponse } from "next/server";
import { runAnthropicIntakeTurn } from "@/lib/meal/intake-anthropic";
import type {
  CookMethod,
  IntakeChatMessage,
  MealPlanInput,
  PlanMode,
} from "@/lib/meal/types";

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

function parseMealPlanContext(b: Record<string, unknown>): MealPlanInput {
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

  return {
    planMode,
    mealNameQuery,
    ingredients,
    cuisine,
    cookMethod,
    timeMinutes,
    servings,
    dietaryNotes,
  };
}

function parseMessages(raw: unknown): IntakeChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const out: IntakeChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const m = item as Record<string, unknown>;
    if (m.role !== "user" && m.role !== "assistant") return null;
    if (typeof m.content !== "string") return null;
    out.push({ role: m.role, content: m.content });
  }
  if (out.length === 0 || out[0].role !== "user") return null;
  return out;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const b = body as Record<string, unknown>;
  const messages = parseMessages(b.messages);
  if (!messages) {
    return NextResponse.json(
      {
        error:
          "Expected messages: non-empty array starting with { role: \"user\", content: string }.",
      },
      { status: 400 }
    );
  }

  const ctxRaw = b.context;
  if (!ctxRaw || typeof ctxRaw !== "object") {
    return NextResponse.json(
      { error: "Expected context: meal plan field object." },
      { status: 400 }
    );
  }

  const context = parseMealPlanContext(ctxRaw as Record<string, unknown>);
  const out = await runAnthropicIntakeTurn(messages, context);

  if (!out.ok) {
    const status =
      out.error.includes("not configured") || out.error.includes("ANTHROPIC")
        ? 503
        : 400;
    return NextResponse.json({ error: out.error }, { status });
  }

  if (out.phase === "clarify") {
    return NextResponse.json({
      phase: "clarify",
      questions: out.questions,
      assistantText: out.assistantText,
      assistantRaw: out.assistantRaw,
    });
  }

  if (out.phase === "off_topic") {
    return NextResponse.json({
      phase: "off_topic",
      assistantText: out.assistantText,
      assistantRaw: out.assistantRaw,
    });
  }

  return NextResponse.json({
    phase: "ready",
    mealPlanInput: out.mealPlanInput,
    intakeNote: out.intakeNote,
    assistantText: out.assistantText,
    assistantRaw: out.assistantRaw,
  });
}
