import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  boolean,
  doublePrecision,
  timestamp,
  jsonb,
  check,
  unique,
  foreignKey,
  primaryKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
const key = () => uuid().defaultRandom().primaryKey();
const instant = () => timestamp({ withTimezone: true }).notNull();
export const diet = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const food = pgEnum("food", ["veg", "egg", "nonveg"]);
export const phase = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
export const profiles = pgTable(
  "profiles",
  {
    id: key(),
    subject: text().unique().notNull(),
    city: text().notNull(),
    address: text(),
    lat: doublePrecision(),
    lng: doublePrecision(),
    diet: diet().notNull(),
    allergens: text().array().notNull(),
    budget_paise: integer().notNull(),
  },
  (t) => [
    check("budget", sql`${t.budget_paise}>=0`),
    check(
      "location",
      sql`(lat is null and lng is null) or (lat is not null and lng is not null and lat between -90 and 90 and lng between -180 and 180)`,
    ),
  ],
);
export const restaurants = pgTable(
  "restaurants",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    city: text().notNull(),
    cuisine: text().notNull(),
    description: text().notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    rating: doublePrecision().notNull(),
    open_hours: text().notNull(),
    is_open: boolean().notNull(),
    price_band: integer().notNull(),
  },
  (t) => [
    index("stores_by_city").on(t.city, t.is_open),
    check(
      "store_ranges",
      sql`rating between 0 and 5 and price_band between 1 and 4 and lat between -90 and 90 and lng between -180 and 180`,
    ),
  ],
);
export const dishes = pgTable(
  "dishes",
  {
    id: text().primaryKey(),
    restaurant_id: text()
      .notNull()
      .references(() => restaurants.id),
    name: text().notNull(),
    veg_type: food().notNull(),
    jain_friendly: boolean().notNull(),
    spice_level: integer().notNull(),
    allergens: text().array().notNull(),
    price_paise: integer().notNull(),
    prep_minutes: integer().notNull(),
    rating: doublePrecision().notNull(),
  },
  (t) => [
    unique().on(t.restaurant_id, t.id),
    check(
      "dish_ranges",
      sql`price_paise>0 and spice_level between 0 and 5 and prep_minutes>=0 and rating between 0 and 5`,
    ),
  ],
);
export const carts = pgTable(
  "carts",
  {
    id: key(),
    owner_id: uuid()
      .notNull()
      .references(() => profiles.id),
    restaurant_id: text()
      .notNull()
      .references(() => restaurants.id),
    version: integer().notNull().default(0),
    active: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("active_cart")
      .on(t.owner_id)
      .where(sql`active`),
    unique().on(t.id, t.owner_id),
    unique().on(t.id, t.restaurant_id),
    check("valid_version", sql`version>=0`),
  ],
);
export const lines = pgTable(
  "cart_lines",
  {
    cart_id: uuid().notNull(),
    restaurant_id: text().notNull(),
    dish_id: text().notNull(),
    quantity: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cart_id, t.dish_id] }),
    foreignKey({
      columns: [t.cart_id, t.restaurant_id],
      foreignColumns: [carts.id, carts.restaurant_id],
    }),
    foreignKey({
      columns: [t.restaurant_id, t.dish_id],
      foreignColumns: [dishes.restaurant_id, dishes.id],
    }),
    check("positive_qty", sql`quantity>0`),
  ],
);
export const previews = pgTable(
  "previews",
  {
    id: key(),
    cart_id: uuid().notNull(),
    owner_id: uuid().notNull(),
    cart_version: integer().notNull(),
    snapshot: jsonb().notNull(),
    total_paise: integer().notNull(),
    expires_at: instant(),
  },
  (t) => [
    foreignKey({
      columns: [t.cart_id, t.owner_id],
      foreignColumns: [carts.id, carts.owner_id],
    }),
    unique().on(t.id, t.owner_id, t.cart_id),
    check("preview_total", sql`total_paise>0`),
  ],
);
export const approvals = pgTable(
  "approvals",
  {
    preview_id: uuid()
      .notNull()
      .references(() => previews.id),
    decision_id: uuid().notNull().unique(),
    approved_at: instant().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.preview_id, t.decision_id] })],
);
export const orders = pgTable(
  "orders",
  {
    id: key(),
    owner_id: uuid().notNull(),
    cart_id: uuid().notNull().unique(),
    preview_id: uuid().notNull().unique(),
    total_paise: integer().notNull(),
    snapshot: jsonb().notNull(),
    status: phase().notNull().default("PLACED"),
    placed_at: instant().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.preview_id, t.owner_id, t.cart_id],
      foreignColumns: [previews.id, previews.owner_id, previews.cart_id],
    }),
    index("history").on(t.owner_id, t.placed_at),
    check("paid_total", sql`total_paise>0`),
  ],
);
export const events = pgTable(
  "order_events",
  {
    order_id: uuid()
      .notNull()
      .references(() => orders.id),
    sequence: integer().notNull(),
    status: phase().notNull(),
    at: instant().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.order_id, t.sequence] }),
    check("positive_sequence", sql`sequence>0`),
  ],
);

export const tokens = pgTable(
  "mcp_tokens",
  {
    digest: text().primaryKey(),
    owner_id: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    expires_at: instant(),
  },
  (t) => [index("mcp_expiry").on(t.expires_at)],
);

// The single-use handle gates human replies independently of agent checkpoints.
export const conversations = pgTable(
  "genie_threads",
  {
    thread: uuid().primaryKey(),
    subject: text().notNull(),
    handle: uuid().unique(),
    state: jsonb().notNull(),
    expires_at: instant(),
  },
  (t) => [
    index("genie_expiry").on(t.expires_at),
    index("genie_subject").on(t.subject),
  ],
);

// An invite delegates additions to one active cart, never ownership or checkout.
export const groupInvites = pgTable("group_invites", {
  cart_id: uuid()
    .primaryKey()
    .references(() => carts.id),
  digest: text().unique().notNull(),
  expires_at: instant(),
});
