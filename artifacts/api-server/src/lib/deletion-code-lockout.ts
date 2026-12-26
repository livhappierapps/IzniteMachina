// Lockout for wrong deletion-confirmation codes: after 5 wrong codes, further
// attempts are refused for 15 minutes. Counts are kept per user (not per
// request) in the database, so starting a new deletion request or restarting
// the server does not reset them.

import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export const MAX_WRONG_CODES = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

let schemaReady: Promise<void> | null = null;

/** Additive and idempotent; also run at server startup. */
export function ensureDeletionLockoutSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = db
      .execute(sql`
        CREATE TABLE IF NOT EXISTS deletion_code_lockouts (
          user_id         text PRIMARY KEY,
          failed_attempts integer NOT NULL DEFAULT 0,
          locked_until    timestamptz,
          updated_at      timestamptz NOT NULL DEFAULT now()
        )
      `)
      .then(() => undefined)
      .catch((err) => {
        schemaReady = null;
        throw err;
      });
  }
  return schemaReady;
}

export function lockoutMessage(retryAfterMs: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterMs / 60000));
  return `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

type Row = { failed_attempts: number; locked_until: Date | string | null };

function lockedRemainingMs(row: Row | undefined, now: number): number {
  if (!row?.locked_until) return 0;
  const until = new Date(row.locked_until).getTime();
  return until > now ? until - now : 0;
}

/** Milliseconds left in an active lockout, or 0 when attempts are allowed. */
export async function activeLockoutMs(userId: string): Promise<number> {
  await ensureDeletionLockoutSchema();
  const r = await db.execute<Row>(sql`
    SELECT failed_attempts, locked_until FROM deletion_code_lockouts WHERE user_id = ${userId}
  `);
  return lockedRemainingMs(r.rows[0], Date.now());
}

/**
 * Record one wrong code. Returns the lockout length in ms when this attempt
 * starts (or continues) a lockout, otherwise 0.
 */
export async function recordWrongCode(userId: string): Promise<number> {
  await ensureDeletionLockoutSchema();
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO deletion_code_lockouts (user_id) VALUES (${userId}) ON CONFLICT (user_id) DO NOTHING
    `);
    const r = await tx.execute<Row>(sql`
      SELECT failed_attempts, locked_until FROM deletion_code_lockouts WHERE user_id = ${userId} FOR UPDATE
    `);
    const row = r.rows[0];
    const now = Date.now();
    const remaining = lockedRemainingMs(row, now);
    if (remaining > 0) return remaining;

    // A finished lockout gives a fresh set of tries.
    const previous = row?.locked_until ? 0 : Number(row?.failed_attempts ?? 0);
    const attempts = previous + 1;
    if (attempts >= MAX_WRONG_CODES) {
      const until = new Date(now + LOCKOUT_MS);
      await tx.execute(sql`
        UPDATE deletion_code_lockouts
        SET failed_attempts = ${attempts}, locked_until = ${until.toISOString()}, updated_at = now()
        WHERE user_id = ${userId}
      `);
      return LOCKOUT_MS;
    }
    await tx.execute(sql`
      UPDATE deletion_code_lockouts
      SET failed_attempts = ${attempts}, locked_until = NULL, updated_at = now()
      WHERE user_id = ${userId}
    `);
    return 0;
  });
}

/** A correct code clears the count. */
export async function clearWrongCodes(userId: string): Promise<void> {
  await ensureDeletionLockoutSchema();
  await db.execute(sql`
    UPDATE deletion_code_lockouts
    SET failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE user_id = ${userId}
  `);
}
