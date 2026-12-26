/**
 * bug-regressions.test.ts — One test per server bug fixed in the Dec 2026 audit.
 * Auth, device trust, Clerk and email are mocked; the database is real.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const PREFIX = "test-user-bug-regressions";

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
vi.mock("../lib/embeddings.js", () => ({
  generateEmbedding: vi.fn().mockResolvedValue(null),
  storeEmbedding: vi.fn().mockResolvedValue(true),
  embedMessageAsync: vi.fn(),
}));

import {
  auditEventsTable,
  db,
  deletionRequestsTable,
  importStatusesTable,
  messagesTable,
  profilesTable,
  settingsTable,
  snapshotsTable,
  threadsTable,
} from "@workspace/db";
import { and, asc, eq, like } from "drizzle-orm";
import deletionRouter from "../routes/deletion-requests.js";
import messagesRouter from "../routes/messages.js";
import profilesRouter from "../routes/profiles.js";
import settingsRouter from "../routes/settings.js";
import threadsRouter from "../routes/threads.js";
import { getImportStatusForOwner } from "../lib/import-status-store.js";
import { retrieveMemories } from "../lib/memory.js";
import { createSnapshot, restoreSnapshot } from "../lib/snapshot.js";

const app = express();
app.use(express.json());
app.use((req: any, _res: Response, next: NextFunction) => {
  req.log = { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} };
  next();
});
app.use(profilesRouter, settingsRouter, threadsRouter, messagesRouter, deletionRouter);

const as = (user: string) => ({ "x-test-user-id": `${PREFIX}-${user}` });

async function newProfile(user: string) {
  const [profile] = await db.insert(profilesTable).values({ userId: `${PREFIX}-${user}`, name: "Main" }).returning();
  return profile!;
}

async function cleanup() {
  const mine = `${PREFIX}%`;
  await db.delete(threadsTable).where(like(threadsTable.userId, mine));
  await db.delete(profilesTable).where(like(profilesTable.userId, mine));
  await db.delete(settingsTable).where(like(settingsTable.userId, mine));
  await db.delete(snapshotsTable).where(like(snapshotsTable.userId, mine));
  await db.delete(deletionRequestsTable).where(like(deletionRequestsTable.userId, mine));
  await db.delete(importStatusesTable).where(like(importStatusesTable.userId, mine));
  await db.delete(auditEventsTable).where(like(auditEventsTable.userId, mine));
}

beforeAll(cleanup);
afterAll(cleanup);

describe("first sign-in", () => {
  it("creates one default profile when requests arrive together", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => request(app).get("/profiles").set(as("first"))),
    );
    expect(responses.every((r) => r.status === 200 && r.body.length === 1)).toBe(true);
    expect(new Set(responses.map((r) => r.body[0].id)).size).toBe(1);
  });

  it("creates one settings row when requests arrive together", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => request(app).get("/settings").set(as("first"))),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(responses.map((r) => r.body.mcpToken)).size).toBe(1);
  });

  it("returns the MCP token when settings are saved before they are ever read", async () => {
    const res = await request(app).put("/settings").set(as("save-first")).send({ defaultModel: "grok-3" });
    expect(res.status).toBe(200);
    expect(res.body.mcpToken).toEqual(expect.any(String));
  });
});

describe("empty updates", () => {
  it("are rejected with a reason instead of a server error", async () => {
    const profile = await newProfile("empty");
    const [thread] = await db.insert(threadsTable)
      .values({ userId: `${PREFIX}-empty`, profileId: profile.id, title: "T" }).returning();
    for (const [method, path] of [
      ["patch", `/threads/${thread!.id}`],
      ["patch", `/profiles/${profile.id}`],
      ["put", "/settings"],
    ] as const) {
      const res = await request(app)[method](path).set(as("empty")).send({});
      expect([path, res.status]).toEqual([path, 400]);
    }
  });
});

describe("ordering", () => {
  it("lists recently active threads above older imported ones", async () => {
    const userId = `${PREFIX}-order`;
    const profile = await newProfile("order");
    await db.insert(threadsTable).values([
      { userId, profileId: profile.id, title: "imported", createdAt: new Date("2026-01-01") },
      { userId, profileId: profile.id, title: "active", createdAt: new Date("2025-01-01"), lastMessageAt: new Date("2026-06-01") },
    ]);
    const res = await request(app).get("/threads").set(as("order"));
    expect(res.body.map((t: { title: string }) => t.title)).toEqual(["active", "imported"]);
  });

  it("restores snapshots into the default profile with messages in order", async () => {
    const userId = `${PREFIX}-restore`;
    const profile = await newProfile("restore");
    const [thread] = await db.insert(threadsTable).values({ userId, profileId: profile.id, title: "Chat" }).returning();
    const createdAt = new Date("2026-02-01");
    const contents = Array.from({ length: 30 }, (_, i) => `m${i}`);
    await db.insert(messagesTable).values(
      contents.map((content) => ({ threadId: thread!.id, role: "user" as const, content, createdAt })),
    );
    const snapshot = await createSnapshot(userId, "s");
    await db.delete(threadsTable).where(eq(threadsTable.userId, userId));
    await restoreSnapshot(userId, snapshot.id, () => {});

    const [restored] = await db.select().from(threadsTable).where(eq(threadsTable.userId, userId));
    expect(restored!.profileId).toBe(profile.id);
    const res = await request(app).get(`/threads/${restored!.id}/messages`).set(as("restore"));
    expect(res.body.map((m: { content: string }) => m.content)).toEqual(contents);
  });
});

describe("memory retrieval", () => {
  it("never includes a deleted conversation", async () => {
    const userId = `${PREFIX}-memory`;
    const profile = await newProfile("memory");
    const [current] = await db.insert(threadsTable).values({ userId, profileId: profile.id, title: "current" }).returning();
    await db.insert(threadsTable).values([
      { userId, profileId: profile.id, title: "deleted pinned", pinned: true, deletedAt: new Date() },
      { userId, profileId: profile.id, title: "deleted recent", deletedAt: new Date() },
      { userId, profileId: profile.id, title: "kept" },
    ]);
    const { sources } = await retrieveMemories({
      userId, profileId: profile.id, currentThreadId: current!.id, query: "q",
      smartRetrieval: false, topN: 5, alwaysIncludeLastN: 5, apiKey: "",
    });
    expect(sources.map((s) => s.title)).toEqual(["kept"]);
  });
});

describe("deletion requests", () => {
  const start = () => request(app).post("/deletion-requests").set(as("delete")).send({ targetType: "history" });
  const mfaUser = {
    totpEnabled: true,
    primaryEmailAddressId: "e1",
    emailAddresses: [{ id: "e1", emailAddress: "test@example.com" }],
  };

  it("reports a Clerk outage as an outage, not as missing two-factor", async () => {
    mocks.getUser.mockRejectedValueOnce(new Error("clerk down"));
    const res = await start();
    expect(res.status).toBe(503);
    expect(res.body.error).toBe("security_check_unavailable");
  });

  it("reports whether the email was really sent, and lets an abandoned request be restarted", async () => {
    mocks.getUser.mockResolvedValue(mfaUser);
    mocks.sendEmail.mockResolvedValueOnce(false).mockResolvedValue(true);
    const first = await start();
    expect([first.status, first.body.emailSent]).toEqual([201, false]);
    const second = await start();
    expect([second.status, second.body.emailSent]).toEqual([201, true]);

    const rows = await db.select().from(deletionRequestsTable)
      .where(eq(deletionRequestsTable.userId, `${PREFIX}-delete`)).orderBy(asc(deletionRequestsTable.id));
    expect(rows.map((r) => r.status)).toEqual(["expired", "pending_otp"]);
  });

  it("still blocks a second request while a confirmed one is waiting", async () => {
    await db.update(deletionRequestsTable).set({ status: "awaiting_link" })
      .where(and(
        eq(deletionRequestsTable.userId, `${PREFIX}-delete`),
        eq(deletionRequestsTable.status, "pending_otp"),
      ));
    expect((await start()).status).toBe(409);
  });
});

describe("import status", () => {
  it("fails an import that stopped reporting, but not one still running", async () => {
    const userId = `${PREFIX}-import`;
    await db.insert(importStatusesTable).values([
      { userId, uploadId: "dead", status: "processing", updatedAt: new Date(Date.now() - 10 * 60_000) },
      { userId, uploadId: "alive", status: "processing" },
    ]);
    const dead = await getImportStatusForOwner(userId, "dead");
    expect(dead?.status).toBe("error");
    expect(dead?.message).toMatch(/server restarted/);
    expect((await getImportStatusForOwner(userId, "alive"))?.status).toBe("processing");
  });
});
