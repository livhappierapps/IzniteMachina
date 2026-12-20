import { describe, expect, it } from "vitest";
import { ApiError, createClient, uploadInChunks } from "../src/index.ts";

/** Fake server that stores bytes and can fail on demand. */
function fakeServer(total: number, failures: number[] = []) {
  const stored: number[] = [];
  let calls = 0;
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (u.pathname.endsWith("/chunk")) {
      calls++;
      if (failures.includes(calls)) return json(503, { error: "busy" });
      const offset = Number(u.searchParams.get("offset"));
      if (offset !== stored.length) return json(409, { expectedOffset: stored.length });
      stored.push(...(init!.body as Uint8Array));
      return json(200, { receivedBytes: stored.length });
    }
    if (init?.method !== "POST") return json(200, { id: "j", receivedBytes: stored.length, totalBytes: total });
    return json(404, {});
  }) as unknown as typeof fetch;
  return { stored, fetchImpl };
}

describe("uploadInChunks", () => {
  const data = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
  const readChunk = async (o: number, l: number) => data.slice(o, o + l);

  it("uploads in chunks, retries 5xx, and reports progress", async () => {
    const s = fakeServer(data.length, [2]);
    const client = createClient({ baseUrl: "http://x/", getToken: async () => "t", fetch: s.fetchImpl });
    const progress: number[] = [];
    const n = await uploadInChunks({
      client, jobId: "j", totalBytes: data.length, readChunk, chunkSize: 300,
      onProgress: (r) => progress.push(r), sleep: async () => {},
    });
    expect(n).toBe(1000);
    expect(Uint8Array.from(s.stored)).toEqual(data);
    expect(progress).toEqual([0, 300, 600, 900, 1000]);
  });

  it("resumes from the server's offset", async () => {
    const s = fakeServer(data.length);
    s.stored.push(...data.slice(0, 450));
    const client = createClient({ baseUrl: "http://x", getToken: async () => null, fetch: s.fetchImpl });
    await uploadInChunks({ client, jobId: "j", totalBytes: data.length, readChunk, chunkSize: 400 });
    expect(Uint8Array.from(s.stored)).toEqual(data);
  });

  it("gives up after the retry budget on persistent 5xx", async () => {
    const s = fakeServer(data.length, [1, 2, 3]);
    const client = createClient({ baseUrl: "http://x", getToken: async () => null, fetch: s.fetchImpl });
    await expect(
      uploadInChunks({ client, jobId: "j", totalBytes: data.length, readChunk, retries: 2, sleep: async () => {} }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
