import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { schema, type Db } from "@iznite-machina/db";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { makeZip, tempDir } from "../../../packages/import/test/helpers.js";

describe("HTTP import flow (dev auth, real Postgres in WASM)", () => {
  it("creates a job, resumes chunk uploads, completes and imports", async () => {
    const pg = drizzle(new PGlite(), { schema });
    await migrate(pg, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
    const cfg = loadConfig({
      DATABASE_URL: "postgres://unused",
      NODE_ENV: "test",
      AUTH_DEV_USER: "user_dev",
      STAGING_DIR: await tempDir(),
      MAX_CHUNK_BYTES: "1000",
    });
    const { app } = createApp(cfg, pg as unknown as Db);
    const zip = await makeZip([
      { name: "notes/hello.txt", data: randomBytes(3000).toString("base64") },
      { name: "notes/two.md", data: "second note" },
    ]);

    const created = await app.request("/v1/imports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: "seed.zip", totalBytes: zip.length }),
    });
    expect(created.status).toBe(201);
    expect(zip.length).toBeGreaterThan(2500);
    const job = (await created.json()) as { id: string };

    const put = (offset: number, end: number) =>
      app.request(`/v1/imports/${job.id}/chunk?offset=${offset}`, { method: "PUT", body: new Uint8Array(zip.subarray(offset, end)) });

    expect((await put(0, 900)).status).toBe(200);
    const gap = await put(950, 1000);
    expect(gap.status).toBe(409);
    expect(await gap.json()).toMatchObject({ expectedOffset: 900 });
    expect((await put(0, 1200)).status).toBe(413); // over MAX_CHUNK_BYTES
    const early = await app.request(`/v1/imports/${job.id}/complete`, { method: "POST" });
    expect(early.status).toBe(409);

    for (let o = 900; o < zip.length; o += 1000) expect((await put(o, Math.min(o + 1000, zip.length))).status).toBe(200);
    const done = await app.request(`/v1/imports/${job.id}/complete`, { method: "POST" });
    expect(done.status).toBe(202);

    let status = "";
    for (let i = 0; i < 50 && status !== "completed"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      status = ((await (await app.request(`/v1/imports/${job.id}`)).json()) as { status: string }).status;
    }
    expect(status).toBe("completed");
    const files = (await (await app.request(`/v1/imports/${job.id}/files`)).json()) as { items: unknown[] };
    expect(files.items).toHaveLength(2);
    const list = (await (await app.request("/v1/memories?q=second")).json()) as { items: Array<{ title: string }> };
    expect(list.items.map((m) => m.title)).toEqual(["two"]);
  });
});
