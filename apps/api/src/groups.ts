import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { search, type Profile } from "@twiggy/shared";
import { transaction, quote } from "../../../packages/db/src/checkout.js";
import { readCart } from "./commerce.js";
import { discover } from "./discover.js";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
async function activeCart(t: PoolClient, owner: string) {
  const { rows } = await t.query(
    "select id from carts where owner_id=$1 and active for update",
    [owner],
  );
  if (!rows[0]) throw Error("EMPTY_CART");
  return rows[0].id as string;
}

export function shareCart(db: Pool, owner: string) {
  return transaction(db, async (t) => {
    const cartId = await activeCart(t, owner);
    const token = randomBytes(32).toString("base64url");
    await t.query(
      `insert into group_invites(cart_id,digest,expires_at)
       values($1,$2,clock_timestamp()+interval '1 hour')
       on conflict(cart_id) do update set digest=excluded.digest,expires_at=excluded.expires_at`,
      [cartId, digest(token)],
    );
    return { token };
  });
}

export function closeGroup(db: Pool, owner: string) {
  return transaction(db, async (t) => {
    const cartId = await activeCart(t, owner);
    await t.query("delete from group_invites where cart_id=$1", [cartId]);
    return { closed: true };
  });
}

// Lock the exact invited cart, then recheck the link after acquiring its lock.
// A retired cart, expired link or regenerated invite cannot modify a new cart.
async function context(t: PoolClient, guest: string, token: string) {
  const hash = digest(token);
  const {
    rows: [c],
  } = await t.query(
    `select c.id,c.owner_id,c.restaurant_id,c.version from carts c
     join group_invites i on i.cart_id=c.id
     where i.digest=$1 and c.active for update of c`,
    [hash],
  );
  if (
    !c ||
    !(
      await t.query(
        "select 1 from group_invites where cart_id=$1 and digest=$2 and expires_at>clock_timestamp()",
        [c.id, hash],
      )
    ).rowCount
  )
    throw Error("NOT_FOUND");

  const profiles = await t.query<Profile & { id: string }>(
    `select id,city,diet,allergens,budget_paise/100 budget,
     coalesce(address,'') address,lat,lng
     from profiles where id=any($1::uuid[]) for share`,
    [[c.owner_id, guest]],
  );
  const host = profiles.rows.find((p) => p.id === c.owner_id);
  const friend = profiles.rows.find((p) => p.id === guest);
  if (!host || !friend || host.city !== friend.city) throw Error("UNAVAILABLE");
  const dietOrder = ["jain", "veg", "eggetarian", "nonveg"] as const;
  const diet =
    dietOrder[
      Math.min(dietOrder.indexOf(host.diet), dietOrder.indexOf(friend.diet))
    ];
  const cart = await readCart(t, c.owner_id);
  const constraints: Profile = {
    ...host,
    diet,
    allergens: [...new Set([...host.allergens, ...friend.allergens])],
    budget: Math.min(friend.budget, host.budget - cart.total),
  };
  return { c, cart, constraints };
}

async function eligible(
  t: PoolClient,
  state: Awaited<ReturnType<typeof context>>,
) {
  if (state.constraints.budget <= 0) return [];
  return (
    await discover(
      t,
      state.constraints,
      search.parse({ limit: 30 }),
      state.c.restaurant_id,
    )
  ).items;
}

export function groupMenu(db: Pool, guest: string, token: string) {
  return transaction(db, async (t) => {
    const state = await context(t, guest, token);
    return { cart: state.cart, menu: await eligible(t, state) };
  });
}

export function contribute(
  db: Pool,
  guest: string,
  token: string,
  dishId: string,
  version: number,
) {
  return transaction(db, async (t) => {
    const state = await context(t, guest, token);
    const { c, cart } = state;
    if (cart.version !== version) throw Error("CART_CHANGED");
    // Freeze dish metadata while checking the guest's current preferences and price.
    await t.query("select id from dishes where id=$1 for share", [dishId]);
    if (!(await eligible(t, state)).some((d) => d.dishId === dishId))
      throw Error("UNAVAILABLE");
    const quantity =
      (cart.items.find((i) => i.dishId === dishId)?.quantity ?? 0) + 1;
    if (quantity > 99) throw Error("CART_CHANGED");
    await t.query(
      `insert into cart_lines(cart_id,restaurant_id,dish_id,quantity) values($1,$2,$3,$4)
       on conflict(cart_id,dish_id) do update set quantity=excluded.quantity`,
      [c.id, c.restaurant_id, dishId, quantity],
    );
    // Enforce the full host cart's normal checkout rules. Roll back on failure.
    await quote(t, c.owner_id, c.id);
    await t.query("update carts set version=version+1 where id=$1", [c.id]);
    return { added: true };
  });
}
