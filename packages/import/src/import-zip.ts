import { createHash } from "node:crypto";
import { PassThrough, type Readable } from "node:stream";
import yauzl from "yauzl";
import { classify } from "./classify.js";
import { conversationHash, parseConversations, renderTranscript } from "./conversations.js";
import { isJunkPath, safeEntryPath, titleFromPath } from "./paths.js";
import { streamJsonConversations } from "./stream-json.js";
import {
  DEFAULT_LIMITS,
  type BlobSink,
  type ImportFileRecord,
  type ImportLimits,
  type ImportStats,
  type ImportStore,
} from "./types.js";

export class ImportLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportLimitError";
  }
}

export interface ImportZipOptions {
  zipPath: string;
  jobId: string;
  userId: string;
  store: ImportStore;
  blobs?: BlobSink;
  limits?: Partial<ImportLimits>;
  onProgress?: (stats: Readonly<ImportStats>, path: string) => void;
}

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(
      file,
      // decodeStrings:false so a single hostile name can not abort the whole
      // archive; we validate names ourselves in safeEntryPath.
      { lazyEntries: true, autoClose: true, validateEntrySizes: true, decodeStrings: false },
      (err, zf) => (err || !zf ? reject(err ?? new Error("Could not open zip")) : resolve(zf)),
    ),
  );
}

function openEntry(zf: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) =>
    zf.openReadStream(entry, (err, s) => (err || !s ? reject(err ?? new Error("No stream")) : resolve(s))),
  );
}

function entryName(entry: yauzl.Entry): string {
  const raw = entry.fileName as unknown as Buffer | string;
  return typeof raw === "string" ? raw : raw.toString("utf8");
}

interface Drained {
  sha256: string;
  bytes: number;
  /** Present when the entry was small enough to keep in memory. */
  buffer: Buffer | null;
}

async function drain(
  stream: Readable,
  opts: { keepUpTo: number; maxBytes: number; budgetLeft: number; tee?: PassThrough },
): Promise<Drained> {
  const hash = createHash("sha256");
  const chunks: Buffer[] = [];
  let bytes = 0;
  let keep = opts.keepUpTo > 0;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > opts.maxBytes) throw new ImportLimitError("entry_too_large");
      if (bytes > opts.budgetLeft) throw new ImportLimitError("zip_total_too_large");
      hash.update(chunk);
      if (keep) {
        if (bytes <= opts.keepUpTo) chunks.push(chunk);
        else {
          keep = false;
          chunks.length = 0;
        }
      }
      if (opts.tee && !opts.tee.write(chunk)) await new Promise((r) => opts.tee!.once("drain", r));
    }
    opts.tee?.end();
  } catch (err) {
    stream.destroy();
    opts.tee?.destroy(err as Error);
    throw err;
  }
  return { sha256: hash.digest("hex"), bytes, buffer: keep ? Buffer.concat(chunks) : null };
}

/**
 * Stream a zip from disk and turn each file entry into one import_file
 * record (plus zero or more memories). Safe to re-run for the same job: every
 * write is an upsert keyed on stable values.
 */
export async function importZip(opts: ImportZipOptions): Promise<ImportStats> {
  const limits: ImportLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const stats: ImportStats = {
    entries: 0,
    imported: 0,
    skipped: 0,
    failed: 0,
    memoriesCreated: 0,
    memoriesUpdated: 0,
    bytes: 0,
  };
  const zf = await openZip(opts.zipPath);
  const { store, jobId, userId } = opts;

  const record = async (r: Omit<ImportFileRecord, "jobId">) => {
    await store.upsertImportFile({ jobId, ...r });
    stats[r.status === "imported" ? "imported" : r.status === "skipped" ? "skipped" : "failed"]++;
    opts.onProgress?.(stats, r.path);
  };

  const remember = async (m: Parameters<ImportStore["upsertMemory"]>[0]) => {
    const res = await store.upsertMemory(m);
    if (res.created) stats.memoriesCreated++;
    else stats.memoriesUpdated++;
    return res.id;
  };

  const handleEntry = async (entry: yauzl.Entry) => {
    const rawName = entryName(entry);
    if (rawName.endsWith("/")) return;
    stats.entries++;
    if (stats.entries > limits.maxEntries) throw new ImportLimitError("too_many_entries");

    const p = safeEntryPath(rawName);
    const base = { sizeBytes: entry.uncompressedSize, sha256: null, memoryId: null, memoryCount: 0 };
    if (!p) {
      await record({ ...base, path: rawName.slice(0, 1024), mimeType: null, kind: null, status: "failed", reason: "unsafe_path" });
      return;
    }
    const cls = classify(p);
    const meta = { ...base, path: p, mimeType: cls.mime, kind: cls.kind };
    if (isJunkPath(p)) {
      await record({ ...meta, status: "skipped", reason: "junk" });
      return;
    }
    if (entry.uncompressedSize === 0) {
      await record({ ...meta, status: "skipped", reason: "empty" });
      return;
    }
    if (entry.uncompressedSize > limits.maxEntryBytes) {
      await record({ ...meta, status: "failed", reason: "entry_too_large" });
      return;
    }

    const stream = await openEntry(zf, entry);
    const entryModDate = entry.getLastModDate?.() ?? null;

    // JSON files stream-parse conversation arrays one item at a time so large
    // exports (ChatGPT / Grok / Claude) never buffer the whole AST in V8 heap.
    if (cls.mime === "application/json") {
      let firstStreamedId: string | null = null;
      let streamed: Awaited<ReturnType<typeof streamJsonConversations>>;
      try {
        streamed = await streamJsonConversations(stream, {
          keepUpTo: limits.maxParseBytes,
          maxBytes: limits.maxEntryBytes,
          budgetLeft: limits.maxTotalBytes - stats.bytes,
          maxItemBytes: limits.maxItemBytes,
          onLimitError: (code) => new ImportLimitError(code),
          onConversation: async (c) => {
            const id = await remember({
              userId,
              sourcePath: p,
              mimeType: cls.mime,
              sizeBytes: entry.uncompressedSize,
              kind: "conversation",
              title: c.title,
              body: renderTranscript(c),
              sourceSha256: conversationHash(c),
              blobKey: null,
              occurredAt: c.startedAt ? new Date(c.startedAt) : entryModDate,
              metadata: { messageCount: c.messages.length, streamed: true },
            });
            firstStreamedId ??= id;
          },
        });
      } catch (err) {
        if (err instanceof ImportLimitError && err.message === "zip_total_too_large") throw err;
        await record({ ...meta, status: "failed", reason: err instanceof Error ? err.message : "read_failed" });
        return;
      }
      stats.bytes += streamed.bytes;
      const fileMeta = { ...meta, sizeBytes: streamed.bytes, sha256: streamed.sha256 };
      if (streamed.streamedCount > 0) {
        await record({
          ...fileMeta,
          kind: "conversation",
          status: "imported",
          reason: null,
          memoryId: firstStreamedId,
          memoryCount: streamed.streamedCount,
        });
        return;
      }
      if (streamed.oversizedItems > 0 && !streamed.buffer) {
        await record({ ...fileMeta, status: "failed", reason: "json_item_too_large" });
        return;
      }
      const memoryBase = {
        userId,
        sourcePath: p,
        mimeType: cls.mime,
        sizeBytes: streamed.bytes,
        occurredAt: entryModDate,
      };
      if (streamed.buffer) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(streamed.buffer.toString("utf8"));
        } catch {
          parsed = undefined;
        }
        const convs = parsed === undefined ? [] : parseConversations(parsed);
        if (convs.length) {
          let first: string | null = null;
          for (const c of convs) {
            const id = await remember({
              ...memoryBase,
              kind: "conversation",
              title: c.title,
              body: renderTranscript(c),
              sourceSha256: conversationHash(c),
              blobKey: null,
              occurredAt: c.startedAt ? new Date(c.startedAt) : entryModDate,
              metadata: { messageCount: c.messages.length, sourceFileSha256: streamed.sha256 },
            });
            first ??= id;
          }
          await record({ ...fileMeta, kind: "conversation", status: "imported", reason: null, memoryId: first, memoryCount: convs.length });
          return;
        }
      }
      const body = streamed.buffer ? streamed.buffer.toString("utf8") : null;
      const id = await remember({
        ...memoryBase,
        kind: cls.kind,
        title: titleFromPath(p),
        body,
        sourceSha256: streamed.sha256,
        blobKey: null,
        metadata: !streamed.buffer ? { truncated: true } : {},
      });
      await record({ ...fileMeta, status: "imported", reason: null, memoryId: id, memoryCount: 1 });
      return;
    }

    let tee: PassThrough | undefined;
    let blobKey: string | null = null;
    let blobDone: Promise<void> | undefined;
    if (!cls.text && opts.blobs) {
      tee = new PassThrough();
      blobKey = `${userId}/${jobId}/${p}`;
      blobDone = opts.blobs.put(blobKey, tee, { mimeType: cls.mime });
    }

    let drained: Drained;
    try {
      [drained] = await Promise.all([
        drain(stream, {
          keepUpTo: cls.text ? limits.maxParseBytes : 0,
          maxBytes: limits.maxEntryBytes,
          budgetLeft: limits.maxTotalBytes - stats.bytes,
          tee,
        }),
        blobDone,
      ]);
    } catch (err) {
      if (err instanceof ImportLimitError && err.message === "zip_total_too_large") throw err;
      await record({ ...meta, status: "failed", reason: err instanceof Error ? err.message : "read_failed" });
      return;
    }
    stats.bytes += drained.bytes;
    const fileMeta = { ...meta, sizeBytes: drained.bytes, sha256: drained.sha256 };
    const memoryBase = {
      userId,
      sourcePath: p,
      mimeType: cls.mime,
      sizeBytes: drained.bytes,
      occurredAt: entryModDate,
    };

    const body = drained.buffer ? drained.buffer.toString("utf8") : null;
    const id = await remember({
      ...memoryBase,
      kind: cls.kind,
      title: titleFromPath(p),
      body,
      sourceSha256: drained.sha256,
      blobKey,
      metadata: cls.text && !drained.buffer ? { truncated: true } : {},
    });
    await record({ ...fileMeta, status: "imported", reason: null, memoryId: id, memoryCount: 1 });
  };

  await new Promise<void>((resolve, reject) => {
    let failed = false;
    const fail = (err: unknown) => {
      if (failed) return;
      failed = true;
      zf.close();
      reject(err);
    };
    zf.on("error", fail);
    zf.on("end", () => !failed && resolve());
    zf.on("entry", (entry: yauzl.Entry) => {
      handleEntry(entry).then(() => !failed && zf.readEntry(), fail);
    });
    zf.readEntry();
  });
  return stats;
}
