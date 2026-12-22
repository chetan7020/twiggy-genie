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
