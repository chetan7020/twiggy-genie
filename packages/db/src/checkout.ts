import type { Pool, PoolClient } from "pg";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
// Trusted service boundary. Resolve owner from auth, never from a model argument.
export async function transaction<T>(
  pool: Pool,
  fn: (db: PoolClient) => Promise<T>,
) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const value = await fn(db);
    await db.query("COMMIT");
    return value;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
async function lock(db: PoolClient, owner: string, cart: string) {
  const c = (
    await db.query(
      "select * from carts where owner_id=$1 and id=$2 for update",
      [owner, cart],
    )
  ).rows[0];
  if (!c) throw Error("NOT_FOUND");
  return c;
}
// Recalculate after every write, at preview, and again before commit.
// Lock the profile, restaurant and menu prices until this transaction finishes.
export async function quote(db: PoolClient, owner: string, cart: string) {
  const p = (
    await db.query("select * from profiles where id=$1 for share", [owner])
  ).rows[0];
  const items = (
    await db.query(
      `select l.dish_id,d.name,d.price_paise,l.quantity,d.restaurant_id,
 d.veg_type,d.jain_friendly,d.allergens,r.is_open,r.city
 from cart_lines l join dishes d on d.id=l.dish_id join restaurants r on r.id=d.restaurant_id
 where l.cart_id=$1 order by l.dish_id for share of d,r`,
      [cart],
    )
  ).rows;
  if (!items.length) throw Error("EMPTY_CART");
  let total = 0;
  for (const i of items) {
    if (!i.is_open || i.city !== p.city) throw Error("UNAVAILABLE");
    if (i.allergens.some((a: string) => p.allergens.includes(a)))
      throw Error("ALLERGEN");
    if (
      (p.diet === "veg" && i.veg_type !== "veg") ||
      (p.diet === "jain" && (i.veg_type !== "veg" || !i.jain_friendly)) ||
      (p.diet === "eggetarian" && i.veg_type === "nonveg")
    )
      throw Error("DIET");
    total += i.price_paise * i.quantity;
  }
  if (total > p.budget_paise) throw Error("OVER_BUDGET");
  return {
    total,
    snapshot: {
      city: p.city,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      items: items.map(
        ({ dish_id, name, price_paise, quantity, restaurant_id }) => ({
          dish_id,
          name,
          price_paise,
          quantity,
          restaurant_id,
        }),
      ),
    },
  };
}
export function setQuantity(
  pool: Pool,
  owner: string,
  cart: string,
  version: number,
  dish: string,
  quantity: number,
) {
  return transaction(pool, async (db) => {
    const c = await lock(db, owner, cart);
    if (!c.active || c.version !== version) throw Error("CART_CHANGED");
    z.int().positive().parse(quantity);
    await db.query(
      `insert into cart_lines(cart_id,restaurant_id,dish_id,quantity) values($1,$2,$3,$4)
 on conflict(cart_id,dish_id) do update set quantity=excluded.quantity`,
      [cart, c.restaurant_id, dish, quantity],
    );
    const q = await quote(db, owner, cart);
    await db.query("update carts set version=version+1 where id=$1", [cart]);
    return { ...q, version: version + 1 };
  });
}
export function preview(pool: Pool, owner: string, cart: string) {
  return transaction(pool, (db) => previewLocked(db, owner, cart));
}
export async function previewLocked(
  db: PoolClient,
  owner: string,
  cart: string,
) {
  const c = await lock(db, owner, cart);
  if (!c.active) throw Error("CART_CHANGED");
  const q = await quote(db, owner, cart);
  return (
    await db.query(
      `insert into previews(cart_id,owner_id,cart_version,total_paise,snapshot,expires_at)
 values($1,$2,$3,$4,$5,clock_timestamp()+interval '5 minutes') returning id as confirmation_id,total_paise,expires_at,snapshot`,
      [cart, owner, c.version, q.total, q.snapshot],
    )
  ).rows[0];
}
// Only a trusted UI/client approval handler should issue this call. Reuse its
// stable event UUID on retries. Never manufacture approval from a tool call.
export function approve(
  pool: Pool,
  owner: string,
  id: string,
  decisionId: string,
) {
  return transaction(pool, async (db) => {
    const p = (
      await db.query("select * from previews where id=$1 and owner_id=$2", [
        id,
        owner,
      ])
    ).rows[0];
    if (!p) throw Error("NOT_FOUND");
    const c = await lock(db, owner, p.cart_id);
    if (!c.active || c.version !== p.cart_version) throw Error("CART_CHANGED");
    if (
      !(
        await db.query(
          "select 1 from previews where id=$1 and expires_at>clock_timestamp()",
          [id],
        )
      ).rowCount
    )
      throw Error("EXPIRED");
    await db.query(
      "insert into approvals(preview_id,decision_id) values($1,$2) on conflict(preview_id,decision_id) do nothing",
      [id, decisionId],
    );
  });
}
export function place(pool: Pool, owner: string, id: string) {
  return transaction(pool, (db) => placeLocked(db, owner, id));
}
export async function placeLocked(db: PoolClient, owner: string, id: string) {
  const p = (
    await db.query("select * from previews where id=$1 and owner_id=$2", [
      id,
      owner,
    ])
  ).rows[0];
  if (!p) throw Error("NOT_FOUND");
  // All attempts for a cart take the same lock. READ COMMITTED sees a winner after waiting.
  const c = await lock(db, owner, p.cart_id);
  const prior = (
    await db.query(
      "select id from orders where preview_id=$1 and owner_id=$2",
      [id, owner],
    )
  ).rows[0];
  if (prior) return prior.id as string;
  if (!c.active || c.version !== p.cart_version) throw Error("CART_CHANGED");
  const q = await quote(db, owner, p.cart_id);
  if (q.total !== p.total_paise || !isDeepStrictEqual(q.snapshot, p.snapshot))
    throw Error("NEW_PREVIEW_REQUIRED");
  const result = await db.query(
    `insert into orders(preview_id,cart_id,owner_id,total_paise,snapshot)
 select id,cart_id,owner_id,total_paise,snapshot from previews
 where id=$1 and expires_at>clock_timestamp() and
 (select count(*) from approvals where preview_id=$1)>=case when total_paise>200000 then 2 else 1 end returning id`,
    [id],
  );
  if (!result.rowCount) throw Error("EXPIRED_OR_APPROVAL_REQUIRED");
  const orderId = result.rows[0].id as string;
  await db.query(
    "insert into order_events(order_id,sequence,status) values($1,1,'PLACED')",
    [orderId],
  );
  await db.query("update carts set active=false where id=$1", [p.cart_id]);
  return orderId;
}
