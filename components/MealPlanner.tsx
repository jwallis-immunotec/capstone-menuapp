"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ShoppingList } from "@/components/ShoppingList";
import { mealPlanResultToConversation } from "@/lib/meal/plan-to-conversation";
import { parseYieldServingsFromText } from "@/lib/meal/shopping-list";
import type {
  ExternalRecipe,
  IntakeChatMessage,
  MealPlanInput,
  PlanMode,
} from "@/lib/meal/types";

type DishSuggestion = {
  name: string;
  role: "entree" | "side";
  why: string;
  usesFromPantry: string[];
  mightNeed: string[];
  recipe?: ExternalRecipe;
};

type MealPlanResponse = {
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

const DEFAULT_INTAKE_CONTEXT: MealPlanInput = {
  planMode: "pantry",
  ingredients: "",
  cuisine: "surprise me",
  cookMethod: "no_preference",
  timeMinutes: 45,
  servings: 2,
  dietaryNotes: undefined,
  mealNameQuery: undefined,
};

function themealdbMealUrl(id: string) {
  return `https://www.themealdb.com/meal.php?i=${encodeURIComponent(id)}`;
}

const RECIPE_SCALE_STEPS = [0.5, 1, 2, 3] as const;

function formatScaledYieldLabel(
  recipeYield: string | null | undefined,
  factor: number
): string | null {
  if (!recipeYield?.trim()) return null;
  const raw = recipeYield.trim();
  if (factor === 1) return raw;
  const n = parseYieldServingsFromText(raw);
  if (n == null) return `${raw} · amounts ×${factor}`;
  const scaled = Math.round(n * factor * 100) / 100;
  const m = raw.match(/\b(servings?|cookies?|muffins?|pieces?|bars?)\b/i);
  if (m?.[1]) return `${scaled} ${m[1]}`;
  return `${scaled} servings`;
}

/** Highlight temperatures, times, and common units inside instruction text. */
function highlightCookingAmounts(text: string): ReactNode[] {
  const pattern =
    /\d+(?:\/\d+)?(?:-\d+(?:\/\d+)?)?\s*(?:°\s*[FC]|°[FC]|degrees?\s*(?:F|C)?|minutes?|mins?\.?|hours?|hrs?\.?|Tablespoons?|tablespoons?|teaspoons?|teaspoon|Tbsp\.?|tsp\.?|cups?|ounces?|oz\.?|pounds?|lbs?\.?|grams?|kg\.?|ml\.?|liters?|inches?|inch\b|cm\.?)/gi;
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(pattern.source, pattern.flags);
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <span
        key={`${m.index}-${out.length}`}
        className="whitespace-nowrap rounded-md bg-amber-100/95 px-1 py-0.5 text-[0.92em] font-semibold text-zinc-800 tabular-nums dark:bg-amber-900/40 dark:text-amber-50"
      >
        {m[0]}
      </span>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length ? out : [text];
}

/** Split long prose into steps at sentence boundaries (avoids splitting after "e.g."). */
function splitIntoSteps(text: string): string[] {
  const t = text.trim();
  if (t.length < 90) return [t];
  const parts = t.split(/(?<=[.!?])\s+(?=[A-Z][a-z])/);
  const trimmed = parts.map((p) => p.trim()).filter(Boolean);
  if (trimmed.length < 2) return [t];
  return trimmed;
}

type InstructionBlock =
  | { kind: "subsection"; title: string; body: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string };

/** When one paragraph contains several "To make …:" sections, split them apart. */
function expandToMakeSubsections(para: string): string[] {
  const t = para.trim();
  if (!t) return [];
  const re = /\bTo\s+[^:]+:\s*/gi;
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) starts.push(m.index);
  if (starts.length <= 1) return [t];
  const out: string[] = [];
  if (starts[0]! > 0) {
    const head = t.slice(0, starts[0]!).trim();
    if (head) out.push(head);
  }
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!;
    const end = i + 1 < starts.length ? starts[i + 1]! : t.length;
    out.push(t.slice(start, end).trim());
  }
  return out.filter(Boolean);
}

function parseInstructionBlocks(raw: string): InstructionBlock[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const outer = normalized.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const paragraphs: string[] = [];
  for (const p of outer) paragraphs.push(...expandToMakeSubsections(p));

  const blocks: InstructionBlock[] = [];

  for (const para of paragraphs) {
    const lines = para.split("\n").map((l) => l.trim()).filter(Boolean);

    const listLike =
      lines.length >= 2 &&
      lines.every(
        (l) => /^\d+[\.\)]\s*\S/.test(l) || /^[-*•]\s+\S/.test(l)
      );
    if (listLike) {
      const ordered = /^\d+[\.\)]/.test(lines[0]!);
      const items = lines.map((l) =>
        l.replace(/^\d+[\.\)]\s*/, "").replace(/^[-*•]\s+/, "").trim()
      );
      blocks.push({ kind: "list", ordered, items });
      continue;
    }

    const toMake = para.match(/^(To\s+[^:]+:\s*)([\s\S]*)$/i);
    if (toMake && toMake[2]!.trim()) {
      blocks.push({
        kind: "subsection",
        title: toMake[1]!.trim(),
        body: toMake[2]!.trim(),
      });
      continue;
    }

    if (
      lines.length >= 2 &&
      /^[^:\n]+:\s*$/.test(lines[0]!) &&
      lines[0]!.length < 120
    ) {
      blocks.push({
        kind: "subsection",
        title: lines[0]!.replace(/\s+$/, ""),
        body: lines.slice(1).join(" "),
      });
      continue;
    }

    blocks.push({ kind: "paragraph", text: para });
  }

  return blocks;
}

function RecipeInstructions({ text }: { text: string }) {
  const blocks = parseInstructionBlocks(text);

  return (
    <div className="mt-3 space-y-5 text-[15px] leading-relaxed tracking-tight text-zinc-600 dark:text-zinc-400">
      {blocks.map((block, i) => {
        if (block.kind === "subsection") {
          const steps = splitIntoSteps(block.body);
          return (
            <section
              key={i}
              className="rounded-xl border border-zinc-100 bg-zinc-50/95 px-3.5 py-3.5 dark:border-zinc-700/80 dark:bg-zinc-800/40"
            >
              <h4 className="mb-2.5 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                {block.title}
              </h4>
              {steps.length >= 2 ? (
                <ol className="list-outside list-decimal space-y-2.5 pl-5 marker:font-semibold marker:text-zinc-500 sm:pl-6 dark:marker:text-zinc-400">
                  {steps.map((step, j) => (
                    <li key={j} className="ps-1">
                      {highlightCookingAmounts(step)}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="break-words ps-0.5">
                  {highlightCookingAmounts(block.body)}
                </p>
              )}
            </section>
          );
        }
        if (block.kind === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          const listClass = block.ordered
            ? "list-outside list-decimal space-y-2 pl-5 marker:font-semibold marker:text-zinc-500 sm:pl-6 dark:marker:text-zinc-400"
            : "list-outside list-disc space-y-2 pl-5 marker:text-zinc-500 sm:pl-6 dark:marker:text-zinc-400";
          return (
            <ListTag key={i} className={listClass}>
              {block.items.map((item, j) => (
                <li key={j} className="ps-1">
                  {highlightCookingAmounts(item)}
                </li>
              ))}
            </ListTag>
          );
        }
        const steps = splitIntoSteps(block.text);
        if (steps.length >= 2) {
          return (
            <ol
              key={i}
              className="list-outside list-decimal space-y-2.5 pl-5 marker:font-semibold marker:text-zinc-500 sm:pl-6 dark:marker:text-zinc-400"
            >
              {steps.map((step, j) => (
                <li key={j} className="ps-1">
                  {highlightCookingAmounts(step)}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={i} className="break-words">
            {highlightCookingAmounts(block.text)}
          </p>
        );
      })}
    </div>
  );
}

/** Strip ```json fences so JSON parses even if the model ignored instructions. */
function stripJsonFences(s: string): string {
  let t = s.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  }
  return t.trim();
}

/** Turn model JSON assistant payloads into readable chat text. */
function assistantContentForDisplay(raw: string): string {
  const t = stripJsonFences(raw);
  if (!t.startsWith("{")) return raw.trim();
  try {
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return raw.trim();
    const j = JSON.parse(t.slice(start, end + 1)) as {
      status?: string;
      message?: string;
      questions?: unknown;
    };
    if (j.status === "clarify" && typeof j.message === "string") {
      const qs = Array.isArray(j.questions)
        ? (j.questions as string[])
            .filter((q) => typeof q === "string")
            .map((q, i) => `${i + 1}. ${q}`)
            .join("\n")
        : "";
      return qs ? `${j.message}\n\n${qs}` : j.message;
    }
    if (j.status === "ready" && typeof j.message === "string") {
      return j.message;
    }
    if (j.status === "off_topic" && typeof j.message === "string") {
      return j.message;
    }
  } catch {
    /* use raw */
  }
  return raw.trim();
}

function DishCard({
  dish,
  listInstanceId,
  planPantryText,
  shoppingGaps = [],
}: {
  dish: DishSuggestion;
  listInstanceId: string;
  planPantryText: string;
  shoppingGaps?: string[];
}) {
  const r = dish.recipe;
  const [recipeScale, setRecipeScale] = useState(1);

  const hasTimingMeta = Boolean(
    r?.prepTime?.trim() || r?.cookTime?.trim() || r?.totalTime?.trim()
  );
  const hasYieldMeta = Boolean(r?.recipeYield?.trim());
  const canScaleIngredients = Boolean(r?.ingredients?.length);
  const showRecipeMetaBar =
    r &&
    (hasTimingMeta ||
      hasYieldMeta ||
      canScaleIngredients);

  return (
    <article
      className={`min-w-0 w-full max-w-full rounded-2xl border p-5 ${
        dish.role === "entree"
          ? "border-emerald-500/40 bg-emerald-500/5"
          : "border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900/40"
      }`}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        {r?.thumb ? (
          <div className="relative h-40 w-full shrink-0 overflow-hidden rounded-xl bg-zinc-200 sm:h-32 sm:w-40 dark:bg-zinc-800">
            {r.thumb.includes("themealdb.com") ? (
              <Image
                src={r.thumb}
                alt={dish.name}
                fill
                className="object-cover"
                sizes="(max-width: 640px) 100vw, 160px"
              />
            ) : (
              <Image
                src={r.thumb}
                alt={dish.name}
                fill
                className="object-cover"
                sizes="(max-width: 640px) 100vw, 160px"
                unoptimized
              />
            )}
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            {dish.name}
          </h3>
          <p className="mt-2 break-words text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
            {dish.why}
          </p>
          {r?.source === "themealdb" ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={themealdbMealUrl(r.id)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                View on TheMealDB
              </a>
              {r.youtube ? (
                <a
                  href={r.youtube}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  YouTube
                </a>
              ) : null}
              {r.sourceUrl ? (
                <a
                  href={r.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-100 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Original source
                </a>
              ) : null}
            </div>
          ) : r?.source === "firecrawl" && r.sourceUrl ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={r.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                View original recipe
              </a>
            </div>
          ) : null}
        </div>
      </div>
      {dish.usesFromPantry.length > 0 && (
        <p className="mt-3 text-sm text-emerald-800 dark:text-emerald-300">
          <span className="font-medium">From your list: </span>
          {dish.usesFromPantry.join(", ")}
        </p>
      )}
      {showRecipeMetaBar ? (
        <div className="mt-4 rounded-xl border border-zinc-900/25 bg-white px-4 py-3 text-sm text-zinc-900 dark:border-zinc-500/60 dark:bg-zinc-950/50 dark:text-zinc-100">
          {hasTimingMeta ? (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-8 sm:gap-y-1">
                {r?.prepTime?.trim() ? (
                  <p>
                    <span className="font-semibold">Prep Time: </span>
                    {r.prepTime.trim()}
                  </p>
                ) : null}
                {r?.cookTime?.trim() ? (
                  <p>
                    <span className="font-semibold">Cook Time: </span>
                    {r.cookTime.trim()}
                  </p>
                ) : null}
              </div>
              {r?.totalTime?.trim() ? (
                <p className="mt-1 sm:mt-2">
                  <span className="font-semibold">Total Time: </span>
                  {r.totalTime.trim()}
                </p>
              ) : null}
            </>
          ) : null}
          {canScaleIngredients ? (
            <div
              className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
                hasTimingMeta ? "mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-600" : ""
              }`}
            >
              <p className="min-w-0 shrink">
                {hasYieldMeta ? (
                  <>
                    <span className="font-semibold">Servings: </span>
                    <span>
                      {formatScaledYieldLabel(r!.recipeYield, recipeScale) ??
                        r!.recipeYield}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-semibold">Recipe scale: </span>
                    <span className="text-zinc-600 dark:text-zinc-400">
                      adjust ingredient amounts
                    </span>
                  </>
                )}
              </p>
              <div
                className="inline-flex shrink-0 overflow-hidden rounded-full border border-zinc-900 dark:border-zinc-400"
                role="group"
                aria-label="Scale ingredient amounts"
              >
                {RECIPE_SCALE_STEPS.map((step) => {
                  const active = recipeScale === step;
                  return (
                    <button
                      key={step}
                      type="button"
                      onClick={() => setRecipeScale(step)}
                      className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-zinc-800 text-white dark:bg-zinc-200 dark:text-zinc-900"
                          : "bg-white text-zinc-900 hover:bg-zinc-50 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-900"
                      } ${step !== 0.5 ? "border-l border-zinc-900 dark:border-zinc-400" : ""}`}
                    >
                      {step === 0.5 ? "0.5×" : `${step}×`}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : hasYieldMeta ? (
            <p
              className={
                hasTimingMeta
                  ? "mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-600"
                  : "mt-0"
              }
            >
              <span className="font-semibold">Servings: </span>
              {r!.recipeYield!.trim()}
            </p>
          ) : null}
        </div>
      ) : null}
      <ShoppingList
        variant="card"
        listInstanceId={listInstanceId}
        dishes={[dish]}
        pantryUserText={planPantryText}
        // TODO: `shoppingGaps` is currently unused in ShoppingList while
        // plan-level "Plan suggestions" is disabled; revisit and remove or rewire.
        shoppingGaps={shoppingGaps}
        recipeScale={recipeScale}
      />
      {r?.instructions ? (
        <details className="mt-4 rounded-xl border border-zinc-200 bg-white/60 px-4 py-3 text-sm dark:border-zinc-700 dark:bg-zinc-900/60">
          <summary className="cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">
            Instructions
          </summary>
          <RecipeInstructions text={r.instructions} />
        </details>
      ) : null}
    </article>
  );
}

export function MealPlanner() {
  const [intakeMessages, setIntakeMessages] = useState<IntakeChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MealPlanResponse | null>(null);
  const [resultPlanMode, setResultPlanMode] = useState<PlanMode | null>(null);
  const [seenRecipeNames, setSeenRecipeNames] = useState<string[]>([]);
  /** Same string sent to the meal API as `ingredients` — used to match pantry on the shopping list. */
  const [planPantryText, setPlanPantryText] = useState("");
  const listEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [intakeMessages, loading, result]);

  const recipeCardsPlanKey = result
    ? `${result.entree.name}-${result.sides.map((s) => s.name).join("|")}`
    : "";

  function resetConversation() {
    setIntakeMessages([]);
    setChatDraft("");
    setError(null);
    setResult(null);
    setResultPlanMode(null);
    setSeenRecipeNames([]);
    setPlanPantryText("");
  }

  async function fetchMealPlanFromInput(
    input: MealPlanInput
  ): Promise<MealPlanResponse | null> {
    const res = await fetch("/api/meal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        planMode: input.planMode,
        mealNameQuery:
          input.planMode === "by_name" ? input.mealNameQuery : undefined,
        excludeRecipeNames:
          input.planMode === "by_name" ? seenRecipeNames : undefined,
        ingredients: input.ingredients,
        cuisine: input.cuisine,
        cookMethod: input.cookMethod,
        timeMinutes: input.timeMinutes,
        servings: input.servings,
        dietaryNotes: input.dietaryNotes?.trim() || undefined,
      }),
    });
    const data = (await res.json()) as MealPlanResponse & { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Something went wrong.");
      return null;
    }
    setResult(data);
    setResultPlanMode(input.planMode);
    setSeenRecipeNames((prev) => {
      const next = new Set(prev);
      const candidates = [
        data.entree.name,
        ...data.sides.map((s) => s.name),
      ];
      for (const n of candidates) {
        const t = n.trim();
        if (t) next.add(t);
      }
      return [...next];
    });
    setPlanPantryText(input.ingredients ?? "");
    return data;
  }

  async function handleSend() {
    const trimmed = chatDraft.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError(null);
    setResult(null);
    setResultPlanMode(null);
    setPlanPantryText("");

    const nextMessages: IntakeChatMessage[] = [
      ...intakeMessages,
      { role: "user", content: trimmed },
    ];

    try {
      const res = await fetch("/api/meal/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages,
          context: DEFAULT_INTAKE_CONTEXT,
        }),
      });
      const raw: unknown = await res.json();
      if (!res.ok) {
        const err = raw as { error?: string };
        setError(
          typeof err.error === "string" ? err.error : "AI intake failed."
        );
        return;
      }
      const data = raw as
        | {
            phase: "clarify";
            questions: string[];
            assistantText: string;
            assistantRaw: string;
          }
        | {
            phase: "off_topic";
            assistantText: string;
            assistantRaw: string;
          }
        | {
            phase: "ready";
            mealPlanInput: MealPlanInput;
            intakeNote: string;
            assistantText: string;
            assistantRaw: string;
          };
      setChatDraft("");
      if (data.phase === "clarify") {
        setIntakeMessages([
          ...nextMessages,
          { role: "assistant", content: data.assistantRaw },
        ]);
        return;
      }
      if (data.phase === "off_topic") {
        setIntakeMessages([
          ...nextMessages,
          { role: "assistant", content: data.assistantRaw },
        ]);
        return;
      }
      if (data.phase === "ready") {
        setIntakeMessages([
          ...nextMessages,
          { role: "assistant", content: data.assistantRaw },
        ]);
        const plan = await fetchMealPlanFromInput(data.mealPlanInput);
        if (plan) {
          setIntakeMessages((prev) => [
            ...prev,
            ...mealPlanResultToConversation(plan, data.mealPlanInput.planMode),
          ]);
        }
      }
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  function onFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void handleSend();
  }

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-10 px-4 py-12 sm:px-6">
      <header className="space-y-3">
        <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
          Web meal planner
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-4xl">
          Decide what to cook
        </h1>
      </header>

      <section
        className="flex min-w-0 flex-col rounded-3xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950 sm:max-h-[min(32rem,70vh)]"
        aria-label="Meal intake conversation"
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          <div className="rounded-2xl border border-violet-200/80 bg-violet-50/60 px-4 py-3 text-sm leading-relaxed text-violet-950 dark:border-violet-900/40 dark:bg-violet-950/35 dark:text-violet-100">
            <p className="font-medium text-violet-900 dark:text-violet-200">
              Intake assistant
            </p>
            <p className="mt-1 text-violet-900/90 dark:text-violet-200/90">
              In your own words, describe tonight&apos;s meal — ingredients you
              have, cuisine or mood, how much time you have, servings, allergies
              or diets, or a recipe name to look up. I&apos;ll clarify anything
              fuzzy, then build your plan.
            </p>
          </div>

          {intakeMessages.map((m, i) => (
            <div
              key={`${i}-${m.role}-${m.content.slice(0, 24)}`}
              className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[92%] break-words rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap sm:max-w-[85%] ${
                  m.role === "user"
                    ? "bg-emerald-600 text-white"
                    : "border border-zinc-200 bg-zinc-50 text-zinc-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                }`}
              >
                {m.role === "assistant"
                  ? assistantContentForDisplay(m.content)
                  : m.content}
              </div>
            </div>
          ))}

          {loading ? (
            <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
              Please wait…
            </p>
          ) : null}

          <div ref={listEndRef} />
        </div>

        <form
          onSubmit={onFormSubmit}
          className="border-t border-zinc-200 p-4 dark:border-zinc-800 sm:p-5"
        >
          {error ? (
            <p
              className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
              role="alert"
            >
              {error}
            </p>
          ) : null}
          <label htmlFor="chat-input" className="sr-only">
            Message to intake assistant
          </label>
          <textarea
            id="chat-input"
            rows={3}
            value={chatDraft}
            onChange={(e) => setChatDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="e.g. I have chicken thighs, rice, and broccoli. Something Asian-ish, 45 minutes, 3 people, no dairy…"
            disabled={loading}
            className="w-full resize-y rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-900 outline-none ring-emerald-500/0 transition focus:border-emerald-500/50 focus:bg-white focus:ring-4 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-950"
          />
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={loading || !chatDraft.trim()}
              className="rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Send
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={resetConversation}
              className="rounded-2xl border border-zinc-300 px-5 py-3 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              New conversation
            </button>
          </div>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            Enter sends · Shift+Enter for a new line
          </p>
        </form>
      </section>

      {result && (
        <section className="min-w-0 space-y-6" aria-live="polite">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
            Recipe cards
          </h2>
          <p className="break-words text-sm text-zinc-600 dark:text-zinc-400">
            Each card has its own shopping list, plus full ingredients,
            instructions, and links — the overview is in your chat messages above.
          </p>

          <div className="grid min-w-0 gap-4">
            <DishCard
              key={`entree-${recipeCardsPlanKey}`}
              dish={result.entree}
              listInstanceId="entree"
              planPantryText={planPantryText}
              shoppingGaps={result.shoppingGaps}
            />
            {result.sides.map((s, i) => (
              <DishCard
                key={`side-${i}-${recipeCardsPlanKey}`}
                dish={s}
                listInstanceId={`side-${i}`}
                planPantryText={planPantryText}
                shoppingGaps={[]}
              />
            ))}
          </div>

          <details className="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50/80 px-5 py-4 text-sm dark:border-zinc-700 dark:bg-zinc-900/50">
            <summary className="cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">
              How this run was composed (agent notes)
            </summary>
            <ul className="mt-3 space-y-2 text-zinc-600 dark:text-zinc-400">
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  Intake:
                </span>{" "}
                {result.agentNotes.intake}
              </li>
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  Search by name:
                </span>{" "}
                {result.agentNotes.searchByName}
              </li>
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  Pantry:
                </span>{" "}
                {result.agentNotes.pantry}
              </li>
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  Style:
                </span>{" "}
                {result.agentNotes.style}
              </li>
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  Planner:
                </span>{" "}
                {result.agentNotes.planner}
              </li>
              <li>
                <span className="font-medium text-zinc-800 dark:text-zinc-300">
                  TheMealDB:
                </span>{" "}
                {result.agentNotes.themealdb}
              </li>
            </ul>
          </details>
        </section>
      )}
    </div>
  );
}
