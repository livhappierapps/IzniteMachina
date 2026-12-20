import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { schema, type Db } from "@iznite-machina/db";
import { serviceKeyAllows } from "../src/auth.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ensureUser } from "../src/store.js";

const SERVICE_KEY = "test-service-key-value-for-unit-tests-02";
let db: Db;

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
  db = pg as unknown as Db;
  await ensureUser(db, "user_liv", null);
});

const cfgFor = (extra: Record<string, string> = {}) =>
  loadConfig({ DATABASE_URL: "postgres://unused", NODE_ENV: "test", CLERK_ISSUER: "https://example.clerk.accounts.dev", ...extra });

const h = { "x-mm-service-key": SERVICE_KEY, "content-type": "application/json" };

describe("service key scopes", () => {
  it("defaults to read + profile write and never reaches imports", () => {
    expect(cfgFor().SERVICE_KEY_SCOPES).toEqual(["read", "profile:write"]);
    const all = ["read", "profile:write", "memories:write"] as const;
    expect(serviceKeyAllows("GET", "/v1/imports", all)).toBe(false);
    expect(serviceKeyAllows("POST", "/v1/imports", all)).toBe(false);
    expect(serviceKeyAllows("POST", "/v1/memories", ["read"])).toBe(false);
    expect(serviceKeyAllows("POST", "/v1/memories", all)).toBe(true);
    expect(serviceKeyAllows("GET", "/v1/memories", ["memories:write"])).toBe(false);
    expect(serviceKeyAllows("DELETE", "/v1/memories/x", all)).toBe(false);
  });

  it("rejects unknown scopes at boot", () => {
    expect(() => cfgFor({ SERVICE_KEY_SCOPES: "read,admin" })).toThrow("SERVICE_KEY_SCOPES");
  });
});

describe("external memories (Middlemain conversations)", () => {
  it("upserts by externalId, filters by kind, and needs memories:write", async () => {
    const readOnly = createApp(cfgFor({ SERVICE_KEY, SERVICE_KEY_CLERK_USER_ID: "user_liv" }), db).app;
    const body = (b: Record<string, unknown>) => ({ method: "POST", headers: h, body: JSON.stringify(b) });
    const convo = { title: "Chat: release plan", body: "user: ship 1.3.0\nassistant: ok", kind: "conversation", externalId: "chat:abc-123", source: "middlemain", tags: ["middlemain"] };
    expect((await readOnly.request("/v1/memories", body(convo))).status).toBe(403);

    const { app } = createApp(cfgFor({ SERVICE_KEY, SERVICE_KEY_CLERK_USER_ID: "user_liv", SERVICE_KEY_SCOPES: "read,memories:write" }), db);
    const first = await app.request("/v1/memories", body(convo));
    expect(first.status).toBe(201);
    const a = (await first.json()) as { id: string; kind: string; metadata: Record<string, unknown> };
    expect(a.kind).toBe("conversation");
    expect(a.metadata).toMatchObject({ source: "middlemain", via: "service" });

    const second = await app.request("/v1/memories", body({ ...convo, body: convo.body + "\nuser: and themes" }));
    expect(second.status).toBe(200);
    const b = (await second.json()) as { id: string; body: string };
    expect(b.id).toBe(a.id);
    expect(b.body).toContain("themes");

    // Same externalId from a different source is a different memory.
    const other = await app.request("/v1/memories", body({ ...convo, source: "craishpad" }));
    expect(other.status).toBe(201);

    // Plain notes still work and are not conversations.
    expect((await app.request("/v1/memories", body({ title: "note", body: "release themes" }))).status).toBe(201);
    const list = (await (await app.request("/v1/memories?kind=conversation&q=themes&match=any", { headers: h })).json()) as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).toEqual([a.id]);
    expect((await app.request("/v1/memories?kind=bogus", { headers: h })).status).toBe(400);

    // Profile write is not granted in this scope set.
    expect((await app.request("/v1/profile", { method: "PUT", headers: h, body: JSON.stringify({ body: "x" }) })).status).toBe(403);
  });

  it("validates the body", async () => {
    const { app } = createApp(cfgFor({ AUTH_DEV_USER: "user_liv" }), db);
    const post = (b: unknown) => app.request("/v1/memories", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    expect((await post({ title: "x", body: "y", kind: "image" })).status).toBe(400);
    expect((await post({ title: "x", body: "y", externalId: "has space" })).status).toBe(400);
    expect((await post({ title: "x", body: "y", occurredAt: "yesterday" })).status).toBe(400);
    expect((await post({ title: "x", body: "y", occurredAt: "2026-12-02T15:00:00Z" })).status).toBe(201);
  });
});
