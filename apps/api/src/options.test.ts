import { expect, test } from "vitest";
import { constrainSearch, servings } from "./options.js";
const p = {
  diet: "veg" as const,
  city: "Pune" as const,
  allergens: [],
  budget: 500,
  lat: null,
  lng: null,
  address: "Test",
};
test("a broad model call cannot relax explicit group budget, spice or ETA", () => {
  expect(
    constrainSearch(
      { minSpice: 1, maxEtaMinutes: 60, priceBelowRupees: 700 },
      "spicy noodles for two under ₹301 in 25 minutes",
      p,
    ),
  ).toMatchObject({ priceBelowRupees: 151, maxEtaMinutes: 25, minSpice: 3 });
  expect(constrainSearch({}, "order 10 biryanis", p).priceBelowRupees).toBe(51);
  expect(servings("food for 30 minutes")).toBe(1);
  expect(constrainSearch({}, "not spicy, under 30 minutes", p).minSpice).toBe(
    0,
  );
});
