import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** App users. `clerkUserId` is the subject from the Clerk session token. */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clerkUserId: text("clerk_user_id").notNull(),
    email: text("email"),
    displayName: text("display_name"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_clerk_user_id_uq").on(t.clerkUserId)],
);

export const memoryKind = pgEnum("memory_kind", ["note", "document", "conversation", "image", "audio", "video", "other"]);

/**
 * A single memory. `sourceSha256` makes imports idempotent: the same file
 * content imported twice for the same user upserts onto one row.
 */
export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: memoryKind("kind").notNull().default("note"),
    title: text("title").notNull(),
    body: text("body"),
    sourcePath: text("source_path"),
    sourceSha256: text("source_sha256"),
    mimeType: text("mime_type"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    blobKey: text("blob_key"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("memories_user_source_uq").on(t.userId, t.sourceSha256),
    index("memories_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const importStatus = pgEnum("import_status", [
  "uploading",
  "uploaded",
  "processing",
  "completed",
  "failed",
]);

/** One uploaded zip. Chunked uploads resume against `receivedBytes`. */
export const importJobs = pgTable(
  "import_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    totalBytes: bigint("total_bytes", { mode: "number" }).notNull(),
    receivedBytes: bigint("received_bytes", { mode: "number" }).notNull().default(0),
    sha256: text("sha256"),
    status: importStatus("status").notNull().default("uploading"),
    stats: jsonb("stats").$type<Record<string, number>>().notNull().default({}),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("import_jobs_user_idx").on(t.userId, t.createdAt)],
);

export const importFileStatus = pgEnum("import_file_status", ["imported", "skipped", "failed"]);

/** One row per zip entry. Unique on (job, path) so re-processing upserts. */
export const importFiles = pgTable(
  "import_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => importJobs.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256"),
    mimeType: text("mime_type"),
    kind: memoryKind("kind"),
    status: importFileStatus("status").notNull(),
    reason: text("reason"),
    /** First memory produced by this entry (conversation exports can produce many). */
    memoryId: uuid("memory_id").references(() => memories.id, { onDelete: "set null" }),
    memoryCount: integer("memory_count").notNull().default(0),
    attempts: integer("attempts").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("import_files_job_path_uq").on(t.jobId, t.path)],
);

export type User = typeof users.$inferSelect;
export type Memory = typeof memories.$inferSelect;
export type NewMemory = typeof memories.$inferInsert;
export type ImportJob = typeof importJobs.$inferSelect;
export type ImportFile = typeof importFiles.$inferSelect;
