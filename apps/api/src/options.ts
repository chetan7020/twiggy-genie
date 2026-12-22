import { allergens, search, type Profile, type Results } from "@twiggy/shared";
import type { State } from "./memory.js";

// Preserve group size across a numbered selection. "For 30 minutes" is not a serving count.
export function servings(message: string) {
  const word = message
    .toLowerCase()
    .match(
      /\bfor (two|three|four|\d+)\b(?!\s*(?:min|hour|rupee|rs))|\b(?:order|add|get me)\s+(\d+)\b/,
    );
  const amount = word?.[1] ?? word?.[2] ?? "1";
  return { two: 2, three: 3, four: 4 }[amount] ?? Number(amount);
}

export function constrainSearch(args: unknown, message: string, p: Profile) {
  const q = search.parse(args);
  const count = servings(message);
  const cap = message.match(
    /\b(?:under|below|less than)\s*(?:₹|rs\.?)?\s*(\d+)/i,
  );
  const eta = message.match(/\b(?:within|in|under)\s+(\d+)\s*min/i);
  const maxTotal = Math.min(
    p.budget,
    cap && !/^\s*min/i.test(message.slice(cap.index! + cap[0].length))
      ? Number(cap[1]) - 1
      : p.budget,
  );
  const price = Math.floor(maxTotal / count) + 1;
  const cuisine = /\bdesserts?\b/i.test(message)
    ? "Desserts"
    : /\b(light|healthy)\b/i.test(message) && !q.cuisine
      ? "Healthy"
      : q.cuisine;
  return {
    ...q,
    cuisine,
    query:
      /^(?:jain|vegetarian|veg|light|food|lunch|dinner|spicy|desserts?)$/i.test(
        q.query,
      )
        ? ""
        : q.query.replace(/biryanis\b/gi, "biryani"),
    priceBelowRupees: Math.max(
      1,
      Math.min(price, q.priceBelowRupees ?? 1000000),
    ),
    minSpice:
      /\bspicy\b/i.test(message) &&
      !/\b(not|less|mildly|avoid) spicy\b/i.test(message)
        ? Math.max(3, q.minSpice)
        : q.minSpice,
    ...(eta
      ? { maxEtaMinutes: Math.min(Number(eta[1]), q.maxEtaMinutes ?? 1440) }
      : {}),
    limit: Math.min(q.limit, 6),
  };
}

export function presentOptions(
  s: State,
  data: Results,
  message: string,
  quantity: number,
) {
  s.quantity = quantity;
  const exclusions = allergens.filter((a) =>
    new RegExp(
      "(?:no|without|avoid|allergic to)\\s+" +
        a.replace("_", " ") +
        "s?\\b|" +
        a.replace("_", " ") +
        "[ -]free",
      "i",
    ).test(message),
  );
  s.options = data.items
    .filter((d) => !d.allergens.some((a) => exclusions.some((x) => x === a)))
    .slice(0, 3);
  if (!s.options.length)
    return (
      "No matches within your diet, allergy and budget limits for " +
      quantity +
      " serving(s). Would you like a different dish?"
    );
  return (
    s.options
      .map(
        (d, i) =>
          `${i + 1}. ${quantity} × ${d.dish} · ${d.restaurant} · ₹${d.price * quantity} · ~${d.eta} min`,
      )
      .join("\n") +
    "\nWhich one? Reply “add 1” or choose another listed number."
  );
}
