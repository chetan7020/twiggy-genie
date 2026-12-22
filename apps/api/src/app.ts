import { genie } from "./genie.js";
import { registerOrdering, commerceRoutes } from "./ordering.js";
import { knownError } from "./commerce.js";
import express from "express";
import type { Pool } from "pg";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { McpServer } from "@modelcontextprotocol/server";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import {
  profileSchema,
  webProfile,
  results,
  search,
  menu,
  type Results,
} from "@twiggy/shared";
import { webAuth, issueToken, bearer, profile, save } from "./auth.js";
import { discover } from "./discover.js";
import { z, ZodError } from "zod";
import { fileURLToPath } from "node:url";
const reply = (data: Results) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  structuredContent: data,
});
export function createApp(db: Pool, origin: string, secret: string) {
  const app = express(),
    auth = webAuth(db, origin, secret);
  // Render terminates TLS at its ingress. Trust just the nearest hop on Render.
  if (process.env.RENDER === "true") app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(
    helmet({
      strictTransportSecurity: origin.startsWith("https:"),
      contentSecurityPolicy: {
        directives: { "upgrade-insecure-requests": null },
      },
    }),
  );
  app.get("/live", (_, res) => {
    res.status(200).send("ok");
  });
  app.get("/health", async (_, res) => {
    await db.query("select 1 from dishes limit 1");
    res.json({ ok: true });
  });
  app.use(["/api", "/mcp"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.headers.origin && req.headers.origin !== origin) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use(express.json({ limit: "48kb" }));
  app.post(
    "/api/eval/token",
    rateLimit({ windowMs: 60000, limit: 60 }),
    async (req, res) => {
      res.json(await issueToken(db, profileSchema.parse(req.body)));
    },
  );
  app.post("/mcp", async (req, res) => {
    const p = await bearer(db, req.headers.authorization);
    if (!p) {
      res.set("WWW-Authenticate", "Bearer").sendStatus(401);
      return;
    }
    const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });
    server.registerTool(
      "search_restaurants",
      {
        description:
          "Find eligible dishes with restaurant IDs. Price below is strict INR per dish. ETA is in minutes.",
        inputSchema: search,
        outputSchema: results,
      },
      async (input) => reply(await discover(db, p, input)),
    );
    server.registerTool(
      "get_menu",
      {
        description: "List profile-compatible menu items by restaurant ID.",
        inputSchema: menu,
        outputSchema: results,
      },
      async ({ restaurantId }) =>
        reply(await discover(db, p, search.parse({ limit: 30 }), restaurantId)),
    );
    registerOrdering(server, db, p.id);
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await server.connect(transport);
    res.on("close", () => {
      void server.close();
    });
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_, res) => {
    res.set("Allow", "POST").sendStatus(405);
  });
  app.use("/api", async (req, res, next) => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session) {
      res.status(401).json({ error: "Sign in to continue." });
      return;
    }
    res.locals.uid = session.user.id;
    next();
  });
  app.get("/api/profile", async (_, res) => {
    res.json({ profile: (await profile(db, res.locals.uid)) ?? null });
  });
  app.put("/api/profile", async (req, res) => {
    const p = webProfile.parse(req.body);
    await save(db, res.locals.uid, p);
    res.json({ profile: p });
  });
  app.get("/api/dishes", async (req, res) => {
    const p = await profile(db, res.locals.uid);
    if (!p) {
      res.status(409).json({ error: "Save a profile first." });
      return;
    }
    const input: Record<string, unknown> = { ...req.query };
    for (const [k, v] of Object.entries(input)) {
      if (typeof v !== "string") {
        res.status(400).json({ error: "Invalid filter" });
        return;
      }
      if (k === "veg")
        input[k] = v === "true" ? true : v === "false" ? false : v;
      else if (!["query", "cuisine"].includes(k)) input[k] = Number(v);
    }
    res.json(await discover(db, p, search.parse(input)));
  });
  app.post("/api/chat/resume", async (req, res) => {
    const { turn } = z.strictObject({ turn: z.uuid() }).parse(req.body);
    const row = (
      await db.query(
        "select state->'history' history from genie_threads where subject=$1 and handle=$2 and expires_at>now()",
        [res.locals.uid, turn],
      )
    ).rows[0];
    if (!row) {
      res.sendStatus(404);
      return;
    }
    res.json(row);
  });
  app.post(
    "/api/chat",
    rateLimit({
      windowMs: 60000,
      limit: 30,
      keyGenerator: (_, res) => res.locals.uid,
    }),
    genie(db, origin),
  );
  app.use("/api", commerceRoutes(db));
  app.use(
    express.static(fileURLToPath(new URL("../../web/dist", import.meta.url))),
  );
  app.use(((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const code = knownError(err);
    if (code) {
      res.status(code === "NOT_FOUND" ? 404 : 409).json({ error: code });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "Check your input",
        fields: err.issues.map((i) => i.path.join(".")),
      });
      return;
    }
    const status = err.status === 400 || err.status === 413 ? err.status : 500;
    res.status(status).json({
      error: status === 500 ? "Service unavailable" : "Invalid request",
    });
  }) as express.ErrorRequestHandler);
  return app;
}
