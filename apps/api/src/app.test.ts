import { beforeAll, afterAll, expect, test } from "vitest";
import { Pool } from "pg";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { results } from "@twiggy/shared";
import { createApp } from "./app.js";
import { setupAuth } from "./auth.js";
if (!process.env.TEST_DATABASE_URL) throw Error("Set TEST_DATABASE_URL");
const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
const server = createServer();
let origin: string;
beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("Missing port");
  origin = "http://127.0.0.1:" + addr.port;
  const secret = randomBytes(32).toString("hex");
  await setupAuth(db, origin, secret);
  server.on("request", createApp(db, origin, secret));
});
afterAll(async () => {
  server.close();
  await db.end();
});
const profile = {
  city: "Pune",
  diet: "veg",
  budget: 500,
  allergens: ["peanut"],
};
function post(path: string, data: unknown, cookie = "", method = "POST") {
  return fetch(origin + path, {
    method,
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}
test("web profile persists for one account only", async () => {
  const signup = async () => {
    const r = await post("/api/auth/sign-up/email", {
      name: "Sample",
      email: randomUUID() + "@example.org",
      password: randomUUID(),
    });
    expect(r.status).toBe(200);
    return r.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .join("; ");
  };
  const cookie = await signup();
  const full = { ...profile, address: "Pune station", lat: 18.52, lng: 73.88 };
  expect((await post("/api/profile", full, cookie, "PUT")).status).toBe(200);
  const get = (cookie: string) =>
    fetch(origin + "/api/profile", { headers: { cookie } });
  expect(await (await get(cookie)).json()).toEqual({ profile: full });
  expect(await (await get(await signup())).json()).toEqual({ profile: null });
  expect((await get("")).status).toBe(401);
});
test("rejects invalid auth, origin and caller-supplied identity", async () => {
  expect((await post("/mcp", {})).status).toBe(401);
  expect(
    (
      await fetch(origin + "/mcp", {
        method: "POST",
        headers: { origin: "https://external.invalid" },
      })
    ).status,
  ).toBe(403);
  expect(
    (await post("/api/eval/token", { ...profile, userId: "other" })).status,
  ).toBe(400);
});
test("SDK discovers tools and reads an eligible Pune menu", async () => {
  const issue = async () =>
    (await (await post("/api/eval/token", profile)).json()).token;
  const token = await issue();
  expect(token).toBeTruthy();
  expect(await issue()).not.toBe(token);
  const client = new Client({ name: "twiggy-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["search_restaurants", "get_menu"]),
    );
    const call = async (name: string, args: object) =>
      results.parse(
        (await client.callTool({ name, arguments: { ...args } }))
          .structuredContent,
      );
    const found = await call("search_restaurants", {
      priceBelowRupees: 300,
      minSpice: 2,
      maxEtaMinutes: 30,
    });
    expect(found.estimatedLocation).toBe(true);
    expect(found.items.length).toBeGreaterThan(0);
    for (const d of found.items) {
      expect(d.price).toBeLessThan(300);
      expect(d.eta).toBeLessThanOrEqual(30);
      expect(d.spice).toBeGreaterThanOrEqual(2);
      expect(d.vegType).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
    }
    const first = found.items[0];
    const menu = await call("get_menu", { restaurantId: first.restaurantId });
    expect(menu.items).toContainEqual(first);
    expect(menu.items.every((d) => d.restaurantId === first.restaurantId)).toBe(
      true,
    );
  } finally {
    await client.close();
  }
});

import {
  cartResult,
  previewResult,
  placementResult,
  orderResult,
} from "@twiggy/shared";
import { tick } from "./commerce.js";
async function connect(budget = 5000) {
  const token = (
    await (await post("/api/eval/token", { ...profile, budget })).json()
  ).token;
  const client = new Client({ name: "checkout-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw Error(JSON.stringify(r.content));
    return r.structuredContent;
  };
  const dish = results.parse(await call("search_restaurants")).items[0];
  return { client, call, dish };
}
test("isolated MCP carts, stale previews, concurrent placement and cancellation", async () => {
  const { client, call, dish } = await connect();
  const other = await connect();
  try {
    const tools = (await client.listTools()).tools;
    for (const name of [
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
    ]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.inputSchema).toBeDefined();
      expect(tool?.outputSchema).toBeDefined();
    }
    const dishId = dish.dishId;
    const cart = cartResult.parse(
      await call("add_to_cart", { dishId, quantity: 2 }),
    );
    expect(cart.total).toBe(2 * dish.price);
    expect(cartResult.parse(await other.call("view_cart")).items).toEqual([]);
    await expect(call("place_order", {})).rejects.toThrow();
    await expect(
      call("place_order", { confirmationId: randomUUID() }),
    ).rejects.toThrow("NOT_FOUND");
    const stale = previewResult.parse(await call("preview_order"));
    await call("add_to_cart", { dishId, quantity: 1, version: cart.version });
    await expect(
      call("place_order", { confirmationId: stale.confirmationId }),
    ).rejects.toThrow("CART_CHANGED");
    const { confirmationId } = previewResult.parse(await call("preview_order"));
    await expect(other.call("place_order", { confirmationId })).rejects.toThrow(
      "NOT_FOUND",
    );
    const placed = await Promise.all(
      [1, 2, 3].map(
        async () =>
          placementResult.parse(await call("place_order", { confirmationId }))
            .order!,
      ),
    );
    const orderId = placed[0].orderId;
    expect(placed.every((o) => o.orderId === orderId)).toBe(true);
    expect(cartResult.parse(await call("view_cart")).total).toBe(0);
    await expect(other.call("track_order", { orderId })).rejects.toThrow(
      "NOT_FOUND",
    );
    await expect(other.call("cancel_order", { orderId })).rejects.toThrow(
      "NOT_FOUND",
    );
    expect(
      orderResult.parse(await call("track_order", { orderId })).status,
    ).toBe("PLACED");
    for (let i = 0; i < 2; i++)
      expect(
        orderResult.parse(await call("cancel_order", { orderId })).status,
      ).toBe("CANCELLED");
  } finally {
    await client.close();
    await other.client.close();
  }
});
test("high-value challenge survives retries and the simulator backfills all events", async () => {
  const { client, call, dish } = await connect();
  try {
    await call("add_to_cart", {
      dishId: dish.dishId,
      quantity: Math.floor(2000 / dish.price) + 1,
    });
    const { confirmationId, requiresSecondConfirmation } = previewResult.parse(
      await call("preview_order"),
    );
    expect(requiresSecondConfirmation).toBe(true);
    const first = placementResult.parse(
      await call("place_order", { confirmationId }),
    );
    expect(first.order).toBeNull();
    expect(await call("place_order", { confirmationId })).toEqual(first);
    await expect(
      call("place_order", {
        confirmationId,
        secondConfirmationId: randomUUID(),
      }),
    ).rejects.toThrow("INVALID_SECOND_CONFIRMATION");
    const { orderId } = placementResult.parse(
      await call("place_order", {
        confirmationId,
        secondConfirmationId: first.secondConfirmationId,
      }),
    ).order!;
    for (const [seconds, status] of [
      [31, "ACCEPTED"],
      [61, "PREPARING"],
      [121, "DELIVERED"],
    ]) {
      await db.query(
        "update orders set placed_at=now()-$1::int*interval '1 second' where id=$2",
        [seconds, orderId],
      );
      await tick(db);
      expect(
        (await db.query("select status from orders where id=$1", [orderId]))
          .rows[0].status,
      ).toBe(status);
    }
    await expect(call("cancel_order", { orderId })).rejects.toThrow(
      "CANNOT_CANCEL",
    );
    expect(
      (
        await db.query(
          "select status from order_events where order_id=$1 order by sequence",
          [orderId],
        )
      ).rows.map((r) => r.status),
    ).toEqual([
      "PLACED",
      "ACCEPTED",
      "PREPARING",
      "OUT_FOR_DELIVERY",
      "DELIVERED",
    ]);
  } finally {
    await client.close();
  }
});
test("direct MCP calls enforce diet, allergens, budget, expiry and removal", async () => {
  const { client, call, dish } = await connect(500);
  try {
    for (const [condition, code] of [
      ["'peanut'=any(d.allergens)", "ALLERGEN"],
      ["veg_type='nonveg' and not ('peanut'=any(d.allergens))", "DIET"],
      ["not r.is_open", "UNAVAILABLE"],
    ]) {
      const id = (
        await db.query(
          "select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Pune' and " +
            (code === "UNAVAILABLE" ? "" : "r.is_open and ") +
            condition +
            " limit 1",
        )
      ).rows[0]?.id;
      await expect(call("add_to_cart", { dishId: id })).rejects.toThrow(code);
    }
    const dishId = dish.dishId;
    await expect(call("add_to_cart", { dishId, quantity: 99 })).rejects.toThrow(
      "OVER_BUDGET",
    );
    expect(cartResult.parse(await call("view_cart")).total).toBe(0);
    await call("add_to_cart", { dishId });
    const { confirmationId } = previewResult.parse(await call("preview_order"));
    await db.query(
      "update previews set expires_at=now()-interval '1 minute' where id=$1",
      [confirmationId],
    );
    await expect(call("place_order", { confirmationId })).rejects.toThrow(
      "EXPIRED",
    );
    expect(
      cartResult.parse(await call("add_to_cart", { dishId, quantity: 0 }))
        .items,
    ).toHaveLength(0);
    await expect(call("preview_order")).rejects.toThrow("EMPTY_CART");
  } finally {
    await client.close();
  }
});
