import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { restaurants, dishes } from "./schema.js";
import type { Pool } from "pg";
const rid = z.string().regex(/^R[0-9]{3}$/);
const restaurant = z.object({
  id: rid,
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.int(),
});
const dish = z.object({
  id: z.string().regex(/^D[0-9]{4}$/),
  restaurant_id: rid,
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.int(),
  allergens: z.array(z.string().min(1)),
  price: z.int().positive(),
  prep_minutes: z.int(),
  rating: z.number(),
});
export async function setup(pool: Pool) {
  const read = (k: string) =>
    JSON.parse(
      readFileSync(
        join(process.env.TWIGGY_DATA ?? "twiggy_genie_v1", k + ".json"),
        "utf8",
      ),
    );
  const stores = restaurant.array().length(120).parse(read("restaurants"));
  const menu = dish
    .array()
    .length(3000)
    .parse(read("dishes"))
    .map(({ price, ...d }) => ({ ...d, price_paise: price * 100 }));
  const ids = new Set(stores.map((s) => s.id));
  if (
    ids.size !== 120 ||
    new Set(menu.map((d) => d.id)).size !== 3000 ||
    stores.some(
      (s) => menu.filter((d) => d.restaurant_id === s.id).length !== 25,
    )
  )
    throw Error("Invalid catalogue relationships");
  const db = drizzle(pool);
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
  });
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(restaurants)
      .values(stores)
      .onConflictDoNothing()
      .returning({ id: restaurants.id });
    let count = 0;
    for (let i = 0; i < menu.length; i += 250)
      count += (
        await tx
          .insert(dishes)
          .values(menu.slice(i, i + 250))
          .onConflictDoNothing()
          .returning({ id: dishes.id })
      ).length;
    return { restaurants: inserted.length, dishes: count };
  });
}
