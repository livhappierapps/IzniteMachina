import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Db } from "@iznite-machina/db";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { RateLimiter } from "../src/rate-limit.js";

// A DB that fails loudly if touched: these tests must be decided before any DB work.
const noDb = new Proxy({}, { get: () => { throw new Error("db touched"); } }) as unknown as Db;
const KEY = "test-service-key-value-for-unit-tests-01";
const base = {
  DATABASE_URL: "postgres://unused",
  NODE_ENV: "production",
  CLERK_ISSUER: "https://example.clerk.accounts.dev",
  SERVICE_KEY_SHA256: createHash("sha256").update(KEY).digest("hex"),
  SERVICE_KEY_CLERK_USER_ID: "user_owner",
};
const post = (body: string, headers: Record<string, string> = {}) => ({ method: "POST", body, headers: { "content-type": "application/json", ...headers } });

describe("body size caps", () => {
  const cfg = loadConfig({ ...base, MAX_JSON_BYTES: "2048", MAX_CHUNK_BYTES: "4096" });
  const { app } = createApp(cfg, noDb);

  it("413s an oversized JSON body before auth or the DB", async () => {
    const res = await app.request("/v1/memories", post("x".repeat(5000)));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
  });

  it("413s when Content-Length is absent but the stream is too big", async () => {
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("y".repeat(5000))); c.close(); } });
    const res = await app.request("/v1/memories", { method: "POST", body: stream, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
    expect(res.status).toBe(413);
  });

  it("lets a small body through to auth (401, not 413) and caps chunk PUTs on their own limit", async () => {
    expect((await app.request("/v1/memories", post("{}"))).status).toBe(401);
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await app.request(`/v1/imports/${id}/chunk?offset=0`, { method: "PUT", body: "z".repeat(3000) })).status).toBe(401); // under chunk cap
    expect((await app.request(`/v1/imports/${id}/chunk?offset=0`, { method: "PUT", body: "z".repeat(5000) })).status).toBe(413);
  });

  it("does not cap /healthz", async () => {
    expect((await app.request("/healthz")).status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("429s a client IP after repeated failed auth, with Retry-After, and never limits /healthz", async () => {
    const cfg = loadConfig({ ...base, RATE_LIMIT_AUTH_FAIL_MAX: "3" });
    const { app } = createApp(cfg, noDb);
    const h = { "cf-connecting-ip": "203.0.113.9" };
    for (let i = 0; i < 3; i++) expect((await app.request("/v1/memories", { headers: h })).status).toBe(401);
    const blocked = await app.request("/v1/memories", { headers: h });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(await blocked.json()).toEqual({ error: "rate_limited" });
    // Another IP is unaffected; health is exempt even for the blocked one.
    expect((await app.request("/v1/memories", { headers: { "cf-connecting-ip": "198.51.100.1" } })).status).toBe(401);
    for (let i = 0; i < 10; i++) expect((await app.request("/healthz", { headers: h })).status).toBe(200);
  });

  it("limits an authenticated identity (service key) to RATE_LIMIT_MAX per window, before the DB", async () => {
    const cfg = loadConfig({ ...base, RATE_LIMIT_MAX: "2" });
    const { app } = createApp(cfg, noDb);
    const key = { "x-mm-service-key": KEY };
    // Allowed GETs reach ensureUser, which hits the throwing DB (500); the identity is still counted.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await app.request("/v1/me", { headers: key })).status).toBe(500);
    expect((await app.request("/v1/me", { headers: key })).status).toBe(500);
    spy.mockRestore();
    const res = await app.request("/v1/me", { headers: key });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("RATE_LIMIT_MAX=0 disables the identity limit", async () => {
    const cfg = loadConfig({ ...base, RATE_LIMIT_MAX: "0", RATE_LIMIT_AUTH_FAIL_MAX: "0" });
    const { app } = createApp(cfg, noDb);
    for (let i = 0; i < 8; i++) expect((await app.request("/v1/memories", post("{}", { "x-mm-service-key": KEY }))).status).toBe(403); // scope 403, never 429
    for (let i = 0; i < 8; i++) expect((await app.request("/v1/memories")).status).toBe(401);
  });

  it("RateLimiter windows reset and stay bounded", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, 3, () => t);
    expect(rl.hit("a").ok).toBe(true);
    expect(rl.hit("a").ok).toBe(true);
    expect(rl.hit("a").ok).toBe(false);
    expect(rl.blocked("a").blocked).toBe(true);
    t = 1001;
    expect(rl.hit("a").ok).toBe(true);
    for (const k of ["b", "c", "d", "e", "f"]) rl.hit(k);
    expect(rl.hit("g").ok).toBe(true); // map capped, never throws
  });
});

describe("allowlist configuration", () => {
  it("parses ALLOWED_CLERK_USER_IDS and treats blank as unset", () => {
    expect(loadConfig({ ...base, ALLOWED_CLERK_USER_IDS: "" }).ALLOWED_CLERK_USER_IDS).toBeUndefined();
    expect(loadConfig({ ...base, ALLOWED_CLERK_USER_IDS: "user_a,user_b" }).ALLOWED_CLERK_USER_IDS).toBe("user_a,user_b");
  });

  it("has safe size defaults and rejects absurd values", () => {
    const c = loadConfig(base);
    expect(c.MAX_UPLOAD_BYTES).toBe(100 * 1024 ** 2);
    expect(c.MAX_CHUNK_BYTES).toBe(8 * 1024 ** 2);
    expect(c.MAX_JSON_BYTES).toBe(2 * 1024 ** 2);
    expect(() => loadConfig({ ...base, MAX_CHUNK_BYTES: "999999999999" })).toThrow("MAX_CHUNK_BYTES");
    expect(() => loadConfig({ ...base, MAX_UPLOAD_BYTES: "0" })).toThrow("MAX_UPLOAD_BYTES");
  });
});

describe("error handling does not leak", () => {
  it("returns a fixed 500 and logs only the error name/code, never the message", async () => {
    const cfg = loadConfig({ ...base, AUTH_DEV_USER: "u", NODE_ENV: "test" });
    const db = new Proxy({}, { get: () => { throw Object.assign(new Error("Failed query: insert ... params: secret memory text"), { code: "23505" }); } }) as unknown as Db;
    const { app } = createApp(cfg, db);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await app.request("/v1/me");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    expect(JSON.stringify(spy.mock.calls)).not.toContain("secret memory text");
    expect(JSON.stringify(spy.mock.calls)).toContain("23505");
    spy.mockRestore();
  });
});

describe("Clerk session allowlist over HTTP (stubbed JWKS)", () => {
  it("403s a valid session token for a user not on the list, logs only the id once, and lets listed users pass auth", async () => {
    const { generateKeyPair, exportJWK, SignJWT } = await import("jose");
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (u: unknown) =>
      String(u).endsWith("/.well-known/jwks.json") ? new Response(JSON.stringify({ keys: [jwk] }), { headers: { "content-type": "application/json" } }) : realFetch(u as string),
    );
    const sign = (sub: string) =>
      new SignJWT({ email: "pii@example.com" }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(sub).setIssuer(base.CLERK_ISSUER).setIssuedAt().setExpirationTime("5m").sign(privateKey);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // Unset list: fail closed.
      const closed = createApp(loadConfig(base), noDb).app;
      const t = await sign("user_newcomer");
      expect((await closed.request("/v1/me", { headers: { authorization: `Bearer ${t}` } })).status).toBe(403);
      expect((await closed.request("/v1/me", { headers: { authorization: `Bearer ${t}` } })).status).toBe(403);
      const logged = warn.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("user_newcomer"));
      expect(logged).toHaveLength(1);
      expect(logged[0]).not.toContain("pii@example.com");
      // Listed: passes auth (then reaches the throwing DB -> 500, proving it got past the 403).
      const open = createApp(loadConfig({ ...base, ALLOWED_CLERK_USER_IDS: "user_newcomer" }), noDb).app;
      expect((await open.request("/v1/me", { headers: { authorization: `Bearer ${t}` } })).status).toBe(500);
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
      err.mockRestore();
    }
  });
});
