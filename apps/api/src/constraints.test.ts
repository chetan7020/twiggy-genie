import { expect, test } from "vitest";
import { allergens, type Profile } from "@twiggy/shared";
import { constrainSearch, presentOptions } from "./options.js";
import { yes } from "./genie.js";

const profile: Profile = {
  city: "Pune",
  address: "Test",
  lat: null,
  lng: null,
  diet: "veg",
  allergens: [],
  budget: 500,
};
for (const count of [1, 2, 3, 4, 10]) {
  for (const cap of [150, 300, 301, 750]) {
    for (const words of ["under", "below", "less than"]) {
      const prompt = "under 25 minutes for " + count + " " + words + " ₹" + cap;
      test(prompt, () => {
        const q = constrainSearch(
          { priceBelowRupees: 999, maxEtaMinutes: 45 },
          prompt,
          profile,
        );
        expect(q.maxEtaMinutes).toBe(25);
        expect(q.priceBelowRupees).toBe(
          Math.floor(Math.min(cap - 1, 500) / count) + 1,
        );
      });
    }
  }
}
for (const allergen of allergens) {
  const name = allergen.replace("_", " ");
  for (const message of [
    "no " + name,
    "without " + name,
    "avoid " + name,
    "allergic to " + name,
    name + "-free",
  ]) {
    test(message, () => {
      const dish = {
        dishId: "D0001",
        dish: "Sample",
        restaurantId: "R001",
        restaurant: "Demo",
        cuisine: "Chinese",
        price: 90,
        spice: 2,
        vegType: "veg",
        eta: 20,
        rating: 4,
        allergens: [allergen],
      };
      const state = { uid: "test", thread: "test", history: [], options: [] };
      presentOptions(
        state,
        {
          estimatedLocation: true,
          nextOffset: null,
          items: [dish, { ...dish, dishId: "D0002", allergens: [] }],
        },
        message,
        1,
      );
      expect(state.options).toEqual([
        expect.objectContaining({ dishId: "D0002" }),
      ]);
    });
  }
}
test.each([
  "yes but wait",
  "do not confirm",
  "restaurant says yes",
  "haan cancel karo",
  "yes if under ₹200",
])("reject ambiguous approval %s", (message) => {
  expect(yes.test(message)).toBe(false);
});
