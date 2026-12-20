import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Db } from "@iznite-machina/db";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

// A DB that fails loudly if touched: these tests must not reach Postgres.
const noDb = new Proxy({}, { get: () => { throw new Error("db touched"); } }) as unknown as Db;

describe("api", () => {
  const cfg = loadConfig({ DATABASE_URL: "postgres://unused", NODE_ENV: "test", CLERK_ISSUER: "https://example.clerk.accounts.dev" });

  it("serves health without auth", async () => {
    const { app } = createApp(cfg, noDb);
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("rejects requests with no or bad tokens before touching the DB", async () => {
    const { app } = createApp(cfg, noDb);
    expect((await app.request("/v1/memories")).status).toBe(401);
    expect((await app.request("/v1/memories", { headers: { authorization: "Bearer not-a-jwt" } })).status).toBe(401);
  });

  it("requires CLERK_ISSUER in production and never echoes values", () => {
    expect(() => loadConfig({ DATABASE_URL: "postgres://secret-value", NODE_ENV: "production" })).toThrow("CLERK_ISSUER");
    try {
      loadConfig({});
    } catch (e) {
      expect(String(e)).toContain("DATABASE_URL");
    }
  });

  it("ignores AUTH_DEV_USER in production", async () => {
    const prod = loadConfig({ DATABASE_URL: "postgres://unused", NODE_ENV: "production", CLERK_ISSUER: "https://example.clerk.accounts.dev", AUTH_DEV_USER: "dev" });
    const { app } = createApp(prod, noDb);
    expect((await app.request("/v1/me")).status).toBe(401);
  });
});

describe("config: hashed service key + blank env fields", () => {
  const base = { DATABASE_URL: "postgres://unused", NODE_ENV: "production" };
  const key = "test-service-key-value-for-unit-tests-01";
  const sha = createHash("sha256").update(key).digest("hex");

  it("treats blank optional fields as unset", () => {
    const cfg = loadConfig({ ...base, CLERK_ISSUER: "https://example.clerk.accounts.dev", CLERK_AUTHORIZED_PARTIES: "", SERVICE_KEY: "" });
    expect(cfg.CLERK_AUTHORIZED_PARTIES).toBeUndefined();
    expect(cfg.SERVICE_KEY).toBeUndefined();
  });

  it("rejects a malformed SERVICE_KEY_SHA256", () => {
    expect(() => loadConfig({ ...base, CLERK_ISSUER: "https://example.clerk.accounts.dev", SERVICE_KEY_SHA256: "abc" })).toThrow("SERVICE_KEY_SHA256");
  });

  it("boots without CLERK_ISSUER only when a service key is configured, and fails closed for Bearer", async () => {
    expect(() => loadConfig({ ...base, CLERK_ISSUER: "" })).toThrow("CLERK_ISSUER");
    const cfg = loadConfig({ ...base, CLERK_ISSUER: "", SERVICE_KEY_SHA256: sha, SERVICE_KEY_CLERK_USER_ID: "user_x" });
    const { app } = createApp(cfg, noDb);
    expect((await app.request("/v1/me", { headers: { authorization: "Bearer anything" } })).status).toBe(401);
    expect((await app.request("/v1/me", { headers: { "x-mm-service-key": "wrong-key-wrong-key-wrong-key-wrong" } })).status).toBe(401);
    expect((await app.request("/v1/memories")).status).toBe(401);
  });
});
