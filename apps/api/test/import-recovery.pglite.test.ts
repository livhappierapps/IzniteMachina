import { stat, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { importJobs, schema, type Db } from "@iznite-machina/db";
import { ChunkedUpload } from "@iznite-machina/import";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { makeZip, tempDir } from "../../../packages/import/test/helpers.js";

async function setup(overrides: Record<string, string> = {}) {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
  const stagingDir = await tempDir();
  const cfg = loadConfig({
    DATABASE_URL: "postgres://unused",
    NODE_ENV: "test",
    AUTH_DEV_USER: "user_dev",
    STAGING_DIR: stagingDir,
    ...overrides,
  });
  return { pg, stagingDir, cfg, ...createApp(cfg, pg as unknown as Db) };
}

describe("Import crash-loop prevention & explicit retry", () => {
  it("marks stuck processing jobs as failed on boot without deleting the staged zip, and retries cleanly", async () => {
    const { pg, stagingDir, app, markInterruptedImports } = await setup();
    const zip = await makeZip([{ name: "notes/hello.txt", data: "hello after restart" }]);

    const created = await app.request("/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: "backup.zip", totalBytes: zip.length }),
    });
    const job = (await created.json()) as { id: string };
    await app.request(`/v1/imports/${job.id}/chunk?offset=0`, { method: "PUT", body: new Uint8Array(zip) });

    // Simulate finalization + process crash mid-processing before completion
    const up = await ChunkedUpload.open(stagingDir, job.id, zip.length);
    const zipPath = await up.finalize(null);
    await pg
      .update(importJobs)
      .set({ status: "processing", stats: { attempts: 1 } })
      .where(eq(importJobs.id, job.id));

    // Boot hook marks it failed instead of blindly auto-resuming
    const count = await markInterruptedImports();
    expect(count).toBe(1);

    const afterBoot = (await (await app.request(`/v1/imports/${job.id}`)).json()) as { status: string; error: string };
    expect(afterBoot.status).toBe("failed");
    expect(afterBoot.error).toBe("interrupted_by_restart");
    // Staged zip file MUST still be intact on disk
    expect((await stat(zipPath)).size).toBe(zip.length);

    // Explicit retry succeeds and imports the memory
    const retry = await app.request(`/v1/imports/${job.id}/retry`, { method: "POST" });
    expect(retry.status).toBe(202);

    let status = "";
    for (let i = 0; i < 50 && status !== "completed"; i++) {
      await new Promise((r) => setTimeout(r, 40));
      status = ((await (await app.request(`/v1/imports/${job.id}`)).json()) as { status: string }).status;
    }
    expect(status).toBe("completed");
    const mems = (await (await app.request("/v1/memories?q=restart")).json()) as { items: Array<{ title: string }> };
    expect(mems.items.map((m) => m.title)).toEqual(["hello"]);
  });

  it("enforces MAX_IMPORT_ATTEMPTS cap on both /retry and /complete", async () => {
    const { pg, stagingDir, app } = await setup({ MAX_IMPORT_ATTEMPTS: "2" });
    const zip = await makeZip([{ name: "notes/a.txt", data: "hi" }]);
    const created = await app.request("/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: "cap.zip", totalBytes: zip.length }),
    });
    const job = (await created.json()) as { id: string };
    await app.request(`/v1/imports/${job.id}/chunk?offset=0`, { method: "PUT", body: new Uint8Array(zip) });
    const up = await ChunkedUpload.open(stagingDir, job.id, zip.length);
    await up.finalize(null);
    await pg
      .update(importJobs)
      .set({ status: "failed", error: "interrupted_by_restart", stats: { attempts: 2 } })
      .where(eq(importJobs.id, job.id));

    const r1 = await app.request(`/v1/imports/${job.id}/retry`, { method: "POST" });
    expect(r1.status).toBe(409);
    expect(await r1.json()).toMatchObject({ error: "max_attempts_exceeded", attempts: 2, maxAttempts: 2 });

    const r2 = await app.request(`/v1/imports/${job.id}/complete`, { method: "POST" });
    expect(r2.status).toBe(409);
    expect(await r2.json()).toMatchObject({ error: "max_attempts_exceeded" });
  });

  it("returns 409 staged_file_missing if /tmp was wiped before retry", async () => {
    const { pg, stagingDir, app } = await setup();
    const zip = await makeZip([{ name: "notes/a.txt", data: "hi" }]);
    const created = await app.request("/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: "wiped.zip", totalBytes: zip.length }),
    });
    const job = (await created.json()) as { id: string };
    await app.request(`/v1/imports/${job.id}/chunk?offset=0`, { method: "PUT", body: new Uint8Array(zip) });
    const up = await ChunkedUpload.open(stagingDir, job.id, zip.length);
    const zipPath = await up.finalize(null);
    await unlink(zipPath);
    await pg
      .update(importJobs)
      .set({ status: "failed", error: "interrupted_by_restart", stats: { attempts: 1 } })
      .where(eq(importJobs.id, job.id));

    const retry = await app.request(`/v1/imports/${job.id}/retry`, { method: "POST" });
    expect(retry.status).toBe(409);
    expect(await retry.json()).toEqual({ error: "staged_file_missing" });
  });
});
