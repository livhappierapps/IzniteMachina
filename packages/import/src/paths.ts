import path from "node:path/posix";

/**
 * Normalise a zip entry name. Returns null for anything that could escape the
 * staging directory (absolute paths, `..`, drive letters, NUL bytes).
 */
export function safeEntryPath(name: string): string | null {
  if (!name || name.includes("\0")) return null;
  const unixy = name.replace(/\\/g, "/");
  if (unixy.startsWith("/") || /^[a-zA-Z]:/.test(unixy)) return null;
  const normalised = path.normalize(unixy);
  if (normalised === ".." || normalised.startsWith("../")) return null;
  if (normalised.split("/").includes("..")) return null;
  return normalised.replace(/^\.\//, "");
}

const JUNK_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** OS clutter that should never become a memory. */
export function isJunkPath(p: string): boolean {
  const parts = p.split("/");
  if (parts.some((s) => s === "__MACOSX")) return true;
  const base = (parts[parts.length - 1] ?? "").toLowerCase();
  return JUNK_NAMES.has(base) || base.startsWith("._");
}

/** "photos/2024/Beach Day.jpg" -> "Beach Day" */
export function titleFromPath(p: string): string {
  const base = p.split("/").pop() ?? p;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.trim() || base;
}
