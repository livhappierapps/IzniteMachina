import type { Readable } from "node:stream";

export type MemoryKind = "note" | "document" | "conversation" | "image" | "audio" | "video" | "other";
export type ImportFileStatus = "imported" | "skipped" | "failed";

/** What the importer asks a store to upsert. Unique key: (userId, sourceSha256). */
export interface MemoryInput {
  userId: string;
  kind: MemoryKind;
  title: string;
  body: string | null;
  sourcePath: string;
  sourceSha256: string;
  mimeType: string | null;
  sizeBytes: number;
  blobKey: string | null;
  occurredAt: Date | null;
  metadata: Record<string, unknown>;
}

/** One row per zip file entry. Unique key: (jobId, path). */
export interface ImportFileRecord {
  jobId: string;
  path: string;
  sizeBytes: number;
  sha256: string | null;
  mimeType: string | null;
  kind: MemoryKind | null;
  status: ImportFileStatus;
  reason: string | null;
  memoryId: string | null;
  memoryCount: number;
}

/** Persistence boundary. Both methods must be idempotent upserts. */
export interface ImportStore {
  upsertMemory(memory: MemoryInput): Promise<{ id: string; created: boolean }>;
  upsertImportFile(record: ImportFileRecord): Promise<void>;
}

/** Optional place to stream binary entries (photos, audio...). */
export interface BlobSink {
  put(key: string, data: Readable, info: { mimeType: string | null }): Promise<void>;
}

export interface ImportLimits {
  /** Max file entries in one zip. */
  maxEntries: number;
  /** Max uncompressed bytes for a single entry. */
  maxEntryBytes: number;
  /** Max uncompressed bytes for the whole zip (zip-bomb guard). */
  maxTotalBytes: number;
  /** Text/JSON entries larger than this are not buffered whole in memory (chat JSON still streams). */
  maxParseBytes: number;
  /** Max bytes for a single conversation JSON object when stream-parsing a chat export. */
  maxItemBytes: number;
}

export const DEFAULT_LIMITS: ImportLimits = {
  maxEntries: 50_000,
  maxEntryBytes: 2 * 1024 ** 3,
  maxTotalBytes: 20 * 1024 ** 3,
  maxParseBytes: 4 * 1024 ** 2,
  maxItemBytes: 8 * 1024 ** 2,
};

export interface ImportStats {
  entries: number;
  imported: number;
  skipped: number;
  failed: number;
  memoriesCreated: number;
  memoriesUpdated: number;
  bytes: number;
}
