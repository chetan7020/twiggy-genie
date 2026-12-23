import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
// Creates two synthetic accounts and one simulated order, which is cancelled.
const origin = new URL(
  process.argv[2] || process.env.APP_ORIGIN || "http://localhost:3000",
).origin;
const auth = async () => {
  let cookie = "";
  const raw = async (path, body, method = body ? "POST" : "GET") => {
    return fetch(origin + "/api/" + path, {
      method,
      headers: { cookie, origin, "content-type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
      redirect: "error",
    });
  };
  const signup = await raw("auth/sign-up/email", {
    name: "Synthetic bonus verification",
    email: randomUUID() + "@example.org",
    password: randomUUID(),
  });
  assert.equal(signup.status, 200);
  cookie = signup.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
  const request = async (path, body, method) => {
    const r = await raw(path, body, method);
    assert.ok(r.ok, path + " HTTP " + r.status);
    return r.json();
  };
  await request(
    "profile",
    {
      city: "Pune",
      diet: "veg",
      allergens: ["peanut"],
      budget: 500,
      address: "Demo road",
      lat: null,
      lng: null,
    },
    "PUT",
  );
  return { raw, request };
};
const [host, friend] = await Promise.all([auth(), auth()]);
const menu = await host.request("dishes?query=paneer");
const dish = menu.items.find((d) => d.price <= 250);
assert.ok(dish);
const first = await host.request(
  "cart/items/" + dish.dishId,
  { quantity: 1 },
  "PUT",
);
const preview = await host.request("previews", {});
const invitation = await host.request("cart/share", {});
const shared = await friend.request("groups/menu", invitation);
assert.equal(shared.cart.version, first.version);
assert.ok(shared.menu.some((d) => d.dishId === dish.dishId));
await friend.request("groups/add", {
  ...invitation,
  dishId: dish.dishId,
  version: first.version,
});
const current = await host.request("cart");
assert.equal(current.items[0].quantity, 2);
assert.equal((await friend.request("cart")).items.length, 0);
assert.equal(
  (await host.raw("orders", { confirmationId: preview.confirmationId })).status,
  409,
);
assert.equal(
  (await friend.raw("orders", { confirmationId: preview.confirmationId }))
    .status,
  404,
);
const fresh = await host.request("previews", {});
const placed = await host.request("orders", {
  confirmationId: fresh.confirmationId,
});
assert.ok(placed.order);
assert.equal((await friend.raw("groups/menu", invitation)).status, 404);
await host.request("orders/" + placed.order.orderId + "/cancel", {});
console.log(
  "Live group check: guest contribution, isolated personal carts, stale and foreign confirmations blocked, host checkout, retired link and cancellation passed.",
);
const chat = await friend.raw("chat", { message: "What should I eat now?" });
assert.equal(chat.status, 200);
const events = (await chat.text()).trim().split("\n").map(JSON.parse);
assert.equal(events.at(-1).type, "done");
assert.match(events.at(-1).text, /Suggestions for your/);
assert.ok(
  events.some((e) => e.type === "tool" && e.name === "search_restaurants"),
);
assert.equal((await friend.request("cart")).items.length, 0);
console.log(
  "Live meal suggestion check: " +
    events.at(-1).text.split("\n")[0] +
    "; cart unchanged.",
);
