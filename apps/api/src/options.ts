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
  const caps = message.matchAll(
    /\b(?:under|below|less than)\s*(?:₹|rs\.?)?\s*(\d+)\b(?!\s*(?:min|hour))/gi,
  );
  const eta = message.match(/\b(?:within|in|under)\s+(\d+)\s*min/i);
  const maxTotal = Math.min(
    p.budget,
    ...Array.from(caps, (match) => Number(match[1]) - 1),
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

// A broad request may be enough for a read-only lookup even when the model
// wants another preference. Reject unknown words instead of guessing a dish.
export function broadSearch(message: string, profile: Profile) {
  let text = message
    .toLowerCase()
    .trim()
    .replace(/[.!]$/, "")
    .replace(/^(?:please |find |show me |i want |order |get me )/, "")
    .replace(/^(?:a|an|some) /, "");
  const exclusions =
    /(?:,?\s+)(?:(?:i(?: am|'m) allergic to|without|no|avoid) ([a-z_]+)|([a-z_]+)[ -]free)(?= |$)/g;
  let unknown = false;
  text = text.replace(exclusions, (_, a, b) => {
    const name = (a ?? b).replace(/s$/, "");
    if (!profile.allergens.some((x) => x === name)) unknown = true;
    return "";
  });
  if (unknown) return;
  text = text.replace(/\s+(?:under|below)\s*₹?\s*\d+$/, "");
  const match = text.match(
    /^(south indian|north indian|chinese|biryani|street food|healthy|desserts?|seafood|jain|veg|vegetarian)(?: food| cuisine| meal| lunch| dinner| breakfast)?$/,
  );
  if (!match) return;
  const kind = match[1];
  if (kind === "jain" && profile.diet !== "jain") return;
  const veg = ["veg", "vegetarian", "jain"].includes(kind);
  return { cuisine: veg ? "" : kind === "dessert" ? "desserts" : kind, veg };
}

// For clear dish + serving requests, preserve the named food, not the
// model's broader cuisine or a guessed alternative. Unclear phrases stay
// with the model. This is a search only; checkout still requires consent.
export function namedServingSearch(message: string) {
  const match = message
    .trim()
    .match(
      /^(?:(?:please |i want |order |get me |find |show me )?)([a-z][a-z ]+?) for (?:two|three|four|\d+)[.!?]?$/i,
    );
  if (!match) return;
  const query = match[1].trim().toLowerCase();
  if (
    /\b(?:spicy|mild|healthy|light|vegetarian|vegan|jain|without|no|or|and|something|anything)\b/.test(
      query,
    )
  )
    return;
  if (
    !/\b(?:biryani|pulao|dosa|idli|fried rice|noodles|tikka|sandwich|burger|pizza|pasta|curry|kebab|roll|thali|paratha|uttapam)\b$/.test(
      query,
    )
  )
    return;
  return { query };
}
