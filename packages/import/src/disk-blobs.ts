import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { safeEntryPath } from "./paths.js";
import type { BlobSink } from "./types.js";

/** Store blobs on a local or mounted disk (e.g. a Render disk). */
export class DiskBlobSink implements BlobSink {
  constructor(private readonly root: string) {}

  async put(key: string, data: Readable): Promise<void> {
    const safe = safeEntryPath(key);
    if (!safe) throw new Error("unsafe blob key");
    const target = path.join(this.root, safe);
    await mkdir(path.dirname(target), { recursive: true });
    await pipeline(data, createWriteStream(target));
  }
}
