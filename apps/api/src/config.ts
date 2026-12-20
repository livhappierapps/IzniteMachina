import { z } from "zod";

/** All runtime config comes from env. Nothing secret lives in source. */
/** Treat "" like unset, so a blank dashboard field never fails URL/length checks. */
const opt = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === "" ? undefined : v), t.optional());

const Env = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(8080),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  /** Clerk Frontend API URL, e.g. https://your-app.clerk.accounts.dev */
  CLERK_ISSUER: opt(z.string().url()),
  /** Optional comma-separated list of allowed `azp` origins. */
  CLERK_AUTHORIZED_PARTIES: opt(z.string()),
  /** Dev only: treat every request as this Clerk user id. Ignored in production. */
  AUTH_DEV_USER: z.string().optional(),
  STAGING_DIR: z.string().default("./staging"),
  BLOB_DIR: z.string().optional(),
  /** Max zip upload (bytes). Default 100 MiB: raise deliberately for a big ChatGPT/Claude export. */
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 ** 3).default(100 * 1024 ** 2),
  /** Max single upload chunk and the body cap for chunk PUTs (256 B to 64 MiB, default 8 MiB). */
  MAX_CHUNK_BYTES: z.coerce.number().int().min(256).max(64 * 1024 ** 2).default(8 * 1024 ** 2),
  /** Max times an import job may be processed (initial + retries). Prevents crash loops. Default 3. */
  MAX_IMPORT_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(3),
  /** Max bytes to buffer whole for non-streaming text/JSON entries. Default 4 MiB. */
  MAX_IMPORT_PARSE_BYTES: z.coerce.number().int().min(1024).max(64 * 1024 ** 2).default(4 * 1024 ** 2),
  /** Max bytes for one conversation object when streaming a chat export JSON. Default 8 MiB. */
  MAX_IMPORT_ITEM_BYTES: z.coerce.number().int().min(1024).max(64 * 1024 ** 2).default(8 * 1024 ** 2),
  /** Body cap for every non-chunk request (JSON). Default 2 MiB: memory bodies are capped at 1,000,000 chars. */
  MAX_JSON_BYTES: z.coerce.number().int().min(1024).max(32 * 1024 ** 2).default(2 * 1024 ** 2),
  /** In-memory rate limit per authenticated identity (requests per window). 0 disables. /healthz is exempt. */
  RATE_LIMIT_MAX: z.coerce.number().int().min(0).default(120),
  /** Failed-auth (401) attempts allowed per client IP per window before 429. 0 disables. */
  RATE_LIMIT_AUTH_FAIL_MAX: z.coerce.number().int().min(0).default(20),
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
  /**
   * Clerk session users (sub user_...) allowed to use the API, comma-separated. Fail closed:
   * unset/empty means every session user gets 403 and their id is logged once, so the owner's
   * id can be copied from the logs after first sign-in. Service key and M2M machines ignore it.
   */
  ALLOWED_CLERK_USER_IDS: opt(z.string()),
  CORS_ORIGINS: z.string().optional(),
  /**
   * Optional server-to-server key (header `x-mm-service-key`). Lets a trusted
   * backend (e.g. middlemain-api's nightly profile rebuild) act as ONE owner
   * account without a live Clerk session. Read-only plus profile writes.
   * Both vars must be set to enable it.
   */
  SERVICE_KEY: opt(z.string().min(32, "SERVICE_KEY must be at least 32 characters")),
  /**
   * Preferred over SERVICE_KEY in deployed envs: hex SHA-256 of the key, so the
   * host never stores the key itself. If both are set, SERVICE_KEY_SHA256 wins.
   */
  SERVICE_KEY_SHA256: opt(
    z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, "SERVICE_KEY_SHA256 must be 64 hex chars")
      .transform((s) => s.toLowerCase()),
  ),
  /**
   * Clerk M2M machine ids (mch_..., comma list) whose Clerk-issued JWT M2M tokens
   * are accepted as Bearer tokens (verified via the same CLERK_ISSUER JWKS).
   * They act as SERVICE_KEY_CLERK_USER_ID with SERVICE_KEY_SCOPES.
   */
  CLERK_M2M_MACHINE_IDS: opt(z.string()),
  /** Reject M2M JWTs issued before this unix time (seconds): rotation/revocation lever. */
  CLERK_M2M_MIN_IAT: opt(z.coerce.number().int().nonnegative()),
  /** Clerk user id (`user_...`) the service key / M2M machines act as. */
  SERVICE_KEY_CLERK_USER_ID: opt(z.string().min(1)),
  /**
   * What the service key may do, comma-separated. Default "read,profile:write".
   * - read: GET memories / profile / me (never imports)
   * - profile:write: PUT /v1/profile
   * - memories:write: POST /v1/memories (notes and conversations, upsert by externalId)
   * Imports are never reachable with a service key.
   */
  SERVICE_KEY_SCOPES: z
    .string()
    .default("read,profile:write")
    .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(["read", "profile:write", "memories:write"]))),
});

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Report which keys are wrong, never their values.
    const keys = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid configuration: ${keys}`);
  }
  const cfg = parsed.data;
  const serviceKeyOn = Boolean((cfg.SERVICE_KEY || cfg.SERVICE_KEY_SHA256) && cfg.SERVICE_KEY_CLERK_USER_ID);
  if (cfg.NODE_ENV === "production" && !cfg.CLERK_ISSUER) {
    // Fail closed: with no issuer every Bearer token gets 401. Booting is only
    // allowed when a service key is configured, so integrations can work
    // before Clerk is wired; otherwise the API would be unusable.
    if (!serviceKeyOn) throw new Error("CLERK_ISSUER is required in production");
    console.warn("CLERK_ISSUER is not set: Clerk sign-in is disabled (all Bearer tokens get 401); service key only.");
  }
  return cfg;
}
