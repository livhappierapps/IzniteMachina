import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export * from "./schema.js";
export { schema };

export type Db = NodePgDatabase<typeof schema>;

/**
 * Create a pooled Drizzle client. SSL follows the URL (`?sslmode=require` for
 * external Render URLs; the internal URL needs none).
 *  The URL comes from the caller (env), never from source. */
export function createDb(databaseUrl: string, opts: { max?: number } = {}): { db: Db; pool: pg.Pool } {
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: opts.max ?? 5,
  });
  return { db: drizzle(pool, { schema }), pool };
}
