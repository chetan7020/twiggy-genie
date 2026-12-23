import { Router } from "express";
import { z } from "zod";
import type { Pool } from "pg";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  cartResult,
  editCart,
  previewResult,
  orderInput,
  orderResult,
  placeInput,
  placementResult,
  menu,
  search,
} from "@twiggy/shared";
import { edit, view, review, submit, track, knownError } from "./commerce.js";
import { profile } from "./auth.js";
import { discover } from "./discover.js";
import { shareCart, closeGroup, groupMenu, contribute } from "./groups.js";

async function safe(fn: () => Promise<Record<string, unknown>>) {
  try {
    const data = await fn();
    return {
      content: [{ type: "text" as const, text: JSON.stringify(data) }],
      structuredContent: data,
    };
  } catch (e) {
    return {
      isError: true,
      content: [
        { type: "text" as const, text: knownError(e) ?? "Service unavailable" },
      ],
    };
  }
}
export function registerOrdering(server: McpServer, db: Pool, owner: string) {
  server.registerTool(
    "view_cart",
    {
      description: "Read current cart and version. All prices are INR.",
      inputSchema: z.strictObject({}),
      outputSchema: cartResult,
    },
    () => safe(() => view(db, owner)),
  );
  server.registerTool(
    "add_to_cart",
    {
      description:
        "Set the absolute quantity of a dish in the current single-restaurant cart. Use zero to remove. For swaps pass replaceDishId with the new dishId and positive quantity in one call. Supply version from view_cart to prevent stale edits.",
      inputSchema: editCart,
      outputSchema: cartResult,
    },
    (input) => safe(() => edit(db, owner, input)),
  );
  server.registerTool(
    "preview_order",
    {
      description:
        "Show the returned items and total to the user and wait for explicit approval. Confirmation expires in five minutes.",
      inputSchema: z.strictObject({}),
      outputSchema: previewResult,
    },
    () => safe(() => review(db, owner)),
  );
  server.registerTool(
    "place_order",
    {
      description:
        "Only after explicit user approval, submit confirmationId from preview_order. If order is null, ask again and use both IDs only after a second yes.",
      inputSchema: placeInput,
      outputSchema: placementResult,
    },
    (input) => safe(() => submit(db, owner, input)),
  );
  server.registerTool(
    "track_order",
    {
      description: "Read order status and cancellation availability.",
      inputSchema: orderInput,
      outputSchema: orderResult,
    },
    ({ orderId }) => safe(() => track(db, owner, orderId)),
  );
  server.registerTool(
    "cancel_order",
    {
      description: "Cancel a requested order before preparation starts.",
      inputSchema: orderInput,
      outputSchema: orderResult,
    },
    ({ orderId }) => safe(() => track(db, owner, orderId, true)),
  );
}
export function commerceRoutes(db: Pool) {
  const router = Router();
  router.use(async (req, res, next) => {
    const p = (
      await db.query("select id from profiles where subject=$1", [
        "web:" + res.locals.uid,
      ])
    ).rows[0];
    if (!p) {
      res.status(409).json({ error: "Save a profile first." });
      return;
    }
    res.locals.owner = p.id;
    next();
  });
  router.get("/restaurants/:restaurantId/menu", async (req, res) => {
    const { restaurantId } = menu.parse(req.params);
    const p = await profile(db, res.locals.uid);
    if (!p) throw Error("NOT_FOUND");
    res.json(await discover(db, p, search.parse({ limit: 30 }), restaurantId));
  });
  router.post("/cart/share", async (_, res) => {
    res.json(await shareCart(db, res.locals.owner));
  });
  router.delete("/cart/share", async (_, res) => {
    res.json(await closeGroup(db, res.locals.owner));
  });
  const groupToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
  router.post("/groups/menu", async (req, res) => {
    const { token } = z.strictObject({ token: groupToken }).parse(req.body);
    res.json(await groupMenu(db, res.locals.owner, token));
  });
  router.post("/groups/add", async (req, res) => {
    const { token, dishId, version } = z
      .strictObject({
        token: groupToken,
        dishId: editCart.shape.dishId,
        version: z.int().nonnegative(),
      })
      .parse(req.body);
    res.json(await contribute(db, res.locals.owner, token, dishId, version));
  });
  router.get("/cart", async (_, res) => {
    res.json(await view(db, res.locals.owner));
  });
  router.put("/cart/items/:dishId", async (req, res) => {
    const body = editCart.omit({ dishId: true }).parse(req.body);
    res.json(
      await edit(
        db,
        res.locals.owner,
        editCart.parse({ ...body, dishId: req.params.dishId }),
      ),
    );
  });
  router.post("/previews", async (_, res) => {
    res.json(await review(db, res.locals.owner));
  });
  router.post("/orders", async (req, res) => {
    res.json(await submit(db, res.locals.owner, placeInput.parse(req.body)));
  });
  router.get("/orders", async (_, res) => {
    const owner = res.locals.owner;
    const rows = await db.query(
      "select id from orders where owner_id=$1 order by placed_at desc limit 5",
      [owner],
    );
    res.json(
      await Promise.all(rows.rows.map((row) => track(db, owner, row.id))),
    );
  });
  router.get("/orders/:orderId/events", async (req, res) => {
    const { orderId } = orderInput.parse(req.params);
    const owner = res.locals.owner;
    let order = await track(db, owner, orderId);
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    });
    let timer: ReturnType<typeof setTimeout>;
    res.on("close", () => clearTimeout(timer));
    const publish = () => {
      if (res.destroyed) return;
      res.write("data: " + JSON.stringify(order) + "\n\n");
      if (["DELIVERED", "CANCELLED"].includes(order.status)) return res.end();
      timer = setTimeout(async () => {
        try {
          order = await track(db, owner, orderId);
          publish();
        } catch {
          res.end();
        }
      }, 5000);
    };
    publish();
  });
  router.get("/orders/:orderId", async (req, res) => {
    res.json(
      await track(db, res.locals.owner, orderInput.parse(req.params).orderId),
    );
  });
  router.post("/orders/:orderId/cancel", async (req, res) => {
    res.json(
      await track(
        db,
        res.locals.owner,
        orderInput.parse(req.params).orderId,
        true,
      ),
    );
  });
  return router;
}
