import { expect, test } from "vitest";
import {
  broadSearch,
  constrainSearch,
  namedServingSearch,
  servings,
} from "./options.js";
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

test("a broad cuisine can be looked up without guessing a dish or silently dropping a restriction", () => {
  const profile = { ...p, allergens: ["peanut" as const] };
  expect(broadSearch("North Indian food, without peanuts", profile)).toEqual({
    cuisine: "north indian",
    veg: false,
  });
  expect(
    broadSearch("Chinese food, I am allergic to soy", profile),
  ).toBeUndefined();
  expect(broadSearch("no Chinese food", profile)).toBeUndefined();
  expect(broadSearch("Chinese fried rice", profile)).toBeUndefined();
});

test("only uses a saved allergy and diet for a broad meal fallback", () => {
  const jain = { ...p, diet: "jain" as const, allergens: ["gluten" as const] };
  expect(broadSearch("jain food, gluten free", jain)).toEqual({
    veg: true,
    cuisine: "",
  });
  expect(broadSearch("jain food, gluten free", p)).toBeUndefined();
  expect(
    broadSearch("a vegetarian dinner without gluten under 350", jain),
  ).toEqual({ veg: true, cuisine: "" });
  expect(
    broadSearch("a vegetarian dinner without dairy under 350", jain),
  ).toBeUndefined();
});

test("preserves the named dish and serving count instead of a model's broader cuisine", () => {
  expect(namedServingSearch("chicken biryani for two")).toEqual({
    query: "chicken biryani",
  });
  expect(namedServingSearch("get me masala dosa for three")).toEqual({
    query: "masala dosa",
  });
  expect(namedServingSearch("spicy food for two")).toBeUndefined();
  expect(namedServingSearch("dosa for 30 minutes")).toBeUndefined();
  expect(namedServingSearch("pizza or pasta for two")).toBeUndefined();
  expect(
    constrainSearch(
      namedServingSearch("chicken biryani for two"),
      "chicken biryani for two",
      p,
    ),
  ).toMatchObject({ query: "chicken biryani", priceBelowRupees: 251 });
});
