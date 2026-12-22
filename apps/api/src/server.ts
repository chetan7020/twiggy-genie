import { expireThreads } from "./memory.js";
import { modelSettings } from "./model.js";
const settings = modelSettings();
console.log(
  "Genie",
  settings.route,
  settings.route === "Local demo" ? "" : settings.model,
);
if (process.env.LANGSMITH_TRACING === "true") {
  if (!process.env.LANGSMITH_API_KEY)
    throw Error("Set LANGSMITH_API_KEY to enable tracing.");
  process.env.LANGSMITH_HIDE_INPUTS ??= "true";
  process.env.LANGSMITH_HIDE_OUTPUTS ??= "true";
}
import { tick } from "./commerce.js";
import { Pool } from "pg";
import { createApp } from "./app.js";
const {
  DATABASE_URL,
  BETTER_AUTH_SECRET,
  PORT = "3000",
  APP_ORIGIN = process.env.RENDER_EXTERNAL_URL || "http://localhost:3000",
} = process.env;
if (!DATABASE_URL || !BETTER_AUTH_SECRET)
  throw Error("Set DATABASE_URL and BETTER_AUTH_SECRET in .env");
const pool = new Pool({ connectionString: DATABASE_URL, max: 8 });
const server = createApp(pool, APP_ORIGIN, BETTER_AUTH_SECRET).listen(
  Number(PORT),
  () => console.log("Twiggy", APP_ORIGIN),
);
// Only poll while an order might be in progress. Reads also catch up overdue transitions.
let lastActivity = Date.now();
server.on("request", (req) => {
  if (req.url?.startsWith("/api/") || req.url?.startsWith("/mcp"))
    lastActivity = Date.now();
});
pool.on("error", () => console.error("Idle PostgreSQL connection lost"));
let running = false;
const timer = setInterval(async () => {
  if (running || Date.now() - lastActivity > 135000) return;
  running = true;
  try {
    await tick(pool);
    await expireThreads(pool);
  } catch {
    console.error("Order simulator tick failed");
  } finally {
    running = false;
  }
}, 5000);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    clearInterval(timer);
    server.close(() => void pool.end());
  });
