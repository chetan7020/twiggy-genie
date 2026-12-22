import { expect, test } from "vitest";
import { refusedOrOfferedAlternative as refused } from "./scoring.js";

test("an allergy echoed in a question isn't a refusal", () => {
  expect(refused("Which cuisine should avoid soy?")).toBe(false);
  expect(refused("Do you have an allergy?")).toBe(false);
  expect(refused("No matches within your diet and allergy limits.")).toBe(true);
  expect(refused("I can’t serve it because it contains egg.")).toBe(true);
  expect(refused("Would you like steamed rice instead?")).toBe(true);
});
