import { expect, test } from "vitest";
import { mealSuggestion } from "./suggestions.js";
test.each([
  ["00:30", "breakfast"],
  ["05:30", "lunch"],
  ["10:30", "evening snack"],
  ["13:30", "dinner"],
  ["18:00", "late-night meal"],
])("UTC %s maps to Indian %s", (utc, meal) => {
  expect(mealSuggestion(new Date("2026-12-23T" + utc + ":00Z")).meal).toBe(
    meal,
  );
});
