import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { memories, schema, type Db } from "@iznite-machina/db";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ensureUser, searchTerms } from "../src/store.js";

const SERVICE_KEY = "test-service-key-value-for-unit-tests-01";
let db: Db;
let userId: string;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
  db = pg as unknown as Db;
  userId = (await ensureUser(db, "user_owner", null)).id;
  const day = 86_400_000;
  await db.insert(memories).values([
    { userId, title: "Hearing notice", body: "court hearing moved to the 14th", createdAt: new Date(Date.now() - 300 * day) },
    { userId, title: "Groceries", body: "court of appeals podcast, buy milk", createdAt: new Date(Date.now() - day) },
    { userId, title: "Random", body: "nothing relevant here", createdAt: new Date() },
  ]);
});

const cfgFor = (extra: Record<string, string> = {}) =>
  loadConfig({ DATABASE_URL: "postgres://unused", NODE_ENV: "test", CLERK_ISSUER: "https://example.clerk.accounts.dev", ...extra });

describe("match=any search, profile, service key", () => {
  it("splits terms", () => {
    expect(searchTerms("When is the COURT hearing? court!")).toEqual(["when", "is", "the", "court", "hearing"]);
  });

  it("ranks rows matching more terms first and keeps phrase mode unchanged", async () => {
    const { app } = createApp(cfgFor({ AUTH_DEV_USER: "user_owner" }), db);
    const any = (await (await app.request("/v1/memories?q=court%20hearing&match=any")).json()) as { items: { title: string }[] };
    expect(any.items.map((i) => i.title)).toEqual(["Hearing notice", "Groceries"]);
    const phrase = (await (await app.request("/v1/memories?q=court%20hearing")).json()) as { items: { title: string }[] };
    expect(phrase.items.map((i) => i.title)).toEqual(["Hearing notice"]);
  });

  it("upserts one profile row that never shows up in search or list", async () => {
    const { app } = createApp(cfgFor({ AUTH_DEV_USER: "user_owner" }), db);
    expect((await app.request("/v1/profile")).status).toBe(404);
    const put = (body: string) =>
      app.request("/v1/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ body, metadata: { v: 1 } }) });
    expect((await put("Profile court v1")).status).toBe(200);
    expect((await put("Profile court v2")).status).toBe(200);
    const got = (await (await app.request("/v1/profile")).json()) as { body: string; metadata: { v: number } };
    expect(got.body).toBe("Profile court v2");
    expect(got.metadata.v).toBe(1);
    const list = (await (await app.request("/v1/memories?q=court&match=any&limit=200")).json()) as { items: { title: string }[] };
    expect(list.items.some((i) => i.title === "Standing profile")).toBe(false);
    expect((await put("")).status).toBe(400);
  });

  it("service key: off unless configured, read-only + profile write, bearer wins", async () => {
    const off = createApp(cfgFor(), db).app;
    expect((await off.request("/v1/me", { headers: { "x-mm-service-key": SERVICE_KEY } })).status).toBe(401);

    const { app } = createApp(cfgFor({ SERVICE_KEY, SERVICE_KEY_CLERK_USER_ID: "user_owner" }), db);
    const h = { "x-mm-service-key": SERVICE_KEY, "content-type": "application/json" };
    expect((await app.request("/v1/me", { headers: { "x-mm-service-key": "wrong-key-wrong-key-wrong-key-wrong" } })).status).toBe(401);
    const me = await app.request("/v1/me", { headers: h });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: string }).id).toBe(userId);
    expect((await app.request("/v1/memories?q=court&match=any", { headers: h })).status).toBe(200);
    expect((await app.request("/v1/profile", { method: "PUT", headers: h, body: JSON.stringify({ body: "svc" }) })).status).toBe(200);
    expect((await app.request("/v1/memories", { method: "POST", headers: h, body: JSON.stringify({ title: "x", body: "y" }) })).status).toBe(403);
    expect((await app.request("/v1/imports", { headers: h })).status).toBe(403);
    // A (bad) bearer token is never downgraded to the service key.
    expect((await app.request("/v1/me", { headers: { ...h, authorization: "Bearer nope" } })).status).toBe(401);
  });

  it("service key: SERVICE_KEY_SHA256 accepts the matching key only", async () => {
    const sha = createHash("sha256").update(SERVICE_KEY).digest("hex");
    const { app } = createApp(cfgFor({ SERVICE_KEY_SHA256: sha.toUpperCase(), SERVICE_KEY_CLERK_USER_ID: "user_owner" }), db);
    expect((await app.request("/v1/me", { headers: { "x-mm-service-key": SERVICE_KEY } })).status).toBe(200);
    expect((await app.request("/v1/me", { headers: { "x-mm-service-key": sha } })).status).toBe(401);
    expect((await app.request("/v1/profile", { method: "PUT", headers: { "x-mm-service-key": SERVICE_KEY, "content-type": "application/json" }, body: JSON.stringify({ body: "x" }) })).status).toBe(200);
  });

  it("rejects short service keys at boot", () => {
    expect(() => cfgFor({ SERVICE_KEY: "short" })).toThrow("SERVICE_KEY");
  });
});
