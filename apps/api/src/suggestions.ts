// All dataset cities are in India. Use IST rather than the deployment's clock zone.
export function mealSuggestion(now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  if (hour >= 5 && hour < 11)
    return { meal: "breakfast", cuisine: "South Indian" };
  if (hour >= 11 && hour < 16)
    return { meal: "lunch", cuisine: "North Indian" };
  if (hour >= 16 && hour < 19)
    return { meal: "evening snack", cuisine: "Street Food" };
  if (hour >= 19 && hour < 23) return { meal: "dinner", cuisine: "Biryani" };
  return { meal: "late-night meal", cuisine: "Healthy" };
}
