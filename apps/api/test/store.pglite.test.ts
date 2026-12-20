import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { importFiles, importJobs, memories, schema, type Db } from "@iznite-machina/db";
import { importZip } from "@iznite-machina/import";
import { DrizzleImportStore, ensureUser, searchMemories } from "../src/store.js";
import { makeZip, tempDir } from "../../../packages/import/test/helpers.js";
import { writeFile } from "node:fs/promises";
import path from "node:path";

// Real Postgres (WASM) running the real migrations: checks the upsert SQL.
let db: Db;
beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
  db = pg as unknown as Db;
});

describe("DrizzleImportStore on Postgres", () => {
  it("imports a zip twice without duplicating anything", async () => {
    const user = await ensureUser(db, "user_abc", "liv@example.com");
    const again = await ensureUser(db, "user_abc", null);
    expect(again.id).toBe(user.id);
    expect(again.email).toBe("liv@example.com");

    const [job] = await db.insert(importJobs).values({ userId: user.id, fileName: "seed.zip", totalBytes: 1 }).returning();
    const dir = await tempDir();
    const zipPath = path.join(dir, "seed.zip");
    await writeFile(
      zipPath,
      await makeZip([
        { name: "a.md", data: "blue door on Elm street" },
        { name: "chats.json", data: JSON.stringify([{ title: "Hi", messages: [{ role: "user", content: "hello" }] }]) },
        { name: ".DS_Store", data: "x" },
      ]),
    );
    const store = new DrizzleImportStore(db);
    const s1 = await importZip({ zipPath, jobId: job!.id, userId: user.id, store });
    const s2 = await importZip({ zipPath, jobId: job!.id, userId: user.id, store });
    expect(s1.memoriesCreated).toBe(2);
    expect(s2).toMatchObject({ memoriesCreated: 0, memoriesUpdated: 2 });

    expect(await db.select().from(memories)).toHaveLength(2);
    const files = await db.select().from(importFiles).where(eq(importFiles.jobId, job!.id));
    expect(files).toHaveLength(3);
    expect(files.every((f) => f.attempts === 2)).toBe(true);

    const hits = await searchMemories(db, user.id, "elm", 10);
    expect(hits.map((h) => h.title)).toEqual(["a"]);
    expect(await searchMemories(db, user.id, "100%_", 10)).toHaveLength(0);
  });
});
