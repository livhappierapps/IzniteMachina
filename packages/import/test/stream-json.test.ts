import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { importZip } from "../src/import-zip.js";
import { InMemoryImportStore } from "../src/memory-store.js";
import { streamJsonConversations } from "../src/stream-json.js";
import { tempDir, writeZip } from "./helpers.js";

function chunkedStream(text: string, chunkSize: number): Readable {
  const buf = Buffer.from(text, "utf8");
  let offset = 0;
  return new Readable({
    read() {
      if (offset >= buf.length) {
        this.push(null);
        return;
      }
      this.push(buf.subarray(offset, offset + chunkSize));
      offset += chunkSize;
    },
  });
}

describe("streamJsonConversations", () => {
  it("streams root-array ChatGPT/Claude exports across tiny chunks with UTF-8 and escaped braces", async () => {
    const payload = JSON.stringify([
      {
        title: "First \"quoted\" {braces} 🔥",
        messages: [
          { role: "user", content: "Hello } world { test \"ok\" 🎉" },
          { role: "assistant", content: "Reply 1" },
        ],
      },
      {
        title: "Second",
        messages: [{ role: "user", content: "Hi again" }],
      },
    ]);
    const titles: string[] = [];
    const res = await streamJsonConversations(chunkedStream(payload, 7), {
      keepUpTo: 64,
      maxBytes: 1024 * 1024,
      budgetLeft: 1024 * 1024,
      maxItemBytes: 1024 * 64,
      onLimitError: (c) => new Error(c),
      onConversation: async (c) => {
        titles.push(c.title);
      },
    });
    expect(res.streamedCount).toBe(2);
    expect(res.oversizedItems).toBe(0);
    expect(res.buffer).toBeNull();
    expect(titles).toEqual(['First "quoted" {braces} 🔥', "Second"]);
  });

  it("streams Grok wrapped object exports with preceding nested metadata", async () => {
    const payload = JSON.stringify({
      meta: { nested: [1, 2, { a: "x" }], note: "skip me" },
      conversations: [
        {
          conversation: { title: "Grok chat 1", create_time: 1700000000 },
          responses: [
            { response: { sender: "human", message: "Hey Leo" } },
            { response: { sender: "assistant", message: "Hey!" } },
          ],
        },
        {
          conversation: { title: "Grok chat 2" },
          responses: [{ response: { sender: "human", message: "Second chat" } }],
        },
      ],
    });
    const titles: string[] = [];
    const res = await streamJsonConversations(chunkedStream(payload, 13), {
      keepUpTo: 64,
      maxBytes: 1024 * 1024,
      budgetLeft: 1024 * 1024,
      maxItemBytes: 1024 * 64,
      onLimitError: (c) => new Error(c),
      onConversation: async (c) => {
        titles.push(c.title);
      },
    });
    expect(res.streamedCount).toBe(2);
    expect(titles).toEqual(["Grok chat 1", "Grok chat 2"]);
  });

  it("skips an oversized conversation item without crashing while importing normal items", async () => {
    const hugeText = "x".repeat(5000);
    const payload = JSON.stringify([
      { title: "Too Big", messages: [{ role: "user", content: hugeText }] },
      { title: "Normal", messages: [{ role: "user", content: "fits fine" }] },
    ]);
    const titles: string[] = [];
    const res = await streamJsonConversations(chunkedStream(payload, 64), {
      keepUpTo: 64,
      maxBytes: 1024 * 1024,
      budgetLeft: 1024 * 1024,
      maxItemBytes: 1000,
      onLimitError: (c) => new Error(c),
      onConversation: async (c) => {
        titles.push(c.title);
      },
    });
    expect(res.oversizedItems).toBe(1);
    expect(res.streamedCount).toBe(1);
    expect(titles).toEqual(["Normal"]);
  });

  it("imports a multi-MB chat export zip even when maxParseBytes is tiny", async () => {
    const convs = Array.from({ length: 120 }, (_, i) => ({
      title: `Chat ${i}`,
      messages: [
        { role: "user", content: `Prompt ${i}: ` + "a".repeat(20_000) },
        { role: "assistant", content: `Answer ${i}: ` + "b".repeat(20_000) },
      ],
    }));
    const json = JSON.stringify({ conversations: convs });
    expect(Buffer.byteLength(json)).toBeGreaterThan(4 * 1024 * 1024);

    const zipPath = await writeZip(await tempDir(), [{ name: "prod-grok-backend.json", data: json }]);
    const store = new InMemoryImportStore();
    const stats = await importZip({
      zipPath,
      jobId: "big-stream",
      userId: "u1",
      store,
      limits: { maxParseBytes: 32 * 1024, maxItemBytes: 256 * 1024 },
    });
    expect(stats.memoriesCreated).toBe(120);
    expect(store.files.get("big-stream:prod-grok-backend.json")).toMatchObject({
      status: "imported",
      kind: "conversation",
      memoryCount: 120,
    });
  });

  it("fails an entry cleanly with json_item_too_large when all items exceed maxItemBytes", async () => {
    const json = JSON.stringify([{ title: "Giant", messages: [{ role: "user", content: "z".repeat(4000) }] }]);
    const zipPath = await writeZip(await tempDir(), [{ name: "giant.json", data: json }]);
    const store = new InMemoryImportStore();
    const stats = await importZip({
      zipPath,
      jobId: "giant-job",
      userId: "u1",
      store,
      limits: { maxParseBytes: 512, maxItemBytes: 1000 },
    });
    expect(stats.failed).toBe(1);
    expect(store.files.get("giant-job:giant.json")).toMatchObject({
      status: "failed",
      reason: "json_item_too_large",
    });
  });
});
