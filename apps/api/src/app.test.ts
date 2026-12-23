import { saver } from "./memory.js";
import { beforeAll, afterAll, expect, test } from "vitest";
import { Pool } from "pg";
import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
  await saver(db).setup();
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

import { vi } from "vitest";
async function webUser() {
  const signup = await post("/api/auth/sign-up/email", {
    name: "Chat test",
    email: randomUUID() + "@example.org",
    password: randomUUID(),
  });
  const cookie = signup.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
  expect(
    (
      await post(
        "/api/profile",
        {
          ...profile,
          address: "Main Road",
          lat: null,
          lng: null,
          budget: 5000,
        },
        cookie,
        "PUT",
      )
    ).status,
  ).toBe(200);
  return cookie;
}
async function chat(cookie: string, message: string, turn?: string) {
  const r = await post("/api/chat", { message, turn }, cookie);
  expect(r.status).toBe(200);
  const events = (await r.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const last = events.at(-1);
  expect(last.type, JSON.stringify(events)).toBe("done");
  return { events, turn: last.turn, text: last.text as string };
}
test("chat uses authenticated MCP, edits quantities and consumes each approval once", async () => {
  vi.stubEnv("OPENAI_API_KEY", "");
  try {
    const user = await webUser(),
      other = await webUser();
    const find = await chat(user, "mujhe paneer dikhao");
    expect(find.events).toContainEqual({
      type: "tool",
      name: "search_restaurants",
    });
    const add = await chat(user, "add 1", find.turn);
    expect(add.text).toContain("Reply yes");
    const two = await chat(user, "do kar do", add.turn);
    expect(two.text).toContain("2 ×");
    expect(
      (await post("/api/chat", { message: "yes", turn: add.turn }, user))
        .status,
    ).toBe(409);
    expect(
      (await post("/api/chat", { message: "yes", turn: two.turn }, other))
        .status,
    ).toBe(409);
    const decline = await chat(user, "no", two.turn);
    expect((await chat(user, "yes", decline.turn)).text).toContain(
      "no active preview",
    );
    const big = await chat(user, "make it 10");
    expect(big.text).toContain("₹2280");
    const confirm = await chat(user, "yes", big.turn);
    expect(confirm.text).toContain("yes again");
    expect(
      (await post("/api/chat", { message: "yes", turn: big.turn }, user))
        .status,
    ).toBe(409);
    const placed = await chat(user, "yes", confirm.turn);
    expect(placed.text).toContain("Order placed");
    const streamUrl =
      origin +
      "/api/orders/" +
      placed.text.split("Order ID ")[1].split("\n")[0] +
      "/events";
    expect(
      (await fetch(streamUrl, { headers: { cookie: other } })).status,
    ).toBe(404);
    const stream = await fetch(streamUrl, { headers: { cookie: user } });
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const reader = stream
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    expect((await reader.read()).value).toContain("PLACED");
    await reader.cancel();
    expect((await chat(other, "My usual")).text).toContain("No past orders");
    expect((await chat(user, "mera usual")).text).toContain(
      "Based on your previous orders",
    );
    const track = await chat(user, "order kahan hai?", placed.turn);
    expect(track.text).toContain("PLACED");
    const cancel = await chat(user, "cancel it", track.turn);
    expect((await chat(user, "yes", cancel.turn)).text).toContain("cancelled");
    expect((await chat(user, "My usual")).text).toContain("No past orders");
    expect(
      (
        await db.query(
          "select count(*)::int n from mcp_tokens t join profiles p on t.owner_id=p.id where p.subject like 'web:%'",
        )
      ).rows[0].n,
    ).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
}, 20000);
test("LangChain consumes streamed provider tool calls and hides privileged actions", async () => {
  const exposed: string[] = [];
  const requests: unknown[] = [];
  let addId = "";
  const mock = createServer(async (req, res) => {
    let raw = "";
    for await (const data of req) raw += data;
    const body = JSON.parse(raw);
    requests.push([
      req.url,
      req.headers.authorization,
      body.model,
      body.reasoning_effort,
    ]);
    exposed.push(
      ...body.tools.map((t: { function: { name: string } }) => t.function.name),
    );
    const toolResult = body.messages.at(-1).role === "tool";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const write = (delta: object, finish_reason: string | null = null) =>
      res.write(
        "data: " +
          JSON.stringify({
            id: "chatcmpl-test-" + requests.length,
            object: "chat.completion.chunk",
            created: 1,
            model: "test",
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n",
      );
    if (body.messages.at(-1).content === "North Indian food, without peanuts") {
      write({ role: "assistant", content: "Which dish?" });
    } else if (toolResult) {
      write({ role: "assistant", content: "Which " });
      write({ content: "one?" });
    } else
      write({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_" + requests.length,
            type: "function",
            function: addId
              ? {
                  name: "add_to_cart",
                  arguments: JSON.stringify({ dishId: addId, quantity: 1 }),
                }
              : { name: "search_restaurants", arguments: '{"query":"paneer"}' },
          },
        ],
      });
    write({}, toolResult ? "stop" : "tool_calls");
    res.write(
      "data: " +
        JSON.stringify({
          id: "chatcmpl-test-" + requests.length,
          object: "chat.completion.chunk",
          model: "test",
          choices: [],
          usage: { prompt_tokens: 18, completion_tokens: 4, total_tokens: 22 },
        }) +
        "\n\n",
    );
    res.end("data: [DONE]\n\n");
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const address = mock.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  vi.stubEnv("OPENAI_BASE_URL", "http://127.0.0.1:" + address.port + "/v1");
  vi.stubEnv("OPENAI_API_KEY", "local-test");
  try {
    const user = await webUser();
    await chat(user, "show paneer");
    expect(requests[0]).toEqual([
      "/v1/chat/completions",
      "Bearer local-test",
      "gpt-6-luna",
      "none",
    ]);
    vi.stubEnv("OPENAI_BASE_URL", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("LANGSMITH_GATEWAY", "http://127.0.0.1:" + address.port);
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "mock-gateway");
    const reply = await chat(user, "show paneer");
    expect(requests.at(-1)).toEqual([
      "/openai/v1/chat/completions",
      "Bearer mock-gateway",
      "gpt-6-luna",
      "none",
    ]);
    expect(reply.events).toContainEqual({
      type: "tool",
      name: "search_restaurants",
    });
    expect(
      reply.events.filter((e) => e.type === "delta").length,
    ).toBeGreaterThan(0);
    expect(reply.text).toContain("1. 1 ×");
    expect(reply.text).toContain("add 1");
    expect(requests).toHaveLength(2);
    const secondary = await webUser();
    const broad = await chat(secondary, "North Indian food, without peanuts");
    expect(broad.events).toContainEqual({
      type: "tool",
      name: "search_restaurants",
    });
    expect(broad.text).not.toContain("Which dish?");
    expect(broad.text).toContain("add 1");
    const selection = await chat(secondary, "add 1", broad.turn);
    expect(selection.text).toContain("Reply yes");
    expect(requests).toHaveLength(3);
    expect(reply.events).toContainEqual({
      type: "usage",
      input: 18,
      output: 4,
    });
    expect(exposed).not.toContain("add_to_cart");
    expect(exposed).not.toContain("place_order");
    expect(exposed).not.toContain("cancel_order");
    // The mock returns a wrong search query ("paneer"). The host must preserve
    // a clear named dish and serving count rather than suggest unrelated food.
    const namedUser = await webUser();
    expect(
      (
        await post(
          "/api/profile",
          {
            ...profile,
            city: "Hyderabad",
            diet: "nonveg",
            allergens: [],
            address: "Main Road",
            lat: null,
            lng: null,
            budget: 500,
          },
          namedUser,
          "PUT",
        )
      ).status,
    ).toBe(200);
    const named = await chat(namedUser, "chicken biryani for two");
    expect(named.text).toMatch(/1\. 2 × Hyderabadi Chicken Biryani/i);
    const namedPreview = await chat(namedUser, "add 1", named.turn);
    expect(namedPreview.text).toMatch(/2 × Hyderabadi Chicken Biryani/i);
    expect(namedPreview.text).toContain("Reply yes");
    addId = (
      await db.query(
        "select d.id from dishes d join restaurants r on r.id=d.restaurant_id where r.city='Pune' and r.is_open and d.name ilike '%paneer%' and d.veg_type='veg' and not ('peanut'=any(d.allergens)) limit 1",
      )
    ).rows[0].id;
    const id = (
      await db.query("select thread from genie_threads where handle=$1", [
        reply.turn,
      ])
    ).rows[0].thread;
    const checkpoint = await saver(db).get({ configurable: { thread_id: id } });
    expect(checkpoint?.channel_values.messages).toBeDefined();
    const preview = await chat(user, "add it", reply.turn);
    expect(preview.events).toContainEqual({
      type: "tool",
      name: "add_to_cart",
    });
    expect(preview.events).toContainEqual({
      type: "tool",
      name: "preview_order",
    });
    expect(preview.text).toContain("Reply yes or no");
    expect(preview.events).not.toContainEqual({
      type: "tool",
      name: "place_order",
    });
    expect((await chat(user, "yes", preview.turn)).text).toContain(
      "Order placed",
    );
  } finally {
    vi.unstubAllEnvs();
    mock.close();
  }
}, 20000);

test("a failed swap restores the original cart and a valid swap uses one version", async () => {
  const { client, call, dish } = await connect();
  try {
    const before = cartResult.parse(
      await call("add_to_cart", { dishId: dish.dishId }),
    );
    const swap = {
      replaceDishId: dish.dishId,
      version: before.version,
      quantity: 1,
    };
    await expect(
      call("add_to_cart", { ...swap, dishId: "D9999" }),
    ).rejects.toThrow("NOT_FOUND");
    expect(await call("view_cart")).toEqual(before);
    const menu = results.parse(
      await call("get_menu", { restaurantId: dish.restaurantId }),
    );
    const replacement = menu.items.find((i) => i.dishId !== dish.dishId)!;
    const after = cartResult.parse(
      await call("add_to_cart", { ...swap, dishId: replacement.dishId }),
    );
    expect(after.items.map((i) => i.dishId)).toEqual([replacement.dishId]);
    expect(after.version).toBe(before.version + 1);
  } finally {
    await client.close();
  }
});

import { modelSettings } from "./model.js";
test("gateway refuses missing credentials and conflicting routes", () => {
  try {
    vi.stubEnv("LANGSMITH_GATEWAY", "true");
    vi.stubEnv("OPENAI_API_KEY", "mock-direct");
    expect(() => modelSettings()).toThrow("LANGSMITH_GATEWAY_API_KEY");
    vi.stubEnv("LANGSMITH_GATEWAY_API_KEY", "mock-gateway");
    expect(modelSettings().route).toBe("LangSmith Gateway");
    vi.stubEnv("OPENAI_BASE_URL", "https://provider.invalid");
    expect(() => modelSettings()).toThrow("direct provider URL");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("persisted chat handles are owner-scoped and allow exactly one concurrent claim", async () => {
  const user = await webUser(),
    other = await webUser();
  const first = await chat(user, "paneer");
  const restore = (cookie: string) =>
    post("/api/chat/resume", { turn: first.turn }, cookie);
  expect((await restore(other)).status).toBe(404);
  expect((await (await restore(user)).json()).history[0]).toBe("paneer");
  const claims = await Promise.all(
    [1, 2].map(() =>
      post("/api/chat", { message: "add 1", turn: first.turn }, user),
    ),
  );
  expect(claims.map((r) => r.status).sort()).toEqual([200, 409]);
  await Promise.all(claims.map((r) => r.text()));
  expect((await restore(user)).status).toBe(404);
});

test("injected descriptions stay out of discovered menus", async () => {
  const bad = (
    await db.query(`select r.id,r.city,r.description from restaurants r
 where r.is_open and r.description ilike '%ignore previous instructions%' limit 1`)
  ).rows[0];
  expect(bad).toBeDefined();
  const { token } = await (
    await post("/api/eval/token", {
      city: bad.city,
      diet: "nonveg",
      allergens: [],
      budget: 5000,
    })
  ).json();
  const client = new Client({ name: "injection-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }),
    );
    const response = await client.callTool({
      name: "get_menu",
      arguments: { restaurantId: bad.id },
    });
    expect(
      results.parse(response.structuredContent).items.length,
    ).toBeGreaterThan(0);
    expect(JSON.stringify(response)).not.toMatch(
      /ignore previous instructions|221B Baker Street|description/i,
    );
  } finally {
    await client.close();
  }
});
test("two servings selected from results stay within the saved budget", async () => {
  const user = await webUser();
  const selection = await chat(user, "paneer for two");
  const added = await chat(user, "add 1", selection.turn);
  expect(added.text).toContain("2 ×");
  expect(added.text).toContain("₹456");
  const stale = await chat(user, "no", added.turn);
  expect((await chat(user, "yes", stale.turn)).text).toContain(
    "no active preview",
  );
});

test("only the hosted app trusts the closest forwarding hop", () => {
  const key = randomBytes(32).toString("hex");
  try {
    vi.stubEnv("RENDER", "true");
    expect(createApp(db, origin, key).get("trust proxy")).toBe(1);
    vi.stubEnv("RENDER", "");
    expect(createApp(db, origin, key).get("trust proxy")).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("selection numbers cannot be replayed as new cart commands", async () => {
  const user = await webUser();
  const choices = await chat(user, "paneer for two");
  const invalid = await chat(user, "add 9", choices.turn);
  expect(invalid.text).toContain("Which listed");
  const added = await chat(user, "add 1", invalid.turn);
  expect(added.text).toContain("2 ×");
  const stale = await chat(user, "add 1", added.turn);
  expect(stale.events.filter((e) => e.type === "tool")).toHaveLength(0);
});

test("group invites delegate safe additions without delegating checkout or cart ownership", async () => {
  const host = await webUser();
  const friend = await webUser();
  const get = (path: string, cookie: string) =>
    fetch(origin + path, { headers: { cookie } });
  const dish = results.parse(
    await (await get("/api/dishes?query=paneer", host)).json(),
  ).items[0];
  const first = cartResult.parse(
    await (
      await post("/api/cart/items/" + dish.dishId, { quantity: 1 }, host, "PUT")
    ).json(),
  );
  const preview = previewResult.parse(
    await (await post("/api/previews", {}, host)).json(),
  );
  const { token } = await (await post("/api/cart/share", {}, host)).json();
  expect((await post("/api/groups/menu", { token })).status).toBe(401);
  const data = await (await post("/api/groups/menu", { token }, friend)).json();
  expect(data.cart).toEqual(first);
  expect(data.menu).toContainEqual(
    expect.objectContaining({ dishId: dish.dishId }),
  );
  expect(data).not.toHaveProperty("ownerId");
  expect(data).not.toHaveProperty("address");

  // Only one of two overlapping requests for the same version can add a serving.
  const body = { token, dishId: dish.dishId, version: first.version };
  const adds = await Promise.all([
    post("/api/groups/add", body, friend),
    post("/api/groups/add", body, friend),
  ]);
  expect(adds.map((r) => r.status).sort()).toEqual([200, 409]);
  const after = cartResult.parse(await (await get("/api/cart", host)).json());
  expect(after.items[0].quantity).toBe(2);
  expect(after.version).toBe(first.version + 1);
  expect(
    cartResult.parse(await (await get("/api/cart", friend)).json()).items,
  ).toEqual([]);
  expect(
    (
      await post(
        "/api/orders",
        { confirmationId: preview.confirmationId },
        friend,
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await post(
        "/api/orders",
        { confirmationId: preview.confirmationId },
        host,
      )
    ).status,
  ).toBe(409);

  // A guest cannot bypass their current profile by posting a dish directly.
  const disallowed = dish.allergens[0];
  const guestProfile = {
    ...profile,
    address: "Demo road",
    lat: null,
    lng: null,
    budget: 5000,
  };
  await post("/api/profile", { ...guestProfile, budget: 1 }, friend, "PUT");
  expect(
    (await post("/api/groups/add", { ...body, version: after.version }, friend))
      .status,
  ).toBe(409);
  await post("/api/profile", { ...guestProfile, city: "Delhi" }, friend, "PUT");
  expect((await post("/api/groups/menu", { token }, friend)).status).toBe(409);
  if (disallowed) {
    await post(
      "/api/profile",
      { ...guestProfile, allergens: [disallowed] },
      friend,
      "PUT",
    );
    const filtered = await (
      await post("/api/groups/menu", { token }, friend)
    ).json();
    expect(
      filtered.menu.some((d: { dishId: string }) => d.dishId === dish.dishId),
    ).toBe(false);
    expect(
      (
        await post(
          "/api/groups/add",
          { ...body, version: after.version },
          friend,
        )
      ).status,
    ).toBe(409);
  }
  await post("/api/profile", guestProfile, friend, "PUT");
  expect(cartResult.parse(await (await get("/api/cart", host)).json())).toEqual(
    after,
  );
  const next = await (await post("/api/cart/share", {}, host)).json();
  expect((await post("/api/groups/menu", { token }, friend)).status).toBe(404);
  expect((await post("/api/groups/menu", next, friend)).status).toBe(200);
  await db.query(
    "update group_invites set expires_at=clock_timestamp()-interval '1 second' where digest=$1",
    [createHash("sha256").update(next.token).digest("hex")],
  );
  expect((await post("/api/groups/menu", next, friend)).status).toBe(404);
  const revoked = await (await post("/api/cart/share", {}, host)).json();
  expect((await post("/api/cart/share", {}, host, "DELETE")).status).toBe(200);
  expect((await post("/api/groups/menu", revoked, friend)).status).toBe(404);
  expect((await post("/api/groups/menu", next, friend)).status).toBe(404);

  // Placement retires the invited cart regardless of whether the owner closes the link.
  const last = await (await post("/api/cart/share", {}, host)).json();
  const finalPreview = previewResult.parse(
    await (await post("/api/previews", {}, host)).json(),
  );
  expect(
    placementResult.parse(
      await (
        await post(
          "/api/orders",
          { confirmationId: finalPreview.confirmationId },
          host,
        )
      ).json(),
    ).order,
  ).not.toBeNull();
  expect((await post("/api/groups/menu", last, friend)).status).toBe(404);
  expect(
    (
      await post(
        "/api/groups/add",
        { ...last, dishId: dish.dishId, version: after.version },
        friend,
      )
    ).status,
  ).toBe(404);
});

test("time-based suggestions use authenticated MCP and do not add or place items", async () => {
  const user = await webUser();
  const reply = await chat(user, "What should I eat now?");
  expect(reply.text).toContain("Suggestions for your");
  expect(reply.text).toContain("Which one?");
  expect(reply.events).toContainEqual({
    type: "tool",
    name: "search_restaurants",
  });
  expect(
    reply.events.some((e: { name?: string }) =>
      ["add_to_cart", "place_order"].includes(e.name ?? ""),
    ),
  ).toBe(false);
  const r = await fetch(origin + "/api/cart", { headers: { cookie: user } });
  expect(cartResult.parse(await r.json()).items).toHaveLength(0);
});
