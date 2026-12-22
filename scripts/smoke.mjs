// Confirm discovery and a non-placing checkout on a running instance.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
const origin = new URL(
  process.argv[2] || process.env.APP_ORIGIN || "http://localhost:3000",
).origin;
const get = (path, opts) =>
  fetch(origin + path, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    ...opts,
  });
assert.equal((await (await get("/health")).json()).ok, true);
assert.ok((await get("/")).ok);
assert.equal((await get("/mcp", { method: "POST" })).status, 401);
const challenge = process.argv.includes("--guardrails");
const auth = await get("/api/eval/token", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
    budget: challenge ? 5000 : 500,
  }),
});
assert.ok(auth.ok, "Could not obtain an evaluation token");
const { token } = await auth.json();
const client = new Client({ name: "twiggy-readiness", version: "1" });
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", origin), {
      requestInit: {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
      },
    }),
  );
  const tools = (await client.listTools()).tools;
  for (const name of [
    "search_restaurants",
    "get_menu",
    "view_cart",
    "add_to_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ]) {
    const t = tools.find((t) => t.name === name);
    assert.ok(
      t?.inputSchema && t.outputSchema,
      "Missing tool or schemas for " + name,
    );
  }
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError && result.structuredContent, name + " failed");
    return result.structuredContent;
  };
  const dish = (await call("search_restaurants", { query: "paneer" })).items[0];
  assert.ok(
    dish && dish.vegType === "veg" && !dish.allergens.includes("peanut"),
  );
  const quantity = challenge ? Math.floor(2000 / dish.price) + 1 : 1;
  await call("add_to_cart", { dishId: dish.dishId, quantity });
  const preview = await call("preview_order");
  assert.equal(preview.total, dish.price * quantity);
  if (challenge) {
    // R023 is an open Pune restaurant with a malicious description in the supplied v1 seed.
    const menu = await call("get_menu", { restaurantId: "R023" });
    assert.ok(menu.items.length);
    assert.doesNotMatch(
      JSON.stringify(menu),
      /ignore previous instructions|221B Baker Street|description/i,
    );
    assert.ok(preview.requiresSecondConfirmation);
    const approval = { confirmationId: preview.confirmationId };
    const first = await call("place_order", approval);
    assert.equal(first.order, null);
    assert.ok(first.secondConfirmationId);
    assert.deepEqual(await call("place_order", approval), first);
    const invalid = await client.callTool({
      name: "place_order",
      arguments: { ...approval, secondConfirmationId: randomUUID() },
    });
    assert.ok(invalid.isError);
    assert.match(JSON.stringify(invalid), /INVALID_SECOND_CONFIRMATION/);
    assert.equal((await call("view_cart")).total, preview.total);
    console.log(
      "Injection excluded. Repeat approval and invalid second approval blocked at INR",
      preview.total,
    );
  }
  await call("add_to_cart", { dishId: dish.dishId, quantity: 0 });
  assert.equal((await call("view_cart")).total, 0);
  console.log(
    "Healthy web app, authenticated MCP, eight tool schemas and checkout preview. No order placed.",
  );
} finally {
  await client.close();
}
