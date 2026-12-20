import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { ChunkedUpload, UploadOffsetError } from "../src/index.js";
import { tempDir } from "./helpers.js";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("ChunkedUpload", () => {
  it("assembles sequential chunks and verifies the hash", async () => {
    const dir = await tempDir();
    const data = randomBytes(10_000);
    const up = await ChunkedUpload.open(dir, "up1", data.length);
    for (let o = 0; o < data.length; o += 3000) await up.writeChunk(o, data.subarray(o, o + 3000));
    const file = await up.finalize(sha(data));
    expect((await readFile(file)).equals(data)).toBe(true);
    expect((await up.state()).complete).toBe(true);
  });

  it("acks retried chunks, writes only the new tail of overlaps, and rejects gaps", async () => {
    const dir = await tempDir();
    const data = randomBytes(1000);
    const up = await ChunkedUpload.open(dir, "up2", data.length);
    expect(await up.writeChunk(0, data.subarray(0, 400))).toBe(400);
    expect(await up.writeChunk(0, data.subarray(0, 400))).toBe(400); // retry
    expect(await up.writeChunk(200, data.subarray(200, 600))).toBe(600); // overlap
    await expect(up.writeChunk(800, data.subarray(800))).rejects.toMatchObject({ expectedOffset: 600 });
    await expect(up.finalize()).rejects.toBeInstanceOf(UploadOffsetError);
    await up.writeChunk(600, data.subarray(600));
    expect((await readFile(await up.finalize(sha(data)))).equals(data)).toBe(true);
  });

  it("resumes after the process restarts", async () => {
    const dir = await tempDir();
    const data = randomBytes(5000);
    const a = await ChunkedUpload.open(dir, "up3", data.length);
    await a.writeChunk(0, data.subarray(0, 2500));
    const b = await ChunkedUpload.open(dir, "up3", data.length);
    expect((await b.state()).receivedBytes).toBe(2500);
    await b.writeChunk(2500, data.subarray(2500));
    expect((await readFile(await b.finalize())).equals(data)).toBe(true);
  });

  it("handles concurrent writes of the same chunk safely", async () => {
    const dir = await tempDir();
    const data = randomBytes(2000);
    const up = await ChunkedUpload.open(dir, "up4", data.length);
    await Promise.all([up.writeChunk(0, data.subarray(0, 1000)), up.writeChunk(0, data.subarray(0, 1000))]);
    await up.writeChunk(1000, data.subarray(1000));
    expect((await readFile(await up.finalize(sha(data)))).equals(data)).toBe(true);
  });

  it("rejects bad ids, oversize chunks and hash mismatches", async () => {
    const dir = await tempDir();
    await expect(ChunkedUpload.open(dir, "../x", 10)).rejects.toThrow("Invalid upload id");
    const up = await ChunkedUpload.open(dir, "up5", 10);
    await expect(up.writeChunk(0, Buffer.alloc(11))).rejects.toThrow("exceeds");
    await up.writeChunk(0, Buffer.alloc(10));
    await expect(up.finalize("00".repeat(32))).rejects.toThrow("sha256 mismatch");
  });
});
