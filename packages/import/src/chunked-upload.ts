import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, stat } from "node:fs/promises";
import path from "node:path";

export class UploadOffsetError extends Error {
  constructor(readonly expectedOffset: number) {
    super(`Expected offset ${expectedOffset}`);
    this.name = "UploadOffsetError";
  }
}

export interface UploadState {
  receivedBytes: number;
  totalBytes: number;
  complete: boolean;
}

const locks = new Map<string, Promise<unknown>>();
function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => undefined));
  return next;
}

/**
 * Resumable, append-only upload into a staging directory (tus-style).
 * The server's truth is the size of the `.part` file, so a restart or a
 * dropped connection resumes from `receivedBytes` with no extra state.
 * Re-sending a chunk that was already stored is acknowledged, not duplicated.
 */
export class ChunkedUpload {
  private constructor(
    readonly dir: string,
    readonly id: string,
    readonly totalBytes: number,
  ) {}

  /** Return the finalized zip path if it exists on disk, without creating a .part file. */
  static async completedZipPath(dir: string, id: string): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
    const zp = path.join(dir, `${id}.zip`);
    const s = await stat(zp).catch(() => null);
    return s ? zp : null;
  }

  static async open(dir: string, id: string, totalBytes: number): Promise<ChunkedUpload> {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid upload id");
    if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) throw new Error("Invalid totalBytes");
    await mkdir(dir, { recursive: true });
    const u = new ChunkedUpload(dir, id, totalBytes);
    const fh = await open(u.partPath, "a");
    await fh.close();
    return u;
  }

  get partPath() {
    return path.join(this.dir, `${this.id}.part`);
  }
  get zipPath() {
    return path.join(this.dir, `${this.id}.zip`);
  }

  async state(): Promise<UploadState> {
    const done = await stat(this.zipPath).catch(() => null);
    if (done) return { receivedBytes: done.size, totalBytes: this.totalBytes, complete: true };
    const s = await stat(this.partPath).catch(() => null);
    return { receivedBytes: s?.size ?? 0, totalBytes: this.totalBytes, complete: false };
  }

  /** Write bytes starting at `offset`. Returns the new received byte count. */
  writeChunk(offset: number, data: Uint8Array): Promise<number> {
    return serialize(this.id, async () => {
      const { receivedBytes, complete } = await this.state();
      if (complete) return receivedBytes;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > receivedBytes) {
        throw new UploadOffsetError(receivedBytes);
      }
      const end = offset + data.byteLength;
      if (end > this.totalBytes) throw new Error("Chunk exceeds declared size");
      if (end <= receivedBytes) return receivedBytes; // retry of a stored chunk
      const tail = data.subarray(receivedBytes - offset);
      const fh = await open(this.partPath, "r+");
      try {
        await fh.write(tail, 0, tail.byteLength, receivedBytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      return receivedBytes + tail.byteLength;
    });
  }

  /** Verify size (and optional sha256), then move the file into place. */
  finalize(expectedSha256?: string | null): Promise<string> {
    return serialize(this.id, async () => {
      const st = await this.state();
      if (st.complete) return this.zipPath;
      if (st.receivedBytes !== this.totalBytes) throw new UploadOffsetError(st.receivedBytes);
      if (expectedSha256) {
        const hash = createHash("sha256");
        for await (const c of createReadStream(this.partPath)) hash.update(c as Buffer);
        if (hash.digest("hex") !== expectedSha256.toLowerCase()) throw new Error("sha256 mismatch");
      }
      await rename(this.partPath, this.zipPath);
      return this.zipPath;
    });
  }
}
