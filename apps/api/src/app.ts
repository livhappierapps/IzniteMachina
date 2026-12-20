import { and, desc, eq } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { z } from "zod";
import { importFiles, importJobs, memories, memoryKind, type Db } from "@iznite-machina/db";
import type { MemoryKind } from "./store.js";
import { ChunkedUpload, DiskBlobSink, ImportLimitError, importZip, UploadOffsetError } from "@iznite-machina/import";
import { clerkAuth, type AuthVars } from "./auth.js";
import type { Config } from "./config.js";
import { clientIp, RateLimiter } from "./rate-limit.js";
import { DrizzleImportStore, ensureUser, getProfile, putProfile, searchMemories, upsertExternalMemory } from "./store.js";

type Vars = AuthVars & { userId: string };

/** Upload errors that are the caller's fault and safe to show; anything else becomes a fixed code. */
const SAFE_UPLOAD_ERRORS: Record<string, string> = {
  "Chunk exceeds declared size": "chunk_exceeds_declared_size",
  "sha256 mismatch": "sha256_mismatch",
};
const clientError = (err: unknown, fallback: string) => (err instanceof Error && SAFE_UPLOAD_ERRORS[err.message]) || fallback;

/** Error name plus the Postgres/Node error code, never the message. */
const errorTag = (err: unknown) => {
  if (!(err instanceof Error)) return "non-error";
  const cause = (err as { cause?: { code?: unknown } }).cause;
  const code = (err as { code?: unknown }).code ?? cause?.code;
  return typeof code === "string" ? `${err.name} ${code}` : err.name;
};

export function createApp(cfg: Config, db: Db) {
  const app = new Hono<{ Variables: Vars }>();
  const store = new DrizzleImportStore(db);
  const blobs = cfg.BLOB_DIR ? new DiskBlobSink(cfg.BLOB_DIR) : undefined;
  const running = new Set<string>();

  if (cfg.CORS_ORIGINS) app.use("*", cors({ origin: cfg.CORS_ORIGINS.split(",").map((s) => s.trim()) }));

  app.get("/healthz", (c) => c.json({ ok: true }));

  const v1 = new Hono<{ Variables: Vars }>();

  // Body caps run first and are cheap (Content-Length, or a counting stream when it is absent):
  // chunk PUTs get MAX_CHUNK_BYTES, everything else MAX_JSON_BYTES. Uploads stream in chunks.
  const tooLarge = (c: Context) => c.json({ error: "payload_too_large" }, 413);
  const jsonCap = bodyLimit({ maxSize: cfg.MAX_JSON_BYTES, onError: tooLarge });
  const chunkCap = bodyLimit({ maxSize: cfg.MAX_CHUNK_BYTES, onError: tooLarge });
  v1.use("*", (c, next) => (c.req.method === "PUT" && /\/imports\/[^/]+\/chunk\/?$/.test(c.req.path) ? chunkCap(c, next) : jsonCap(c, next)));

  // Failed-auth throttle per client IP: after RATE_LIMIT_AUTH_FAIL_MAX 401s in a window, 429.
  const windowMs = cfg.RATE_LIMIT_WINDOW_SECONDS * 1000;
  const authFails = new RateLimiter(cfg.RATE_LIMIT_AUTH_FAIL_MAX, windowMs);
  const perIdentity = new RateLimiter(cfg.RATE_LIMIT_MAX, windowMs);
  const tooMany = (c: Context, retryAfterSeconds: number) => {
    c.header("retry-after", String(retryAfterSeconds));
    return c.json({ error: "rate_limited" }, 429);
  };
  v1.use("*", async (c, next) => {
    if (!authFails.enabled) return next();
    const ip = clientIp(c);
    const b = authFails.blocked(ip);
    if (b.blocked) return tooMany(c, b.retryAfterSeconds);
    await next();
    if (c.res.status === 401) authFails.hit(ip);
  });

  v1.use("*", clerkAuth(cfg));
  // Per authenticated identity (auth path + the user it acts as). Before any DB work.
  v1.use("*", async (c, next) => {
    if (!perIdentity.enabled) return next();
    const r = perIdentity.hit(`${c.get("authVia")}:${c.get("clerkUserId")}`);
    return r.ok ? next() : tooMany(c, r.retryAfterSeconds);
  });
  v1.use("*", async (c, next) => {
    const u = await ensureUser(db, c.get("clerkUserId"), c.get("email"));
    c.set("userId", u.id);
    await next();
  });

  v1.get("/me", (c) => c.json({ id: c.get("userId"), email: c.get("email") }));

  v1.get("/memories", async (c) => {
    const q = c.req.query("q")?.trim() || undefined;
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
    const beforeRaw = c.req.query("before");
    const before = beforeRaw ? new Date(beforeRaw) : undefined;
    const match = c.req.query("match") === "any" ? "any" : "phrase";
    const kindQ = c.req.query("kind");
    const kind = kindQ && (memoryKind.enumValues as readonly string[]).includes(kindQ) ? (kindQ as MemoryKind) : undefined;
    if (kindQ && !kind) return c.json({ error: "invalid_kind" }, 400);
    const items = await searchMemories(db, c.get("userId"), q, limit, before && !isNaN(+before) ? before : undefined, match, kind);
    return c.json({ items });
  });

  // ── Standing profile: one upserted row per user, excluded from search ──
  v1.get("/profile", async (c) => {
    const p = await getProfile(db, c.get("userId"));
    return p ? c.json(p) : c.json({ error: "not_found" }, 404);
  });

  const ProfileBody = z.object({
    body: z.string().trim().min(1).max(50_000),
    metadata: z.record(z.string(), z.unknown()).optional(),
  });
  v1.put("/profile", async (c) => {
    const parsed = ProfileBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    const p = await putProfile(db, c.get("userId"), parsed.data.body, parsed.data.metadata ?? {});
    return c.json(p);
  });

  v1.get("/memories/:id", async (c) => {
    const id = c.req.param("id");
    if (!z.string().uuid().safeParse(id).success) return c.json({ error: "not_found" }, 404);
    const [m] = await db
      .select()
      .from(memories)
      .where(and(eq(memories.id, id), eq(memories.userId, c.get("userId"))));
    return m ? c.json(m) : c.json({ error: "not_found" }, 404);
  });

  /**
   * Create a note, or (with `externalId`) upsert a memory written by another
   * app, e.g. a Middlemain chat saved as kind "conversation". The same
   * externalId always lands on the same row, so re-saving a growing chat
   * updates it instead of duplicating it.
   */
  const NewMemory = z.object({
    title: z.string().trim().min(1).max(200),
    body: z.string().max(1_000_000),
    kind: z.enum(["note", "conversation"]).default("note"),
    externalId: z.string().trim().min(1).max(200).regex(/^[\w.:@/-]+$/).optional(),
    source: z.string().trim().min(1).max(64).regex(/^[\w.-]+$/).optional(),
    tags: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    occurredAt: z.string().datetime({ offset: true }).optional(),
  });
  v1.post("/memories", async (c) => {
    const parsed = NewMemory.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    const d = parsed.data;
    if (d.metadata && JSON.stringify(d.metadata).length > 20_000) return c.json({ error: "invalid_body" }, 400);
    const values = {
      userId: c.get("userId"),
      kind: d.kind,
      title: d.title,
      body: d.body,
      tags: d.tags ?? [],
      metadata: { ...(d.metadata ?? {}), ...(d.source ? { source: d.source } : {}), ...(c.get("authVia") === "service" || c.get("authVia") === "m2m" ? { via: c.get("authVia") } : {}) },
      occurredAt: d.occurredAt ? new Date(d.occurredAt) : null,
    };
    if (!d.externalId) {
      const [m] = await db.insert(memories).values(values).returning();
      return c.json(m, 201);
    }
    const { row, created } = await upsertExternalMemory(db, values, d.source ?? "external", d.externalId);
    return c.json(row, created ? 201 : 200);
  });

  // ── Imports: create -> PUT chunks -> complete -> background processing ──
  const NewImport = z.object({
    fileName: z.string().trim().min(1).max(255),
    totalBytes: z.number().int().positive().max(cfg.MAX_UPLOAD_BYTES),
    sha256: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  });

  const loadJob = async (id: string, userId: string) => {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [job] = await db
      .select()
      .from(importJobs)
      .where(and(eq(importJobs.id, id), eq(importJobs.userId, userId)));
    return job ?? null;
  };

  v1.post("/imports", async (c) => {
    const parsed = NewImport.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_body" }, 400);
    const [job] = await db
      .insert(importJobs)
      .values({ userId: c.get("userId"), fileName: parsed.data.fileName, totalBytes: parsed.data.totalBytes, sha256: parsed.data.sha256 ?? null })
      .returning();
    await ChunkedUpload.open(cfg.STAGING_DIR, job!.id, job!.totalBytes);
    return c.json(job, 201);
  });

  v1.get("/imports", async (c) => {
    const rows = await db
      .select()
      .from(importJobs)
      .where(eq(importJobs.userId, c.get("userId")))
      .orderBy(desc(importJobs.createdAt))
      .limit(50);
    return c.json({ items: rows });
  });

  v1.get("/imports/:id", async (c) => {
    const job = await loadJob(c.req.param("id"), c.get("userId"));
    if (!job) return c.json({ error: "not_found" }, 404);
    if (job.status === "uploading") {
      const up = await ChunkedUpload.open(cfg.STAGING_DIR, job.id, job.totalBytes);
      return c.json({ ...job, receivedBytes: (await up.state()).receivedBytes });
    }
    return c.json(job);
  });

  v1.get("/imports/:id/files", async (c) => {
    const job = await loadJob(c.req.param("id"), c.get("userId"));
    if (!job) return c.json({ error: "not_found" }, 404);
    const rows = await db.select().from(importFiles).where(eq(importFiles.jobId, job.id)).limit(5000);
    return c.json({ items: rows });
  });

  v1.put("/imports/:id/chunk", async (c) => {
    const job = await loadJob(c.req.param("id"), c.get("userId"));
    if (!job) return c.json({ error: "not_found" }, 404);
    if (job.status !== "uploading") return c.json({ error: "not_uploading" }, 409);
    const offset = Number(c.req.query("offset"));
    const len = Number(c.req.header("content-length") ?? NaN);
    if (Number.isFinite(len) && len > cfg.MAX_CHUNK_BYTES) return c.json({ error: "chunk_too_large" }, 413);
    const buf = new Uint8Array(await c.req.arrayBuffer());
    if (buf.byteLength > cfg.MAX_CHUNK_BYTES) return c.json({ error: "chunk_too_large" }, 413);
    const up = await ChunkedUpload.open(cfg.STAGING_DIR, job.id, job.totalBytes);
    try {
      const receivedBytes = await up.writeChunk(offset, buf);
      await db.update(importJobs).set({ receivedBytes }).where(eq(importJobs.id, job.id));
      return c.json({ receivedBytes });
    } catch (err) {
      if (err instanceof UploadOffsetError) return c.json({ error: "offset_mismatch", expectedOffset: err.expectedOffset }, 409);
      return c.json({ error: clientError(err, "write_failed") }, 400);
    }
  });

  async function startImport(job: typeof importJobs.$inferSelect, zipPath: string) {
    const prevStats = job.stats ?? {};
    const prevAttempts = typeof prevStats.attempts === "number" ? prevStats.attempts : 0;
    if (prevAttempts >= cfg.MAX_IMPORT_ATTEMPTS) {
      return { ok: false as const, status: 409 as const, body: { error: "max_attempts_exceeded", attempts: prevAttempts, maxAttempts: cfg.MAX_IMPORT_ATTEMPTS } };
    }
    const attempts = prevAttempts + 1;
    const [updated] = await db
      .update(importJobs)
      .set({
        status: "processing",
        error: null,
        receivedBytes: job.totalBytes,
        stats: { ...prevStats, attempts },
        updatedAt: new Date(),
      })
      .where(eq(importJobs.id, job.id))
      .returning();
    void runImport(job.id, job.userId, zipPath, attempts);
    return { ok: true as const, job: updated };
  }

  v1.post("/imports/:id/complete", async (c) => {
    const job = await loadJob(c.req.param("id"), c.get("userId"));
    if (!job) return c.json({ error: "not_found" }, 404);
    if (job.status === "processing" || job.status === "completed") return c.json(job);
    const up = await ChunkedUpload.open(cfg.STAGING_DIR, job.id, job.totalBytes);
    let zipPath: string;
    try {
      zipPath = await up.finalize(job.sha256);
    } catch (err) {
      if (err instanceof UploadOffsetError) return c.json({ error: "incomplete", expectedOffset: err.expectedOffset }, 409);
      return c.json({ error: clientError(err, "finalize_failed") }, 400);
    }
    const res = await startImport(job, zipPath);
    if (!res.ok) return c.json(res.body, res.status);
    return c.json(res.job, 202);
  });

  v1.post("/imports/:id/retry", async (c) => {
    const job = await loadJob(c.req.param("id"), c.get("userId"));
    if (!job) return c.json({ error: "not_found" }, 404);
    if (job.status === "processing" || job.status === "completed") return c.json(job);
    if (job.status !== "failed") return c.json({ error: "not_retryable" }, 409);
    const zipPath = await ChunkedUpload.completedZipPath(cfg.STAGING_DIR, job.id);
    if (!zipPath) return c.json({ error: "staged_file_missing" }, 409);
    const res = await startImport(job, zipPath);
    if (!res.ok) return c.json(res.body, res.status);
    return c.json(res.job, 202);
  });

  async function runImport(jobId: string, userId: string, zipPath: string, attempts: number) {
    if (running.has(jobId)) return;
    running.add(jobId);
    try {
      const stats = await importZip({
        zipPath,
        jobId,
        userId,
        store,
        blobs,
        limits: {
          maxParseBytes: cfg.MAX_IMPORT_PARSE_BYTES,
          maxItemBytes: cfg.MAX_IMPORT_ITEM_BYTES,
        },
      });
      await db
        .update(importJobs)
        .set({ status: "completed", error: null, stats: { ...stats, attempts }, updatedAt: new Date() })
        .where(eq(importJobs.id, jobId));
    } catch (err) {
      await db
        .update(importJobs)
        .set({ status: "failed", error: err instanceof ImportLimitError ? err.message : "import_failed", updatedAt: new Date() })
        .where(eq(importJobs.id, jobId));
    } finally {
      running.delete(jobId);
    }
  }

  /**
   * On boot, mark any imports left in "processing" from a prior crash/restart as
   * failed instead of auto-resuming them blindly (which would crash-loop on OOM).
   * Staged zip files and blobs are preserved so the owner can retry explicitly
   * via POST /v1/imports/:id/retry.
   */
  async function markInterruptedImports() {
    const rows = await db
      .update(importJobs)
      .set({ status: "failed", error: "interrupted_by_restart", updatedAt: new Date() })
      .where(eq(importJobs.status, "processing"))
      .returning({ id: importJobs.id });
    if (rows.length > 0) {
      console.warn(`marked ${rows.length} interrupted import(s) as failed; use POST /v1/imports/:id/retry to retry`);
    }
    return rows.length;
  }

  app.route("/v1", v1);
  app.onError((err, c) => {
    // Never log err.message: Drizzle query errors embed the SQL and its parameters (memory text).
    console.error("unhandled error", errorTag(err));
    return c.json({ error: "internal" }, 500);
  });
  return { app, markInterruptedImports };
}
