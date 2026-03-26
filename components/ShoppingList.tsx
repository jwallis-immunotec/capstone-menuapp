"use client";

import { useMemo, useState } from "react";
import {
  scaleAmountString,
  shoppingListSectionsByRecipe,
  type FlatShoppingItem,
} from "@/lib/meal/shopping-list";
import type { DishSuggestion } from "@/lib/meal/types";

type Props = {
  dishes: DishSuggestion[];
  /** Reserved for future pantry hints; kept in sync with the meal request. */
  pantryUserText: string;
  shoppingGaps: string[];
  /** `card`: compact block for inside a recipe card; checkboxes are per instance. */
  variant?: "plan" | "card";
  /**
   * Stable unique id for this list (e.g. `entree` or `side-2`). Required for `variant="card"`
   * so row ids do not collide across cards.
   */
  listInstanceId?: string;
  /** Multiplier for recipe amounts (card view); 1 = as written. */
  recipeScale?: number;
};

function ItemRow({
  it,
  checked,
  onToggle,
  recipeScale,
}: {
  it: FlatShoppingItem;
  checked: boolean;
  onToggle: () => void;
  recipeScale: number;
}) {
  const displayAmount =
    recipeScale === 1
      ? it.amount
      : scaleAmountString(it.amount, recipeScale);

  return (
    <li className="min-w-0">
      <label
        className={`flex w-full min-w-0 cursor-pointer items-start gap-2 px-3 py-2 hover:bg-white/80 dark:hover:bg-zinc-800/60 sm:items-center sm:gap-2.5 ${
          checked ? "text-zinc-400 dark:text-zinc-500" : ""
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="size-4 shrink-0 rounded border-zinc-400 text-emerald-600 focus:ring-emerald-500 dark:border-zinc-600"
        />
        <span
          className={`w-[4.75rem] shrink-0 text-right text-xs leading-snug break-words tabular-nums sm:min-w-[11.5rem] sm:w-auto sm:whitespace-nowrap sm:text-sm ${
            checked
              ? "line-through text-zinc-400 dark:text-zinc-500"
              : displayAmount.trim()
                ? displayAmount.startsWith("~")
                  ? "text-amber-900 dark:text-amber-200/90"
                  : "font-medium text-zinc-800 dark:text-zinc-200"
                : "text-zinc-400 dark:text-zinc-500"
          }`}
        >
          {displayAmount.trim() ? displayAmount : "—"}
        </span>
        <span
          className={`min-w-0 flex-1 break-words ${
            checked
              ? "line-through text-zinc-400 dark:text-zinc-500"
              : "text-zinc-800 dark:text-zinc-200"
          }`}
        >
          {it.item.trim() || it.text}
        </span>
      </label>
    </li>
  );
}

const detailsShell =
  "rounded-xl border border-zinc-200 bg-white/60 px-4 py-3 text-sm dark:border-zinc-700 dark:bg-zinc-900/60";
const summaryClass =
  "cursor-pointer font-medium text-zinc-800 dark:text-zinc-200";

export function ShoppingList({
  dishes,
  pantryUserText,
  shoppingGaps,
  variant = "plan",
  listInstanceId,
  recipeScale = 1,
}: Props) {
  const sections = useMemo(() => {
    const sectionIds =
      variant === "card" &&
      dishes.length === 1 &&
      listInstanceId != null &&
      listInstanceId !== ""
        ? [listInstanceId]
        : undefined;
    return shoppingListSectionsByRecipe(dishes, shoppingGaps, sectionIds);
  }, [dishes, shoppingGaps, pantryUserText, variant, listInstanceId]);

  const allItems = useMemo(
    () => sections.flatMap((s) => s.items),
    [sections]
  );

  const [checked, setChecked] = useState<Set<string>>(() => new Set());

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const needed = useMemo(
    () => allItems.filter((it) => !checked.has(it.id)),
    [allItems, checked]
  );

  function clearChecked() {
    setChecked(new Set());
  }

  if (sections.length === 0) return null;

  const doneCount = checked.size;
  const hasApproxAmounts = allItems.some((it) => it.amount.startsWith("~"));
  const isCard = variant === "card";
  const dishLabel =
    dishes.length === 1 ? (dishes[0]?.name.trim() || "this recipe") : "recipes";
  const ariaLabel = isCard
    ? `Shopping list for ${dishLabel}`
    : "Shopping lists by recipe";

  const listBody = (
    <>
      {hasApproxAmounts ? (
        <p className="border-b border-zinc-200 px-3 py-1.5 text-[10px] leading-snug text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          <span className="font-semibold text-zinc-600 dark:text-zinc-300">~</span>{" "}
          Typical grocery amount when the recipe line had no quantity (check your
          recipe card).
        </p>
      ) : null}
      {doneCount > 0 ? (
        <div className="border-b border-zinc-200 px-3 py-1.5 dark:border-zinc-700">
          <button
            type="button"
            onClick={clearChecked}
            className="text-xs text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            Clear checks
          </button>
        </div>
      ) : null}
      <div
        className={
          isCard
            ? "max-h-[min(18rem,42vh)] overflow-y-auto"
            : "max-h-[min(28rem,55vh)] overflow-y-auto"
        }
      >
        {sections.map((sec, secIndex) => (
          <div
            key={sec.id}
            className={`border-t border-zinc-200 dark:border-zinc-700 ${
              secIndex === 0 ? "border-t-0" : ""
            }`}
          >
            {!(
              isCard &&
              sections.length === 1 &&
              sec.id !== "plan-extras"
            ) ? (
              <h3 className="bg-zinc-100/90 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300">
                {sec.title}
              </h3>
            ) : null}
            <div className="flex min-w-0 gap-2 border-b border-zinc-200 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
              <span className="w-4 shrink-0" aria-hidden />
              <span className="w-[4.75rem] shrink-0 text-right sm:min-w-[11.5rem] sm:w-auto sm:whitespace-nowrap">
                Amount
              </span>
              <span className="min-w-0 flex-1">Item</span>
            </div>
            <ul
              className="divide-y divide-zinc-200 text-sm dark:divide-zinc-700"
              role="list"
            >
              {sec.items.map((it) => (
                <ItemRow
                  key={it.id}
                  it={it}
                  checked={checked.has(it.id)}
                  onToggle={() => toggle(it.id)}
                  recipeScale={recipeScale}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </>
  );

  const summaryText = isCard ? "Shopping list" : "Shopping by recipe";
  const summarySuffix =
    needed.length > 0 ? (
      <span className="ml-1.5 font-normal text-zinc-500 dark:text-zinc-400">
        ({needed.length} left)
      </span>
    ) : null;

  const content = <div className="mt-2">{listBody}</div>;

  if (isCard) {
    return (
      <details className={`${detailsShell} mt-4`} aria-label={ariaLabel}>
        <summary className={summaryClass}>
          {summaryText}
          {summarySuffix}
        </summary>
        {content}
      </details>
    );
  }

  return (
    <details className={detailsShell} aria-label={ariaLabel}>
      <summary className={summaryClass}>
        {summaryText}
        {summarySuffix}
      </summary>
      {content}
    </details>
  );
}
