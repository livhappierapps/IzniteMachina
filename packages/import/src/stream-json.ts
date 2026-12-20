import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { parseConversation, type Conversation } from "./conversations.js";

const ARRAY_KEYS = new Set(["conversations", "chats", "data", "items"]);

export interface StreamJsonResult {
  sha256: string;
  bytes: number;
  /** Present only when the entry fit within keepUpTo. */
  buffer: Buffer | null;
  /** Number of conversations successfully parsed and yielded via onConversation. */
  streamedCount: number;
  /** Number of array items skipped because they exceeded maxItemBytes. */
  oversizedItems: number;
}

export interface StreamJsonOptions {
  keepUpTo: number;
  maxBytes: number;
  budgetLeft: number;
  maxItemBytes: number;
  onConversation: (conv: Conversation) => Promise<void>;
  onLimitError: (code: "entry_too_large" | "zip_total_too_large") => Error;
}

type Mode =
  | "start"
  | "obj_expect_key"
  | "obj_key"
  | "obj_colon"
  | "obj_val_start"
  | "obj_skip_val"
  | "in_array"
  | "array_skip_item"
  | "capture_item"
  | "done";

const isWs = (ch: string) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";

/**
 * Stream a JSON zip entry in bounded memory.
 * Extracts objects one at a time from either a top-level array (ChatGPT/Claude)
 * or a top-level object property conversations/chats/data/items (Grok).
 * Each conversation object is parsed and passed to onConversation immediately so
 * V8 never holds the entire export AST in heap.
 */
export async function streamJsonConversations(
  stream: Readable,
  opts: StreamJsonOptions,
): Promise<StreamJsonResult> {
  const hash = createHash("sha256");
  const decoder = new StringDecoder("utf8");
  const rawChunks: Buffer[] = [];
  let keepRaw = opts.keepUpTo > 0;
  let bytes = 0;
  let streamedCount = 0;
  let oversizedItems = 0;

  let mode: Mode = "start";
  const isDone = () => mode === "done";
  let seenBom = false;

  let keyBuf = "";
  let keyEscaped = false;

  let skipDepth = 0;
  let skipInStr = false;
  let skipEscaped = false;

  let itemChunks: string[] = [];
  let itemBytes = 0;
  let itemDepth = 0;
  let itemInStr = false;
  let itemEscaped = false;
  let itemTooLarge = false;

  const readyItems: string[] = [];

  const feedText = (text: string) => {
    let i = 0;
    const n = text.length;
    while (i < n && mode !== "done") {
      if (mode === "capture_item") {
        const start = i;
        while (i < n) {
          const ch = text[i]!;
          if (itemInStr) {
            if (itemEscaped) itemEscaped = false;
            else if (ch === "\\") itemEscaped = true;
            else if (ch === '"') itemInStr = false;
          } else {
            if (ch === '"') itemInStr = true;
            else if (ch === "{") itemDepth++;
            else if (ch === "}") {
              itemDepth--;
              if (itemDepth === 0) {
                i++;
                if (!itemTooLarge) {
                  const slice = text.slice(start, i);
                  itemBytes += Buffer.byteLength(slice, "utf8");
                  if (itemBytes > opts.maxItemBytes) {
                    itemTooLarge = true;
                    itemChunks.length = 0;
                  } else {
                    itemChunks.push(slice);
                    readyItems.push(itemChunks.join(""));
                  }
                }
                if (itemTooLarge) oversizedItems++;
                itemChunks = [];
                itemBytes = 0;
                itemTooLarge = false;
                mode = "in_array";
                break;
              }
            }
          }
          i++;
        }
        if (mode === "capture_item" && !itemTooLarge && i > start) {
          const slice = text.slice(start, i);
          itemBytes += Buffer.byteLength(slice, "utf8");
          if (itemBytes > opts.maxItemBytes) {
            itemTooLarge = true;
            itemChunks.length = 0;
          } else {
            itemChunks.push(slice);
          }
        }
        continue;
      }

      const ch = text[i]!;
      switch (mode) {
        case "start": {
          if (!seenBom && ch === "\uFEFF") {
            seenBom = true;
            i++;
            break;
          }
          if (isWs(ch)) {
            i++;
            break;
          }
          if (ch === "[") {
            mode = "in_array";
            i++;
          } else if (ch === "{") {
            mode = "obj_expect_key";
            i++;
          } else {
            mode = "done";
          }
          break;
        }
        case "obj_expect_key": {
          if (isWs(ch) || ch === ",") {
            i++;
          } else if (ch === '"') {
            keyBuf = "";
            keyEscaped = false;
            mode = "obj_key";
            i++;
          } else {
            mode = "done";
          }
          break;
        }
        case "obj_key": {
          if (keyEscaped) {
            if (keyBuf.length < 64) keyBuf += ch;
            keyEscaped = false;
          } else if (ch === "\\") {
            keyEscaped = true;
          } else if (ch === '"') {
            mode = "obj_colon";
          } else if (keyBuf.length < 64) {
            keyBuf += ch;
          }
          i++;
          break;
        }
        case "obj_colon": {
          if (isWs(ch)) {
            i++;
          } else if (ch === ":") {
            mode = "obj_val_start";
            i++;
          } else {
            mode = "done";
          }
          break;
        }
        case "obj_val_start": {
          if (isWs(ch)) {
            i++;
          } else if (ch === "[" && ARRAY_KEYS.has(keyBuf)) {
            mode = "in_array";
            i++;
          } else {
            skipDepth = 0;
            skipInStr = false;
            skipEscaped = false;
            mode = "obj_skip_val";
          }
          break;
        }
        case "obj_skip_val": {
          if (skipInStr) {
            if (skipEscaped) skipEscaped = false;
            else if (ch === "\\") skipEscaped = true;
            else if (ch === '"') skipInStr = false;
          } else if (ch === '"') {
            skipInStr = true;
          } else if (ch === "{" || ch === "[") {
            skipDepth++;
          } else if (ch === "}" || ch === "]") {
            if (skipDepth > 0) skipDepth--;
            else mode = "done";
          } else if (ch === "," && skipDepth === 0) {
            mode = "obj_expect_key";
          }
          i++;
          break;
        }
        case "in_array": {
          if (isWs(ch) || ch === ",") {
            i++;
          } else if (ch === "]") {
            mode = "done";
            i++;
          } else if (ch === "{") {
            itemChunks = ["{"];
            itemBytes = 1;
            itemDepth = 1;
            itemInStr = false;
            itemEscaped = false;
            itemTooLarge = false;
            mode = "capture_item";
            i++;
          } else {
            skipDepth = 0;
            skipInStr = false;
            skipEscaped = false;
            mode = "array_skip_item";
          }
          break;
        }
        case "array_skip_item": {
          if (skipInStr) {
            if (skipEscaped) skipEscaped = false;
            else if (ch === "\\") skipEscaped = true;
            else if (ch === '"') skipInStr = false;
          } else if (ch === '"') {
            skipInStr = true;
          } else if (ch === "{" || ch === "[") {
            skipDepth++;
          } else if (ch === "}" || ch === "]") {
            if (skipDepth > 0) skipDepth--;
            else mode = "done";
          } else if (ch === "," && skipDepth === 0) {
            mode = "in_array";
          }
          i++;
          break;
        }
      }
    }
  };

  const flushReady = async () => {
    while (readyItems.length > 0) {
      const raw = readyItems.shift()!;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      const conv = parseConversation(parsed);
      if (conv) {
        await opts.onConversation(conv);
        streamedCount++;
      }
    }
  };

  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > opts.maxBytes) throw opts.onLimitError("entry_too_large");
      if (bytes > opts.budgetLeft) throw opts.onLimitError("zip_total_too_large");
      hash.update(chunk);
      if (keepRaw) {
        if (bytes <= opts.keepUpTo) rawChunks.push(chunk);
        else {
          keepRaw = false;
          rawChunks.length = 0;
        }
      }
      if (!isDone()) {
        feedText(decoder.write(chunk));
        if (readyItems.length > 0) await flushReady();
      }
    }
    if (!isDone()) {
      const tail = decoder.end();
      if (tail) {
        feedText(tail);
        if (readyItems.length > 0) await flushReady();
      }
    }
  } catch (err) {
    stream.destroy();
    throw err;
  }

  return {
    sha256: hash.digest("hex"),
    bytes,
    buffer: keepRaw ? Buffer.concat(rawChunks) : null,
    streamedCount,
    oversizedItems,
  };
}
