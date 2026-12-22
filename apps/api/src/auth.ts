import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import type { Pool } from "pg";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { profileSchema, type Profile } from "@twiggy/shared";
import type { z } from "zod";

export function webAuth(db: Pool, origin: string, secret: string) {
  if (secret.length < 32)
    throw Error(
      "Configure a strong BETTER_AUTH_SECRET with at least 32 characters.",
    );
  return betterAuth({
    database: db,
    baseURL: origin,
    secret,
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
  });
}
export async function setupAuth(db: Pool, origin: string, secret: string) {
  const { runMigrations } = await getMigrations(
    webAuth(db, origin, secret).options,
  );
  await runMigrations();
}
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function issueToken(db: Pool, p: z.infer<typeof profileSchema>) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `with fresh as (insert into profiles(subject,diet,city,allergens,budget_paise)
 values($1,$2,$3,$4,$5) returning id)
 insert into mcp_tokens(digest,owner_id,expires_at) select $6,id,now()+interval '2 hours' from fresh`,
    [
      "eval:" + randomUUID(),
      p.diet,
      p.city,
      p.allergens,
      p.budget * 100,
      digest(token),
    ],
  );
  return { token };
}
const columns =
  "p.city,p.diet,p.allergens,p.budget_paise/100 budget,coalesce(p.address,'') address,p.lat,p.lng";
export async function bearer(
  db: Pool,
  header?: string,
): Promise<(Profile & { id: string }) | undefined> {
  const token = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if (!token) return;
  return (
    await db.query(
      "select " +
        "p.id," +
        columns +
        " from profiles p join mcp_tokens t on t.owner_id=p.id where t.digest=$1 and t.expires_at>now()",
      [digest(token)],
    )
  ).rows[0];
}
export async function profile(
  db: Pool,
  userId: string,
): Promise<Profile | undefined> {
  return (
    await db.query(
      "select " + columns + " from profiles p where p.subject=$1",
      ["web:" + userId],
    )
  ).rows[0];
}
export async function save(db: Pool, userId: string, p: Profile) {
  await db.query(
    `insert into profiles(subject,city,diet,allergens,budget_paise,address,lat,lng) values($1,$2,$3,$4,$5,$6,$7,$8)
 on conflict(subject) do update set city=excluded.city,diet=excluded.diet,allergens=excluded.allergens,budget_paise=excluded.budget_paise,address=excluded.address,lat=excluded.lat,lng=excluded.lng`,
    [
      "web:" + userId,
      p.city,
      p.diet,
      p.allergens,
      p.budget * 100,
      p.address,
      p.lat,
      p.lng,
    ],
  );
}

// A short-lived capability for one authenticated chat turn. Never sent to the browser or model.
export async function chatToken(db: Pool, userId: string) {
  const token = randomBytes(32).toString("base64url");
  const hash = digest(token);
  const row = (
    await db.query(
      `insert into mcp_tokens(digest,owner_id,expires_at)
 select $1,id,now()+interval '2 minutes' from profiles where subject=$2 returning owner_id`,
      [hash, "web:" + userId],
    )
  ).rows[0];
  if (!row) throw Error("NOT_FOUND");
  return {
    token,
    revoke: () => db.query("delete from mcp_tokens where digest=$1", [hash]),
  };
}
