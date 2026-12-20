import { describe, expect, it } from "vitest";
import { decideClaims } from "../src/auth.js";
import { loadConfig } from "../src/config.js";

const base = { DATABASE_URL: "postgres://unused", NODE_ENV: "test", CLERK_ISSUER: "https://example.clerk.accounts.dev" };
const MCH = "mch_middleman";
const cfg = loadConfig({ ...base, CLERK_M2M_MACHINE_IDS: `${MCH}, mch_other`, CLERK_M2M_MIN_IAT: "1000", SERVICE_KEY_CLERK_USER_ID: "user_owner", SERVICE_KEY_SCOPES: "read", ALLOWED_CLERK_USER_IDS: "user_a, user_b" });
const now = { iat: 2000, exp: 9_999_999_999 };

describe("Clerk claims: sessions and M2M", () => {
  it("session tokens act as their own user", () => {
    expect(decideClaims({ sub: "user_a", email: "a@x" }, cfg, "GET", "/v1/me")).toEqual({ ok: true, clerkUserId: "user_a", email: "a@x", authVia: "clerk" });
  });

  it("allowlisted machine acts as the owner with read scope only", () => {
    expect(decideClaims({ sub: MCH, ...now }, cfg, "GET", "/v1/memories")).toEqual({ ok: true, clerkUserId: "user_owner", email: null, authVia: "m2m" });
    expect(decideClaims({ sub: MCH, ...now }, cfg, "POST", "/v1/memories")).toEqual({ ok: false, status: 403 });
    expect(decideClaims({ sub: MCH, ...now }, cfg, "GET", "/v1/imports")).toEqual({ ok: false, status: 403 });
  });

  it("rejects unknown machines, missing exp, old iat, and M2M when off", () => {
    expect(decideClaims({ sub: "mch_evil", ...now }, cfg, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
    expect(decideClaims({ sub: MCH, iat: 2000 }, cfg, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
    expect(decideClaims({ sub: MCH, iat: 999, exp: now.exp }, cfg, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
    const off = loadConfig(base);
    expect(decideClaims({ sub: MCH, ...now }, off, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
    expect(decideClaims({}, cfg, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
  });

  it("fails closed for session users not on ALLOWED_CLERK_USER_IDS (unset = nobody)", () => {
    expect(decideClaims({ sub: "user_zzz" }, cfg, "GET", "/v1/me")).toEqual({ ok: false, status: 403, reason: "user_not_allowed", userId: "user_zzz" });
    const unset = loadConfig(base);
    expect(decideClaims({ sub: "user_a" }, unset, "GET", "/v1/me")).toMatchObject({ ok: false, status: 403 });
    expect(decideClaims({ sub: "user_b" }, cfg, "GET", "/v1/me").ok).toBe(true);
    // Machines are unaffected by the list.
    const noList = loadConfig({ ...base, CLERK_M2M_MACHINE_IDS: MCH, SERVICE_KEY_CLERK_USER_ID: "user_owner" });
    expect(decideClaims({ sub: MCH, ...now }, noList, "GET", "/v1/me").ok).toBe(true);
  });

  it("keeps the azp allowlist for session tokens", () => {
    const c = loadConfig({ ...base, CLERK_AUTHORIZED_PARTIES: "https://ok", ALLOWED_CLERK_USER_IDS: "user_a" });
    expect(decideClaims({ sub: "user_a", azp: "https://bad" }, c, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
    expect(decideClaims({ sub: "user_a", azp: "https://ok" }, c, "GET", "/v1/me").ok).toBe(true);
    expect(decideClaims({ sub: "user_a", azp: 42 }, c, "GET", "/v1/me")).toEqual({ ok: false, status: 401 });
  });
});
