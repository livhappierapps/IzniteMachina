import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { DiskBlobSink, importZip, ImportLimitError, InMemoryImportStore } from "../src/index.js";
import { makeZip, tempDir, writeZip } from "./helpers.js";

const chatgptExport = JSON.stringify([
  {
    title: "Trip ideas",
    create_time: 1714564800,
    mapping: {
      a: { message: { author: { role: "system" }, content: { parts: [""] }, create_time: 1 } },
      b: { message: { author: { role: "user" }, content: { parts: ["Where should we go?"] }, create_time: 2 } },
      c: { message: { author: { role: "assistant" }, content: { parts: ["Lisbon."] }, create_time: 3 } },
    },
  },
  {
    title: "Recipes",
    mapping: {
      d: { message: { author: { role: "user" }, content: { parts: ["Pancakes?"] }, create_time: 5 } },
    },
  },
]);

const grokExport = JSON.stringify({
  conversations: [
    {
      conversation: { title: "Leo chat", create_time: "2025-01-02T03:04:05Z" },
      responses: [
        { response: { sender: "human", message: "hi Leo" } },
        { response: { sender: "assistant", message: "hey Liv" } },
      ],
    },
  ],
});

const seed = [
  { name: "notes/", dir: true },
  { name: "notes/first day.md", data: "# Hello\nIt was sunny." },
  { name: "notes/empty.txt", data: "" },
  { name: "photos/beach.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) },
  { name: "exports/conversations.json", data: chatgptExport },
  { name: "exports/grok.json", data: grokExport },
  { name: "data/settings.json", data: JSON.stringify({ theme: "neon" }) },
  { name: "__MACOSX/photos/._beach.jpg", data: "junk" },
  { name: "photos/.DS_Store", data: "junk" },
];

describe("importZip", () => {
  it("creates one import_file per file entry and the right memories", async () => {
    const dir = await tempDir();
    const zipPath = await writeZip(dir, seed);
    const store = new InMemoryImportStore();
    const stats = await importZip({ zipPath, jobId: "job1", userId: "u1", store });

    expect(stats.entries).toBe(8); // directory entry is not counted
    expect(store.files.size).toBe(8);
    expect(stats).toMatchObject({ imported: 5, skipped: 3, failed: 0 });
    expect(store.files.get("job1:notes/empty.txt")?.reason).toBe("empty");
    expect(store.files.get("job1:photos/.DS_Store")?.reason).toBe("junk");

    const memories = [...store.memories.values()];
    // note + image + 2 chatgpt + 1 grok + settings document
    expect(memories).toHaveLength(6);
    const note = memories.find((m) => m.sourcePath === "notes/first day.md");
    expect(note).toMatchObject({ kind: "note", title: "first day", body: "# Hello\nIt was sunny." });
    const img = memories.find((m) => m.kind === "image");
    expect(img).toMatchObject({ body: null, mimeType: "image/jpeg", sizeBytes: 7 });

    const convs = memories.filter((m) => m.kind === "conversation");
    expect(convs.map((c) => c.title).sort()).toEqual(["Leo chat", "Recipes", "Trip ideas"]);
    const trip = convs.find((c) => c.title === "Trip ideas")!;
    expect(trip.body).toBe("You: Where should we go?\n\nAI: Lisbon.");
    expect(trip.occurredAt?.toISOString()).toBe("2024-05-01T12:00:00.000Z");
    expect(store.files.get("job1:exports/conversations.json")).toMatchObject({
      kind: "conversation",
      memoryCount: 2,
    });
    expect(memories.find((m) => m.sourcePath === "data/settings.json")?.kind).toBe("document");
  });

  it("is idempotent when the same job is processed again", async () => {
    const dir = await tempDir();
    const zipPath = await writeZip(dir, seed);
    const store = new InMemoryImportStore();
    const first = await importZip({ zipPath, jobId: "job1", userId: "u1", store });
    const second = await importZip({ zipPath, jobId: "job1", userId: "u1", store });

    expect(first.memoriesCreated).toBe(6);
    expect(second.memoriesCreated).toBe(0);
    expect(second.memoriesUpdated).toBe(6);
    expect(store.memories.size).toBe(6);
    expect(store.files.size).toBe(8);
    expect([...store.files.values()].every((f) => f.attempts === 2)).toBe(true);
  });

  it("dedupes the same content across different zips for one user, not across users", async () => {
    const dir = await tempDir();
    const a = await writeZip(dir, [{ name: "a/note.txt", data: "same words" }], "a.zip");
    const b = await writeZip(dir, [{ name: "b/renamed.txt", data: "same words" }], "b.zip");
    const store = new InMemoryImportStore();
    await importZip({ zipPath: a, jobId: "j1", userId: "u1", store });
    const s2 = await importZip({ zipPath: b, jobId: "j2", userId: "u1", store });
    expect(s2.memoriesCreated).toBe(0);
    await importZip({ zipPath: b, jobId: "j3", userId: "u2", store });
    expect(store.memories.size).toBe(2);
    expect(store.files.size).toBe(3);
  });

  it("refuses zip-slip paths without aborting the rest", async () => {
    const dir = await tempDir();
    let buf = await makeZip([
      { name: "aa/evil.txt", data: "x" },
      { name: "ok.txt", data: "fine" },
    ]);
    // rewrite the stored name in both local and central headers
    buf = Buffer.from(buf.toString("latin1").split("aa/evil.txt").join("../evil.txt"), "latin1");
    const zipPath = path.join(dir, "slip.zip");
    await writeFile(zipPath, buf);
    const store = new InMemoryImportStore();
    const stats = await importZip({ zipPath, jobId: "j", userId: "u", store });
    expect(stats).toMatchObject({ failed: 1, imported: 1 });
    expect(store.files.get("j:../evil.txt")?.reason).toBe("unsafe_path");
  });

  it("enforces per-entry, entry-count and total-size limits", async () => {
    const dir = await tempDir();
    const zipPath = await writeZip(dir, [
      { name: "big.txt", data: "x".repeat(2000) },
      { name: "small.txt", data: "ok" },
    ]);
    const store = new InMemoryImportStore();
    const stats = await importZip({ zipPath, jobId: "j", userId: "u", store, limits: { maxEntryBytes: 1000 } });
    expect(store.files.get("j:big.txt")).toMatchObject({ status: "failed", reason: "entry_too_large" });
    expect(stats.imported).toBe(1);

    await expect(
      importZip({ zipPath, jobId: "j2", userId: "u", store, limits: { maxEntries: 1 } }),
    ).rejects.toBeInstanceOf(ImportLimitError);
    await expect(
      importZip({ zipPath, jobId: "j3", userId: "u", store, limits: { maxTotalBytes: 1500 } }),
    ).rejects.toThrow("zip_total_too_large");
  });

  it("keeps oversized text as a file instead of parsing it", async () => {
    const dir = await tempDir();
    const zipPath = await writeZip(dir, [{ name: "huge.md", data: "y".repeat(5000) }]);
    const store = new InMemoryImportStore();
    await importZip({ zipPath, jobId: "j", userId: "u", store, limits: { maxParseBytes: 100 } });
    const m = [...store.memories.values()][0]!;
    expect(m.body).toBeNull();
    expect(m.metadata).toEqual({ truncated: true });
    expect(m.sizeBytes).toBe(5000);
  });

  it("streams binary entries to a blob sink", async () => {
    const dir = await tempDir();
    const png = Buffer.alloc(300_000, 7);
    const zipPath = await writeZip(dir, [{ name: "pics/one.png", data: png }]);
    const store = new InMemoryImportStore();
    const blobs = new DiskBlobSink(path.join(dir, "blobs"));
    await importZip({ zipPath, jobId: "j", userId: "u", store, blobs });
    const m = [...store.memories.values()][0]!;
    expect(m.blobKey).toBe("u/j/pics/one.png");
    const written = await readFile(path.join(dir, "blobs", m.blobKey!));
    expect(written.equals(png)).toBe(true);
  });

  it("rejects a file that is not a zip", async () => {
    const dir = await tempDir();
    const p = path.join(dir, "nope.zip");
    await writeFile(p, "not a zip");
    await expect(importZip({ zipPath: p, jobId: "j", userId: "u", store: new InMemoryImportStore() })).rejects.toThrow();
  });
});
