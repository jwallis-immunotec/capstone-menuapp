import type { IntakeChatMessage, MealPlanResult, PlanMode } from "./types";

/**
 * Assistant follow-ups after a successful plan. Intentionally empty — the UI shows
 * recipe cards with full detail, so a duplicate rundown in chat was redundant.
 */
export function mealPlanResultToConversation(
  _result: MealPlanResult,
  _planMode: PlanMode
): IntakeChatMessage[] {
  return [];
}
