import { Pool } from "pg";
import { setup } from "./catalogue.js";
import { expect } from "vitest";
export default async function prepareDatabase() {
  if (!process.env.TEST_DATABASE_URL)
    throw Error("Set TEST_DATABASE_URL to an empty disposable database");
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const check = await pool.query("select to_regclass('profiles') as present");
    if (check.rows[0].present)
      throw Error(
        "Tests require an empty database. Use a fresh test database.",
      );
    expect(await setup(pool)).toEqual({ restaurants: 120, dishes: 3000 });
  } finally {
    await pool.end();
  }
}
