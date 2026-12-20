import type { MemoryKind } from "./types.js";

interface Kind {
  kind: MemoryKind;
  mime: string;
  /** Parse the bytes as UTF-8 text into the memory body. */
  text: boolean;
}

const TABLE: Record<string, Kind> = {
  txt: { kind: "note", mime: "text/plain", text: true },
  md: { kind: "note", mime: "text/markdown", text: true },
  markdown: { kind: "note", mime: "text/markdown", text: true },
  csv: { kind: "document", mime: "text/csv", text: true },
  json: { kind: "document", mime: "application/json", text: true },
  html: { kind: "document", mime: "text/html", text: true },
  htm: { kind: "document", mime: "text/html", text: true },
  pdf: { kind: "document", mime: "application/pdf", text: false },
  doc: { kind: "document", mime: "application/msword", text: false },
  docx: {
    kind: "document",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    text: false,
  },
  jpg: { kind: "image", mime: "image/jpeg", text: false },
  jpeg: { kind: "image", mime: "image/jpeg", text: false },
  png: { kind: "image", mime: "image/png", text: false },
  gif: { kind: "image", mime: "image/gif", text: false },
  webp: { kind: "image", mime: "image/webp", text: false },
  heic: { kind: "image", mime: "image/heic", text: false },
  heif: { kind: "image", mime: "image/heif", text: false },
  mp3: { kind: "audio", mime: "audio/mpeg", text: false },
  m4a: { kind: "audio", mime: "audio/mp4", text: false },
  wav: { kind: "audio", mime: "audio/wav", text: false },
  ogg: { kind: "audio", mime: "audio/ogg", text: false },
  aac: { kind: "audio", mime: "audio/aac", text: false },
  mp4: { kind: "video", mime: "video/mp4", text: false },
  mov: { kind: "video", mime: "video/quicktime", text: false },
  webm: { kind: "video", mime: "video/webm", text: false },
};

export function classify(p: string): Kind {
  const base = p.split("/").pop() ?? p;
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  return TABLE[ext] ?? { kind: "other", mime: "application/octet-stream", text: false };
}
