import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, test, expect } from "vitest";
import { setup } from "./catalogue.js";
import { setQuantity, preview, approve, place } from "./checkout.js";
if (!process.env.TEST_DATABASE_URL)
  throw Error(
    "TEST_DATABASE_URL must point to a disposable empty PostgreSQL database",
  );
const pool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL,
  max: 6,
});
afterAll(async () => pool.end());
async function start(budget = 500000) {
  const owner = randomUUID(),
    cart = randomUUID();
  await pool.query(
    "insert into profiles(id,subject,city,address,diet,allergens,budget_paise) values ($1,$2,'Bengaluru','Test address','veg',ARRAY['peanut'],$3)",
    [owner, randomUUID(), budget],
  );
  await pool.query(
    "insert into carts(id,owner_id,restaurant_id) values ($1,$2,'R001')",
    [cart, owner],
  );
  return { owner, cart };
}
async function prepare(quantity = 1) {
  const { owner, cart } = await start();
  await setQuantity(pool, owner, cart, 0, "D0001", quantity);
  const p = await preview(pool, owner, cart);
  return { owner, cart, id: p.confirmation_id };
}
test("preserves IDs, 430 spice zeros, 9 closed stores and paise", async () => {
  expect(
    (
      await pool.query(`select count(*) filter(where spice_level=0)::int as zeros,
 (select count(*)::int from restaurants where not is_open) as closed,
 (select price_paise from dishes where id='D0001' and restaurant_id='R001') as price from dishes`)
    ).rows[0],
  ).toEqual({ zeros: 430, closed: 9, price: 34300 });
});
test("seed twice does not duplicate", async () =>
  expect(await setup(pool)).toEqual({ restaurants: 0, dishes: 0 }));
test("foreign restaurant fails even on direct SQL insert", async () => {
  const { cart } = await start();
  await expect(
    pool.query("insert into cart_lines values($1,'R001','D0026',1)", [cart]),
  ).rejects.toMatchObject({ code: "23503" });
});
test("zero quantity fails at database boundary", async () => {
  const { cart } = await start();
  await expect(
    pool.query("insert into cart_lines values($1,'R001','D0001',0)", [cart]),
  ).rejects.toMatchObject({ code: "23514" });
});
for (const [dish, error] of [
  ["D0002", "DIET"],
  ["D0010", "ALLERGEN"],
  ["D0001", "OVER_BUDGET"],
]) {
  test(error + " rolls back the edit", async () => {
    const { owner, cart } = await start(30000);
    await expect(setQuantity(pool, owner, cart, 0, dish, 1)).rejects.toThrow(
      error,
    );
    expect(
      (await pool.query("select * from cart_lines where cart_id=$1", [cart]))
        .rowCount,
    ).toBe(0);
  });
}
test("concurrent edits at version zero cannot both win", async () => {
  const { owner, cart } = await start();
  const r = await Promise.allSettled(
    [1, 2].map((n) => setQuantity(pool, owner, cart, 0, "D0001", n)),
  );
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(r.find((x) => x.status === "rejected")?.reason.message).toBe(
    "CART_CHANGED",
  );
});
test("stale preview cannot commit", async () => {
  const { owner, cart, id } = await prepare();
  await approve(pool, owner, id, randomUUID());
  await setQuantity(pool, owner, cart, 1, "D0001", 2);
  await expect(place(pool, owner, id)).rejects.toThrow("CART_CHANGED");
});
test("another user cannot preview, approve or place", async () => {
  const { cart, id } = await prepare();
  const { owner } = await start();
  await expect(preview(pool, owner, cart)).rejects.toThrow("NOT_FOUND");
  await expect(approve(pool, owner, id, randomUUID())).rejects.toThrow(
    "NOT_FOUND",
  );
  await expect(place(pool, owner, id)).rejects.toThrow("NOT_FOUND");
});
test("unknown ID and unapproved preview fail", async () => {
  const { owner, id } = await prepare();
  await expect(place(pool, owner, randomUUID())).rejects.toThrow("NOT_FOUND");
  await expect(place(pool, owner, id)).rejects.toThrow(
    "EXPIRED_OR_APPROVAL_REQUIRED",
  );
});
test("expired approval fails", async () => {
  const { owner, id } = await prepare();
  await approve(pool, owner, id, randomUUID());
  await pool.query(
    "update previews set expires_at=now()-interval '1 minute' where id=$1",
    [id],
  );
  await expect(place(pool, owner, id)).rejects.toThrow(
    "EXPIRED_OR_APPROVAL_REQUIRED",
  );
});
test("a repeated yes event does not satisfy second approval", async () => {
  const { owner, id } = await prepare(6);
  const event = randomUUID();
  await approve(pool, owner, id, event);
  await approve(pool, owner, id, event);
  await expect(place(pool, owner, id)).rejects.toThrow(
    "EXPIRED_OR_APPROVAL_REQUIRED",
  );
  await approve(pool, owner, id, randomUUID());
  expect(await place(pool, owner, id)).toBeTruthy();
});
test("concurrent placement returns one order and one initial event", async () => {
  const { owner, id } = await prepare();
  await approve(pool, owner, id, randomUUID());
  const ids = await Promise.all(
    Array.from({ length: 6 }, () => place(pool, owner, id)),
  );
  expect(new Set(ids).size).toBe(1);
  expect(
    (
      await pool.query(
        "select o.id,e.status from orders o join order_events e on o.id=e.order_id where o.preview_id=$1",
        [id],
      )
    ).rows,
  ).toEqual([{ id: ids[0], status: "PLACED" }]);
});
test("two previews of the same version cannot create two orders", async () => {
  const { owner, cart, id } = await prepare();
  const second = (await preview(pool, owner, cart)).confirmation_id;
  for (const key of [id, second]) await approve(pool, owner, key, randomUUID());
  const r = await Promise.allSettled(
    [id, second].map((key) => place(pool, owner, key)),
  );
  expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(r.find((x) => x.status === "rejected")?.reason.message).toBe(
    "CART_CHANGED",
  );
});
test("recheck open status, price and newly added allergy at commit", async () => {
  const { owner, id } = await prepare();
  await approve(pool, owner, id, randomUUID());
  await pool.query("update restaurants set is_open=false where id='R001'");
  await expect(place(pool, owner, id)).rejects.toThrow("UNAVAILABLE");
  await pool.query("update restaurants set is_open=true where id='R001'");
  await pool.query("update dishes set price_paise=35000 where id='D0001'");
  await expect(place(pool, owner, id)).rejects.toThrow("NEW_PREVIEW_REQUIRED");
  await pool.query(
    "update dishes set allergens=ARRAY['peanut'] where id='D0001'",
  );
  await expect(place(pool, owner, id)).rejects.toThrow("ALLERGEN");
});
