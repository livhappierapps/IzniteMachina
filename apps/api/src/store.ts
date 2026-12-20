import { and, desc, eq, ilike, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { createHash } from "node:crypto";
import { importFiles, importJobs, memories, memoryKind, users, type Db, type NewMemory } from "@iznite-machina/db";
import type { ImportFileRecord, ImportStore, MemoryInput } from "@iznite-machina/import";

/** Postgres-backed ImportStore. Both writes are ON CONFLICT upserts. */
export class DrizzleImportStore implements ImportStore {
  constructor(private readonly db: Db) {}

  async upsertMemory(m: MemoryInput) {
    const [row] = await this.db
      .insert(memories)
      .values({ ...m })
      .onConflictDoUpdate({
        target: [memories.userId, memories.sourceSha256],
        set: {
          title: m.title,
          body: m.body,
          kind: m.kind,
          sourcePath: m.sourcePath,
          mimeType: m.mimeType,
          sizeBytes: m.sizeBytes,
          blobKey: sql`coalesce(excluded.blob_key, ${memories.blobKey})`,
          metadata: m.metadata,
          updatedAt: sql`now()`,
        },
      })
      // xmax = 0 only for freshly inserted rows
      .returning({ id: memories.id, created: sql<boolean>`(xmax = 0)` });
    if (!row) throw new Error("upsert returned no row");
    return { id: row.id, created: row.created };
  }

  async upsertImportFile(r: ImportFileRecord) {
    await this.db
      .insert(importFiles)
      .values({ ...r })
      .onConflictDoUpdate({
        target: [importFiles.jobId, importFiles.path],
        set: {
          sizeBytes: r.sizeBytes,
          sha256: r.sha256,
          mimeType: r.mimeType,
          kind: r.kind,
          status: r.status,
          reason: r.reason,
          memoryId: r.memoryId,
          memoryCount: r.memoryCount,
          attempts: sql`${importFiles.attempts} + 1`,
          updatedAt: sql`now()`,
        },
      });
  }
}

export async function ensureUser(db: Db, clerkUserId: string, email: string | null) {
  const [row] = await db
    .insert(users)
    .values({ clerkUserId, email })
    .onConflictDoUpdate({
      target: users.clerkUserId,
      set: { email: sql`coalesce(excluded.email, ${users.email})`, updatedAt: sql`now()` },
    })
    .returning();
  if (!row) throw new Error("could not upsert user");
  return row;
}

/** Fixed source keys for the per-user standing profile row (one row per user). */
export const PROFILE_SOURCE_PATH = "mm://profile";
export const PROFILE_SOURCE_KEY = "system:profile:v1";

export type MatchMode = "phrase" | "any";
export type MemoryKind = (typeof memoryKind.enumValues)[number];

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`);

/** Split a free-text query into up to 8 distinct search terms. */
export function searchTerms(q: string): string[] {
  const terms = q
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2);
  return [...new Set(terms)].slice(0, 8);
}

/**
 * Keyword search for phase zero. Embeddings come later.
 * - `phrase` (default, original behaviour): whole query as one substring.
 * - `any`: match ANY term; rows matching more terms rank first, then newest.
 * The standing profile row is never returned from search/list.
 */
export async function searchMemories(
  db: Db,
  userId: string,
  q: string | undefined,
  limit: number,
  before?: Date,
  match: MatchMode = "phrase",
  kind?: MemoryKind,
) {
  const conds: SQL[] = [eq(memories.userId, userId), or(isNull(memories.sourcePath), ne(memories.sourcePath, PROFILE_SOURCE_PATH))!];
  if (kind) conds.push(eq(memories.kind, kind));
  let rank: SQL | undefined;
  if (q && match === "any" && searchTerms(q).length) {
    const terms = searchTerms(q).map((t) => `%${escapeLike(t)}%`);
    const hits = terms.map((p) => or(ilike(memories.title, p), ilike(memories.body, p))!);
    conds.push(or(...hits)!);
    rank = sql.join(hits.map((h) => sql`(case when ${h} then 1 else 0 end)`), sql` + `);
  } else if (q) {
    const pattern = `%${escapeLike(q)}%`;
    conds.push(or(ilike(memories.title, pattern), ilike(memories.body, pattern))!);
  }
  if (before) conds.push(lt(memories.createdAt, before));
  return db
    .select({
      id: memories.id,
      kind: memories.kind,
      title: memories.title,
      body: sql<string | null>`left(${memories.body}, 400)`,
      sourcePath: memories.sourcePath,
      mimeType: memories.mimeType,
      sizeBytes: memories.sizeBytes,
      occurredAt: memories.occurredAt,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .where(and(...conds))
    .orderBy(...(rank ? [desc(rank), desc(memories.createdAt)] : [desc(memories.createdAt)]))
    .limit(limit);
}

export async function getProfile(db: Db, userId: string) {
  const [row] = await db
    .select({ id: memories.id, title: memories.title, body: memories.body, metadata: memories.metadata, updatedAt: memories.updatedAt })
    .from(memories)
    .where(and(eq(memories.userId, userId), eq(memories.sourceSha256, PROFILE_SOURCE_KEY)));
  return row ?? null;
}

/** Upsert the single standing-profile row for a user. */
export async function putProfile(db: Db, userId: string, body: string, metadata: Record<string, unknown>) {
  const [row] = await db
    .insert(memories)
    .values({
      userId,
      kind: "note",
      title: "Standing profile",
      body,
      sourcePath: PROFILE_SOURCE_PATH,
      sourceSha256: PROFILE_SOURCE_KEY,
      metadata,
      tags: ["system", "profile"],
    })
    .onConflictDoUpdate({
      target: [memories.userId, memories.sourceSha256],
      set: { body, metadata, updatedAt: sql`now()` },
    })
    .returning({ id: memories.id, title: memories.title, body: memories.body, metadata: memories.metadata, updatedAt: memories.updatedAt });
  if (!row) throw new Error("could not upsert profile");
  return row;
}

/**
 * Upsert a memory written by another app (e.g. Middlemain). The dedupe key is
 * sha256("ext:<source>:<externalId>") in sourceSha256, which shares the
 * (user_id, source_sha256) unique index with imports without colliding with
 * real file hashes (those are hashes of content, never of this prefix).
 */
export async function upsertExternalMemory(db: Db, values: NewMemory, source: string, externalId: string) {
  const key = createHash("sha256").update(`ext:${source}:${externalId}`).digest("hex");
  const [row] = await db
    .insert(memories)
    .values({ ...values, sourcePath: `ext://${source}/${externalId}`, sourceSha256: key })
    .onConflictDoUpdate({
      target: [memories.userId, memories.sourceSha256],
      set: {
        title: values.title,
        body: values.body,
        kind: values.kind,
        tags: values.tags,
        metadata: values.metadata,
        occurredAt: values.occurredAt,
        updatedAt: sql`now()`,
      },
    })
    .returning();
  if (!row) throw new Error("could not upsert memory");
  const created = row.createdAt.getTime() === row.updatedAt.getTime();
  return { row, created };
}

export { importJobs, memories };
