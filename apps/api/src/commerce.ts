import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  cartResult,
  editCart,
  orderResult,
  placeInput,
  previewResult,
  stages,
  type Cart,
  type Placement,
} from "@twiggy/shared";
import {
  transaction,
  quote,
  previewLocked,
  placeLocked,
} from "../../../packages/db/src/checkout.js";

const failures = new Set([
  "EMPTY_CART",
  "NOT_FOUND",
  "CART_CHANGED",
  "UNAVAILABLE",
  "ALLERGEN",
  "DIET",
  "OVER_BUDGET",
  "NEW_PREVIEW_REQUIRED",
  "EXPIRED",
  "EXPIRED_OR_APPROVAL_REQUIRED",
  "DIFFERENT_RESTAURANT",
  "CANNOT_CANCEL",
  "INVALID_SECOND_CONFIRMATION",
]);
export function knownError(e: unknown) {
  if (e instanceof Error && failures.has(e.message)) return e.message;
}
async function current(db: PoolClient, owner: string) {
  return (
    await db.query(
      "select * from carts where owner_id=$1 and active for update",
      [owner],
    )
  ).rows[0];
}
export async function readCart(db: PoolClient, owner: string): Promise<Cart> {
  const c = await current(db, owner);
  if (!c) return { items: [], restaurantId: null, total: 0, version: 0 };
  const items = (
    await db.query(
      `select dish_id "dishId",name,price_paise/100.0::float8 price,quantity
 from cart_lines join dishes on dishes.id=dish_id where cart_id=$1 order by dish_id`,
      [c.id],
    )
  ).rows;
  return cartResult.parse({
    items,
    restaurantId: c.restaurant_id,
    version: c.version,
    total: items.reduce((n, i) => n + i.quantity * i.price, 0),
  });
}
export function view(db: Pool, owner: string) {
  return transaction(db, (t) => readCart(t, owner));
}
export function edit(db: Pool, owner: string, input: z.infer<typeof editCart>) {
  return transaction(db, async (t) => {
    // Serialize initial cart creation too, when no cart row exists to lock.
    await t.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      owner,
    ]);
    let c = await current(t, owner);
    if (input.version !== undefined && input.version !== (c?.version ?? 0))
      throw Error("CART_CHANGED");
    if (input.replaceDishId) {
      if (!c || !input.quantity || input.replaceDishId === input.dishId)
        throw Error("CART_CHANGED");
      const old = await t.query(
        "delete from cart_lines where cart_id=$1 and dish_id=$2",
        [c.id, input.replaceDishId],
      );
      if (!old.rowCount) throw Error("CART_CHANGED");
    }
    if (!input.quantity) {
      if (!c) return readCart(t, owner);
      const removed = await t.query(
        "delete from cart_lines where cart_id=$1 and dish_id=$2",
        [c.id, input.dishId],
      );
      if (!removed.rowCount) return readCart(t, owner);
    } else {
      const dish = (
        await t.query("select restaurant_id from dishes where id=$1", [
          input.dishId,
        ])
      ).rows[0];
      if (!dish) throw Error("NOT_FOUND");
      if (!c)
        c = (
          await t.query(
            "insert into carts(owner_id,restaurant_id) values($1,$2) returning *",
            [owner, dish.restaurant_id],
          )
        ).rows[0];
      if (c.restaurant_id !== dish.restaurant_id)
        throw Error("DIFFERENT_RESTAURANT");
      await t.query(
        `insert into cart_lines(cart_id,restaurant_id,dish_id,quantity) values($1,$2,$3,$4)
 on conflict(cart_id,dish_id) do update set quantity=excluded.quantity`,
        [c.id, c.restaurant_id, input.dishId, input.quantity],
      );
      await quote(t, owner, c.id);
    }
    await t.query(
      "update carts set version=version+1,active=exists(select from cart_lines where cart_id=$1) where id=$1",
      [c.id],
    );
    return readCart(t, owner);
  });
}
export function review(db: Pool, owner: string) {
  return transaction(db, async (t) => {
    const c = await current(t, owner);
    if (!c) throw Error("EMPTY_CART");
    const p = await previewLocked(t, owner, c.id);
    return previewResult.parse({
      ...(await readCart(t, owner)),
      confirmationId: p.confirmation_id,
      expiresAt: p.expires_at.toISOString(),
      requiresSecondConfirmation: p.total_paise > 200000,
    });
  });
}
export async function submit(
  db: Pool,
  owner: string,
  input: z.infer<typeof placeInput>,
): Promise<Placement> {
  const id = input.confirmationId;
  const result = await transaction(db, async (t) => {
    const p = (
      await t.query(
        `select p.*,c.active,c.version from previews p join carts c on p.cart_id=c.id
 where p.owner_id=$1 and p.id=$2 for update of c`,
        [owner, id],
      )
    ).rows[0];
    if (!p) throw Error("NOT_FOUND");
    const existing = (
      await t.query(
        "select id from orders where owner_id=$1 and preview_id=$2",
        [owner, id],
      )
    ).rows[0];
    if (existing) return { orderId: existing.id };
    if (!p.active || p.version !== p.cart_version) throw Error("CART_CHANGED");
    if (
      !(
        await t.query(
          "select 1 from previews where id=$1 and expires_at>clock_timestamp()",
          [id],
        )
      ).rowCount
    )
      throw Error("EXPIRED");
    // A host submits the preview ID after user approval. Retries reuse the first receipt.
    if (p.total_paise > 200000) {
      let receipt = (
        await t.query("select decision_id from approvals where preview_id=$1", [
          id,
        ])
      ).rows[0];
      if (!input.secondConfirmationId) {
        if (!receipt)
          receipt = (
            await t.query(
              "insert into approvals(preview_id,decision_id) values($1,gen_random_uuid()) returning decision_id",
              [id],
            )
          ).rows[0];
        return { challenge: receipt.decision_id };
      }
      if (input.secondConfirmationId !== receipt?.decision_id)
        throw Error("INVALID_SECOND_CONFIRMATION");
    }
    await t.query(
      "insert into approvals(preview_id,decision_id) values($1,$1)",
      [id],
    );
    return { orderId: await placeLocked(t, owner, id) };
  });
  if (result.challenge)
    return {
      order: null,
      secondConfirmationId: result.challenge,
      message:
        "Total exceeds ₹2,000. Ask for a second explicit yes before calling place_order again with both IDs.",
    };
  return {
    order: await track(db, owner, result.orderId),
    secondConfirmationId: null,
    message: "Order recorded.",
  };
}

// Advance on reads and on periodic ticks. The database clock survives server restarts.
export function track(db: Pool, owner: string, id: string, cancel = false) {
  return transaction(db, async (t) => {
    const row = (
      await t.query(
        "select * from orders where id=$1 and owner_id=$2 for update",
        [id, owner],
      )
    ).rows[0];
    if (!row) throw Error("NOT_FOUND");
    if (row.status !== "CANCELLED") {
      const elapsed = (
        await t.query(
          "select floor(extract(epoch from clock_timestamp()-placed_at)/30)::int step from orders where id=$1",
          [id],
        )
      ).rows[0].step;
      const previous = stages.indexOf(row.status);
      const next = Math.max(previous, Math.min(elapsed, stages.length - 1));
      for (let i = previous + 1; i <= next; i++)
        await t.query(
          `insert into order_events(order_id,sequence,status,at) values($1,$2,$3,$4::timestamptz+$5::int*interval '30 seconds')`,
          [id, i + 1, stages[i], row.placed_at, i],
        );
      row.status = stages[next];
      if (cancel && next < 2) {
        row.status = "CANCELLED";
        await t.query(
          "insert into order_events(order_id,sequence,status) values($1,$2,'CANCELLED')",
          [id, next + 2],
        );
      }
      if (previous !== next || cancel)
        await t.query("update orders set status=$2 where id=$1", [
          id,
          row.status,
        ]);
    }
    return orderResult.parse({
      orderId: id,
      status: row.status,
      total: row.total_paise / 100,
      placedAt: row.placed_at.toISOString(),
      canCancel: ["PLACED", "ACCEPTED"].includes(row.status),
    });
  }).then((order) => {
    if (cancel && order.status !== "CANCELLED") throw Error("CANNOT_CANCEL");
    return order;
  });
}
export async function tick(db: Pool) {
  const due =
    await db.query(`select id,owner_id from orders where status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY')
 and placed_at <= now()-interval '30 seconds' * case status when 'PLACED' then 1 when 'ACCEPTED' then 2 when 'PREPARING' then 3 else 4 end`);
  for (const row of due.rows) await track(db, row.owner_id, row.id);
}
