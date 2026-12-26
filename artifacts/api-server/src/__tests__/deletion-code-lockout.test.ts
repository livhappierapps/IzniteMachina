/**
 * deletion-code-lockout.test.ts — 5 wrong deletion codes lock further attempts
 * for 15 minutes, per user, stored in the database.
 * Auth, device trust, Clerk and email are mocked; the database is real.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";

const PREFIX = "test-user-deletion-lockout";

vi.mock("../middlewares/auth.js", () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    (req as any).userId = req.headers["x-test-user-id"];
    next();
  },
}));
vi.mock("../middlewares/device-trust.js", () => ({
  requireTrustedDevice: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), sendEmail: vi.fn() }));
vi.mock("@clerk/express", () => ({ clerkClient: { users: { getUser: mocks.getUser } } }));
vi.mock("../lib/email.js", async (original) => ({
  ...(await original<typeof import("../lib/email.js")>()),
  sendEmail: mocks.sendEmail,
}));

import { db, deletionRequestsTable } from "@workspace/db";
import { like, sql } from "drizzle-orm";
import deletionRouter from "../routes/deletion-requests.js";
import { ensureDeletionLockoutSchema } from "../lib/deletion-code-lockout.js";

const app = express();
app.use(express.json());
app.use((req: any, _res: Response, next: NextFunction) => {
  req.log = { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} };
  next();
});
app.use(deletionRouter);

const CODE = "123456";
const WRONG = "000000";
let codeHash = "";

async function cleanup() {
  await db.delete(deletionRequestsTable).where(like(deletionRequestsTable.userId, `${PREFIX}%`));
  await db.execute(sql`DELETE FROM deletion_code_lockouts WHERE user_id LIKE ${PREFIX + "%"}`);
}

async function newRequest(user: string, status = "pending_otp") {
  const [row] = await db
    .insert(deletionRequestsTable)
    .values({
      userId: `${PREFIX}-${user}`,
      targetType: "thread",
      targetIds: [1],
      status,
      executeAfter: new Date(Date.now() - 1000),
      otpHash: codeHash,
    })
    .returning();
  return row!.id;
}

const confirm = (user: string, id: number, otp: string) =>
  request(app).post(`/deletion-requests/${id}/confirm-otp`).set("x-test-user-id", `${PREFIX}-${user}`).send({ otp });
const final = (user: string, id: number, otp: string) =>
  request(app).post(`/deletion-requests/${id}/execute-final`).set("x-test-user-id", `${PREFIX}-${user}`).send({ otp });

async function lockRow(user: string) {
  const r = await db.execute<{ failed_attempts: number; locked_until: Date | null }>(
    sql`SELECT failed_attempts, locked_until FROM deletion_code_lockouts WHERE user_id = ${PREFIX + "-" + user}`,
  );
  return r.rows[0];
}

beforeAll(async () => {
  await ensureDeletionLockoutSchema();
  codeHash = await bcrypt.hash(CODE, 4);
  mocks.getUser.mockResolvedValue({ totpEnabled: true, emailAddresses: [], primaryEmailAddressId: null });
  mocks.sendEmail.mockResolvedValue(true);
  await cleanup();
});
afterAll(cleanup);

describe("deletion code lockout", () => {
  it("locks after 5 wrong codes and refuses even the correct code, with a clear message", async () => {
    const id = await newRequest("a");
    for (let i = 1; i <= 4; i++) {
      const res = await confirm("a", id, WRONG);
      expect([i, res.status, res.body.error]).toEqual([i, 400, "Invalid verification code"]);
    }
    const fifth = await confirm("a", id, WRONG);
    expect(fifth.status).toBe(429);
    expect(fifth.body.error).toBe("too_many_attempts");
    expect(fifth.body.message).toBe("Too many wrong codes. Try again in 15 minutes.");

    const correct = await confirm("a", id, CODE);
    expect(correct.status).toBe(429);
    expect(correct.body.message).toMatch(/^Too many wrong codes\. Try again in \d+ minutes?\.$/);
    expect(Number(correct.headers["retry-after"])).toBeGreaterThan(14 * 60);

    const [row] = await db.select().from(deletionRequestsTable).where(sql`id = ${id}`);
    expect(row!.status).toBe("pending_otp");
  });

  it("keeps the lockout across a new deletion request", async () => {
    mocks.getUser.mockResolvedValue({
      totpEnabled: true,
      primaryEmailAddressId: "e1",
      emailAddresses: [{ id: "e1", emailAddress: "test@example.com" }],
    });
    const started = await request(app)
      .post("/deletion-requests")
      .set("x-test-user-id", `${PREFIX}-a`)
      .send({ targetType: "history" });
    expect(started.status).toBe(201);
    const res = await confirm("a", started.body.id, CODE);
    expect(res.status).toBe(429);
  });

  it("stores the count in the database so it survives a restart", async () => {
    const row = await lockRow("a");
    expect(Number(row!.failed_attempts)).toBe(5);
    expect(row!.locked_until).not.toBeNull();
  });

  it("allows attempts again once the 15 minutes have passed, with a fresh set of tries", async () => {
    await db.execute(sql`
      UPDATE deletion_code_lockouts SET locked_until = now() - interval '1 second' WHERE user_id = ${PREFIX + "-a"}
    `);
    // The restarted request has its own emailed code; give it the known one.
    const [pending] = await db
      .update(deletionRequestsTable)
      .set({ otpHash: codeHash })
      .where(sql`user_id = ${PREFIX + "-a"} AND status = 'pending_otp'`)
      .returning();
    const wrong = await confirm("a", pending!.id, WRONG);
    expect(wrong.status).toBe(400);
    expect(Number((await lockRow("a"))!.failed_attempts)).toBe(1);

    const ok = await confirm("a", pending!.id, CODE);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("awaiting_link");
    expect(Number((await lockRow("a"))!.failed_attempts)).toBe(0);
  });

  it("applies the same lockout to the final deletion code", async () => {
    const id = await newRequest("b", "awaiting_final_otp");
    for (let i = 1; i <= 4; i++) {
      expect((await final("b", id, WRONG)).status).toBe(400);
    }
    const fifth = await final("b", id, WRONG);
    expect(fifth.status).toBe(429);
    expect(fifth.body.message).toBe("Too many wrong codes. Try again in 15 minutes.");
    expect((await final("b", id, CODE)).status).toBe(429);
  });

  it("counts each user separately", async () => {
    const id = await newRequest("c");
    const res = await confirm("c", id, WRONG);
    expect(res.status).toBe(400);
  });
});
