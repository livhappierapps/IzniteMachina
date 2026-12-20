import type { Context } from "hono";

/**
 * Fixed-window, in-memory counter. Fine for one instance (Render free tier); with several
 * instances each would count on its own. Keys are pruned when the window ends and the map is
 * capped so a flood of distinct keys cannot grow memory without bound.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    readonly max: number,
    readonly windowMs: number,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  get enabled() {
    return this.max > 0;
  }

  private prune(t: number) {
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
    // Still too many live keys: drop the oldest (insertion order).
    for (const k of this.hits.keys()) {
      if (this.hits.size < this.maxKeys) break;
      this.hits.delete(k);
    }
  }

  private entry(key: string) {
    const t = this.now();
    let e = this.hits.get(key);
    if (!e || e.resetAt <= t) {
      if (this.hits.size >= this.maxKeys) this.prune(t);
      e = { count: 0, resetAt: t + this.windowMs };
      this.hits.set(key, e);
    }
    return e;
  }

  /** Count one request. `ok` is false once the window's quota is used up. */
  hit(key: string): { ok: boolean; retryAfterSeconds: number } {
    const e = this.entry(key);
    e.count += 1;
    return { ok: e.count <= this.max, retryAfterSeconds: Math.max(1, Math.ceil((e.resetAt - this.now()) / 1000)) };
  }

  /** Whether the key is already over quota, without counting. */
  blocked(key: string): { blocked: boolean; retryAfterSeconds: number } {
    const e = this.hits.get(key);
    if (!e || e.resetAt <= this.now()) return { blocked: false, retryAfterSeconds: 0 };
    return { blocked: e.count >= this.max, retryAfterSeconds: Math.max(1, Math.ceil((e.resetAt - this.now()) / 1000)) };
  }
}

/** Best-effort client address behind Render/Cloudflare. Only used for failed-auth throttling. */
export function clientIp(c: Context): string {
  const h = (n: string) => c.req.header(n)?.trim();
  const xff = h("x-forwarded-for")?.split(",")[0]?.trim();
  return h("cf-connecting-ip") || h("true-client-ip") || xff || "unknown";
}
