import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { MiddlewareHandler } from "hono";
import type { Config } from "./config.js";

export type AuthVia = "clerk" | "m2m" | "service" | "dev";
export type AuthVars = { clerkUserId: string; email: string | null; authVia: AuthVia };

export const SERVICE_KEY_HEADER = "x-mm-service-key";

const digest = (v: string) => createHash("sha256").update(v).digest();

export type ServiceScope = "read" | "profile:write" | "memories:write";

/**
 * Service keys never reach imports. Reads need "read"; the only writes are
 * PUT /v1/profile ("profile:write") and POST /v1/memories ("memories:write").
 */
export function serviceKeyAllows(method: string, path: string, scopes: readonly ServiceScope[]): boolean {
  if (path.includes("/imports")) return false;
  if (method === "GET" || method === "HEAD") return scopes.includes("read");
  if (method === "PUT" && /\/v1\/profile\/?$/.test(path)) return scopes.includes("profile:write");
  if (method === "POST" && /\/v1\/memories\/?$/.test(path)) return scopes.includes("memories:write");
  return false;
}

export type ClaimDecision =
  | { ok: true; clerkUserId: string; email: string | null; authVia: "clerk" | "m2m" }
  | { ok: false; status: 401 | 403 }
  /** A valid Clerk session user who is not on ALLOWED_CLERK_USER_IDS. `userId` is logged (id only). */
  | { ok: false; status: 403; reason: "user_not_allowed"; userId: string };

/** Parsed ALLOWED_CLERK_USER_IDS. Empty means nobody (fail closed). */
export const allowedUserIds = (cfg: Config) => (cfg.ALLOWED_CLERK_USER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * Decide what a verified Clerk JWT may do. Session tokens (sub user_...) act as
 * that user. Clerk M2M JWTs (sub mch_...) are accepted only from machines in
 * CLERK_M2M_MACHINE_IDS, only if issued at/after CLERK_M2M_MIN_IAT (the way to
 * "revoke" JWTs, which Clerk cannot revoke), and they act as the one owner
 * SERVICE_KEY_CLERK_USER_ID with SERVICE_KEY_SCOPES. Any other machine: 401.
 */
export function decideClaims(
  payload: { sub?: string; iat?: number; exp?: number; azp?: unknown; email?: unknown },
  cfg: Config,
  method: string,
  path: string,
): ClaimDecision {
  const sub = payload.sub;
  if (!sub) return { ok: false, status: 401 };
  if (sub.startsWith("mch_")) {
    const allowed = cfg.CLERK_M2M_MACHINE_IDS?.split(",").map((x) => x.trim()).filter(Boolean) ?? [];
    if (!allowed.includes(sub) || !cfg.SERVICE_KEY_CLERK_USER_ID) return { ok: false, status: 401 };
    if (typeof payload.exp !== "number") return { ok: false, status: 401 };
    if (cfg.CLERK_M2M_MIN_IAT && (typeof payload.iat !== "number" || payload.iat < cfg.CLERK_M2M_MIN_IAT)) {
      return { ok: false, status: 401 };
    }
    if (!serviceKeyAllows(method, path, cfg.SERVICE_KEY_SCOPES)) return { ok: false, status: 403 };
    return { ok: true, clerkUserId: cfg.SERVICE_KEY_CLERK_USER_ID, email: null, authVia: "m2m" };
  }
  const parties = cfg.CLERK_AUTHORIZED_PARTIES?.split(",").map((s) => s.trim()).filter(Boolean);
  if (parties?.length && payload.azp !== undefined && (typeof payload.azp !== "string" || !parties.includes(payload.azp))) return { ok: false, status: 401 };
  if (!allowedUserIds(cfg).includes(sub)) return { ok: false, status: 403, reason: "user_not_allowed", userId: sub };
  return { ok: true, clerkUserId: sub, email: typeof payload.email === "string" ? payload.email : null, authVia: "clerk" };
}

/**
 * Verify a Clerk session JWT (Authorization: Bearer ...) against the
 * instance's JWKS. Sign in with Apple is configured in Clerk itself, so the
 * API only ever sees Clerk tokens.
 *
 * Optional: a server-to-server service key (`x-mm-service-key`) bound to a
 * single Clerk user id, for backends with no live user session (scheduled
 * profile rebuilds). A Bearer token always wins over the service key.
 */
const loggedRejected = new Set<string>();

export function clerkAuth(cfg: Config): MiddlewareHandler<{ Variables: AuthVars }> {
  const devUser = cfg.NODE_ENV !== "production" ? cfg.AUTH_DEV_USER : undefined;
  const issuer = cfg.CLERK_ISSUER?.replace(/\/+$/, "");
  const jwks = issuer ? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)) : null;
  const serviceKey = !cfg.SERVICE_KEY_CLERK_USER_ID
    ? null
    : cfg.SERVICE_KEY_SHA256
      ? Buffer.from(cfg.SERVICE_KEY_SHA256, "hex")
      : cfg.SERVICE_KEY
        ? digest(cfg.SERVICE_KEY)
        : null;

  return async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    const providedServiceKey = c.req.header(SERVICE_KEY_HEADER);

    if (!token && providedServiceKey) {
      if (!serviceKey || !timingSafeEqual(digest(providedServiceKey), serviceKey)) {
        return c.json({ error: "unauthorized" }, 401);
      }
      if (!serviceKeyAllows(c.req.method, c.req.path, cfg.SERVICE_KEY_SCOPES)) return c.json({ error: "forbidden" }, 403);
      c.set("clerkUserId", cfg.SERVICE_KEY_CLERK_USER_ID!);
      c.set("email", null);
      c.set("authVia", "service");
      return next();
    }
    if (!token && devUser) {
      c.set("clerkUserId", devUser);
      c.set("email", null);
      c.set("authVia", "dev");
      return next();
    }
    if (!token || !jwks) return c.json({ error: "unauthorized" }, 401);
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer, requiredClaims: ["sub", "exp"] });
      const d = decideClaims(payload, cfg, c.req.method, c.req.path);
      if (!d.ok) {
        if ("reason" in d && !loggedRejected.has(d.userId) && loggedRejected.size < 1000) {
          loggedRejected.add(d.userId);
          // Id only (no email/name), once per process, so the owner can copy theirs into ALLOWED_CLERK_USER_IDS.
          console.warn(`clerk user not in ALLOWED_CLERK_USER_IDS: ${d.userId}`);
        }
        return c.json({ error: d.status === 403 ? "forbidden" : "unauthorized" }, d.status);
      }
      c.set("clerkUserId", d.clerkUserId);
      c.set("email", d.email);
      c.set("authVia", d.authVia);
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    return next();
  };
}
