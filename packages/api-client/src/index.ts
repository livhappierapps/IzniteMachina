/**
 * Tiny fetch-based client for the Memory Machine API. No runtime deps, works
 * in React Native, browsers and Node 18+.
 */

export type MemoryKind = "note" | "document" | "conversation" | "image" | "audio" | "video" | "other";

export interface Memory {
  id: string;
  kind: MemoryKind;
  title: string;
  body: string | null;
  sourcePath: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  occurredAt: string | null;
  createdAt: string;
}

export interface ImportJob {
  id: string;
  fileName: string;
  totalBytes: number;
  receivedBytes: number;
  status: "uploading" | "uploaded" | "processing" | "completed" | "failed";
  stats: Record<string, number>;
  error: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API ${status}`);
    this.name = "ApiError";
  }
}

export interface Profile {
  id: string;
  title: string;
  body: string | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

export interface SaveMemoryInput {
  title: string;
  body: string;
  kind?: "note" | "conversation";
  externalId?: string;
  source?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

export interface ClientOptions {
  baseUrl: string;
  /** Returns a Clerk session JWT (or null when signed out). */
  getToken: () => Promise<string | null>;
  /**
   * Server-to-server only: sent as `x-mm-service-key` when there is no Clerk
   * token. Never ship this in a mobile/web bundle.
   */
  serviceKey?: string;
  fetch?: typeof fetch;
}

export function createClient(opts: ClientOptions) {
  const f = opts.fetch ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await opts.getToken();
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    else if (opts.serviceKey) headers.set("x-mm-service-key", opts.serviceKey);
    if (init.body && typeof init.body === "string") headers.set("content-type", "application/json");
    const res = await f(`${base}${path}`, { ...init, headers });
    const text = await res.text();
    const body = text ? safeJson(text) : null;
    if (!res.ok) throw new ApiError(res.status, body);
    return body as T;
  }

  return {
    health: () => call<{ ok: boolean }>("/healthz"),
    me: () => call<{ id: string; email: string | null }>("/v1/me"),
    listMemories: (q?: { search?: string; limit?: number; before?: string; match?: "phrase" | "any"; kind?: string }) => {
      const p = new URLSearchParams();
      if (q?.kind) p.set("kind", q.kind);
      if (q?.search) p.set("q", q.search);
      if (q?.match) p.set("match", q.match);
      if (q?.limit) p.set("limit", String(q.limit));
      if (q?.before) p.set("before", q.before);
      const s = p.toString();
      return call<{ items: Memory[] }>(`/v1/memories${s ? `?${s}` : ""}`);
    },
    getMemory: (id: string) => call<Memory>(`/v1/memories/${encodeURIComponent(id)}`),
    getProfile: () => call<Profile>("/v1/profile"),
    putProfile: (body: string, metadata?: Record<string, unknown>) =>
      call<Profile>("/v1/profile", { method: "PUT", body: JSON.stringify({ body, metadata }) }),
    createNote: (title: string, body: string) =>
      call<Memory>("/v1/memories", { method: "POST", body: JSON.stringify({ title, body }) }),
    /** Upsert a note or conversation written by another app; same externalId updates the same row. */
    saveMemory: (m: SaveMemoryInput) => call<Memory>("/v1/memories", { method: "POST", body: JSON.stringify(m) }),
    createImport: (fileName: string, totalBytes: number, sha256?: string) =>
      call<ImportJob>("/v1/imports", { method: "POST", body: JSON.stringify({ fileName, totalBytes, sha256 }) }),
    getImport: (id: string) => call<ImportJob>(`/v1/imports/${encodeURIComponent(id)}`),
    putChunk: (id: string, offset: number, bytes: Uint8Array) =>
      call<{ receivedBytes: number }>(`/v1/imports/${encodeURIComponent(id)}/chunk?offset=${offset}`, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: bytes as unknown as BodyInit,
      }),
    completeImport: (id: string) => call<ImportJob>(`/v1/imports/${encodeURIComponent(id)}/complete`, { method: "POST" }),
    retryImport: (id: string) => call<ImportJob>(`/v1/imports/${encodeURIComponent(id)}/retry`, { method: "POST" }),
  };
}

export type Client = ReturnType<typeof createClient>;

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

export interface UploadOptions {
  client: Client;
  jobId: string;
  totalBytes: number;
  /** Read `length` bytes at `offset` from the local file. */
  readChunk: (offset: number, length: number) => Promise<Uint8Array>;
  chunkSize?: number;
  /** Retries per chunk for network errors / 5xx. Payment-free, so retrying is safe. */
  retries?: number;
  onProgress?: (receivedBytes: number, totalBytes: number) => void;
  signal?: { aborted: boolean };
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Resumable upload: asks the server where it is, then sends the remaining
 * chunks. On a 409 it re-syncs to the server's offset.
 */
export async function uploadInChunks(o: UploadOptions): Promise<number> {
  const size = o.chunkSize ?? 4 * 1024 * 1024;
  const retries = o.retries ?? 4;
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let offset = (await o.client.getImport(o.jobId)).receivedBytes;
  o.onProgress?.(offset, o.totalBytes);
  while (offset < o.totalBytes) {
    if (o.signal?.aborted) throw new Error("Upload cancelled");
    const bytes = await o.readChunk(offset, Math.min(size, o.totalBytes - offset));
    let attempt = 0;
    for (;;) {
      try {
        offset = (await o.client.putChunk(o.jobId, offset, bytes)).receivedBytes;
        break;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const expected = (err.body as { expectedOffset?: number } | null)?.expectedOffset;
          offset = typeof expected === "number" ? expected : (await o.client.getImport(o.jobId)).receivedBytes;
          break;
        }
        const retryable = !(err instanceof ApiError) || err.status >= 500;
        if (!retryable || ++attempt > retries) throw err;
        await sleep(2 ** attempt * 250);
      }
    }
    o.onProgress?.(offset, o.totalBytes);
  }
  return offset;
}
