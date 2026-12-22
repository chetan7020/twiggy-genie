import { Pool } from "pg";
import { setup } from "../../../packages/db/src/catalogue.js";
import { setupAuth } from "./auth.js";
if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET)
  throw Error("Set DATABASE_URL and BETTER_AUTH_SECRET first");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  console.log("Inserted", await setup(pool));
  await setupAuth(
    pool,
    process.env.APP_ORIGIN ?? "http://localhost:3000",
    process.env.BETTER_AUTH_SECRET,
  );
  console.log("Auth schema ready");
} finally {
  await pool.end();
}
