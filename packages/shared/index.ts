import { z } from "zod";
export const cities = [
  "Pune",
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Chennai",
  "Hyderabad",
] as const;
export const allergens = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "soy",
  "gluten",
  "shellfish",
] as const;
export const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const profileSchema = z.strictObject({
  city: z.enum(cities),
  diet: z.enum(diets),
  allergens: z.array(z.enum(allergens)).max(7),
  budget: z.int().min(1).max(1000000).default(500),
});
export const webProfile = profileSchema
  .extend({
    address: z.string().trim().min(1).max(300),
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
  })
  .refine(
    (p) => (p.lat === null) === (p.lng === null),
    "Supply both coordinates or neither",
  );
export type Profile = z.infer<typeof webProfile>;
export const search = z.strictObject({
  query: z.string().trim().max(90).default(""),
  cuisine: z.string().trim().max(50).default(""),
  veg: z.boolean().default(false),
  priceBelowRupees: z.int().positive().max(1000000).optional(),
  minRating: z.number().min(0).max(5).default(0),
  minSpice: z.int().min(0).max(5).default(0),
  maxEtaMinutes: z.int().min(1).max(1440).optional(),
  offset: z.int().min(0).max(10000).default(0),
  limit: z.int().min(1).max(30).default(12),
});
export const menu = z.strictObject({
  restaurantId: z.string().regex(/^R[0-9]{3}$/),
});
export const results = z.object({
  estimatedLocation: z.boolean(),
  nextOffset: z.int().nullable(),
  items: z.array(
    z.object({
      restaurantId: z.string(),
      restaurant: z.string(),
      cuisine: z.string(),
      rating: z.number(),
      dishId: z.string(),
      dish: z.string(),
      price: z.number(),
      spice: z.int(),
      vegType: z.string(),
      eta: z.int(),
      allergens: z.array(z.string()),
    }),
  ),
});
export type Results = z.infer<typeof results>;

export const editCart = z.strictObject({
  replaceDishId: z
    .string()
    .regex(/^D\d{4}$/)
    .optional()
    .describe(
      "Existing cart line to replace in the same transaction. Use a positive quantity.",
    ),
  dishId: z.string().regex(/^D\d{4}$/),
  quantity: z
    .int()
    .min(0)
    .max(99)
    .default(1)
    .describe("Absolute quantity. Zero removes the dish."),
  version: z.int().nonnegative().optional(),
});
export const cartResult = z.object({
  restaurantId: z.string().nullable(),
  version: z.int(),
  total: z.number(),
  items: z.array(
    z.object({
      dishId: z.string(),
      name: z.string(),
      price: z.number(),
      quantity: z.int(),
    }),
  ),
});
export const previewResult = cartResult.extend({
  confirmationId: z.uuid(),
  expiresAt: z.string(),
  requiresSecondConfirmation: z.boolean(),
});
export const placeInput = z.strictObject({
  confirmationId: z.uuid(),
  secondConfirmationId: z.uuid().optional(),
});
export const orderInput = z.strictObject({ orderId: z.uuid() });
export const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export const orderResult = z.object({
  orderId: z.uuid(),
  status: z.enum([...stages, "CANCELLED"]),
  total: z.number(),
  placedAt: z.string(),
  canCancel: z.boolean(),
});
export const placementResult = z.object({
  order: orderResult.nullable(),
  secondConfirmationId: z.uuid().nullable(),
  message: z.string(),
});
export type Cart = z.infer<typeof cartResult>;
export type Preview = z.infer<typeof previewResult>;
export type Order = z.infer<typeof orderResult>;
export type Placement = z.infer<typeof placementResult>;
