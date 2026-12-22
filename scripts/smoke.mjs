// Confirm discovery and a non-placing checkout on a running instance.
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
const auth = await get("/api/eval/token", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
    budget: 500,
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
  await call("add_to_cart", { dishId: dish.dishId });
  assert.equal((await call("preview_order")).total, dish.price);
  await call("add_to_cart", { dishId: dish.dishId, quantity: 0 });
  assert.equal((await call("view_cart")).total, 0);
  console.log(
    "Healthy web app, authenticated MCP, eight tool schemas and checkout preview. No order placed.",
  );
} finally {
  await client.close();
}
