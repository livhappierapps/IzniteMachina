import { createHash } from "node:crypto";

/**
 * Parsers for AI-chat exports (Grok, ChatGPT `conversations.json`, Claude,
 * Gemini and similar). They are deliberately forgiving: exporters change their
 * shapes often, so we look for messages under many known keys.
 */

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  at: string | null;
}

export interface Conversation {
  title: string;
  messages: ChatMessage[];
  startedAt: string | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function toRole(v: unknown): ChatMessage["role"] | null {
  if (isObj(v)) v = v.role ?? v.name;
  if (typeof v !== "string") return null;
  const s = v.toLowerCase();
  if (s === "user" || s === "human" || s === "me") return "user";
  if (["assistant", "ai", "bot", "model", "grok", "claude", "chatgpt", "gemini"].includes(s)) return "assistant";
  return null;
}

export function extractText(v: unknown, depth = 0): string {
  if (depth > 6) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => extractText(x, depth + 1)).filter(Boolean).join("\n").trim();
  if (isObj(v)) {
    for (const k of ["text", "value", "content", "body", "message", "response", "transcription", "caption"]) {
      const inner = v[k];
      if (typeof inner === "string" && inner.trim()) return inner;
    }
    if (Array.isArray(v.parts)) return extractText(v.parts, depth + 1);
    if (Array.isArray(v.content)) return extractText(v.content, depth + 1);
  }
  return "";
}

function toIso(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    // seconds vs milliseconds
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (isObj(v) && "$date" in v) return toIso(v.$date);
  return null;
}

function parseMessage(raw: unknown): ChatMessage | null {
  if (!isObj(raw)) return null;
  // ChatGPT wraps in {message: {...}}, Grok sometimes in {response: {...}}
  const inner = isObj(raw.message) ? raw.message : isObj(raw.response) ? raw.response : raw;
  const role = toRole(inner.role ?? inner.author ?? inner.sender ?? raw.sender ?? raw.role ?? raw.author);
  if (!role) return null;
  const content = extractText(
    inner.content ?? inner.text ?? inner.message ?? inner.body ?? inner.response ?? raw.text ?? raw.transcription,
  ).trim();
  if (!content) return null;
  const at = toIso(inner.create_time ?? inner.createTime ?? inner.created_at ?? inner.timestamp ?? raw.create_time ?? raw.createTime ?? raw.timestamp);
  return { role, content, at };
}

const MESSAGE_KEYS = ["messages", "chat_messages", "turns", "responses", "history", "exchanges", "items", "entries", "dialogue", "thread"];

export function parseConversation(raw: unknown): Conversation | null {
  if (!isObj(raw)) return null;
  // Grok wraps a conversation as {conversation: {...}, responses: [...]}
  const meta = isObj(raw.conversation) ? raw.conversation : raw;
  let list: unknown[] = [];
  for (const k of MESSAGE_KEYS) {
    const v = raw[k];
    if (Array.isArray(v) && v.length) {
      list = v;
      break;
    }
  }
  if (!list.length && isObj(raw.mapping)) {
    // ChatGPT: object-of-nodes; order by create_time where present
    list = Object.values(raw.mapping).sort((a, b) => {
      const ta = isObj(a) && isObj(a.message) ? Number(a.message.create_time ?? 0) : 0;
      const tb = isObj(b) && isObj(b.message) ? Number(b.message.create_time ?? 0) : 0;
      return ta - tb;
    });
  }
  const messages = list.map(parseMessage).filter((m): m is ChatMessage => m !== null);
  if (!messages.length) return null;
  const titleRaw = [meta.title, meta.name, raw.title, raw.name].find((t) => typeof t === "string" && t.trim()) as
    | string
    | undefined;
  const title = (titleRaw ?? messages.find((m) => m.role === "user")?.content ?? "Imported conversation")
    .trim()
    .slice(0, 200);
  const startedAt =
    toIso(meta.create_time ?? meta.createTime ?? meta.created_at ?? raw.create_time ?? raw.created_at) ??
    messages[0]?.at ??
    null;
  return { title, messages, startedAt };
}

/** Find a list of conversations in any top-level JSON shape. Returns [] if it doesn't look like chat data. */
export function parseConversations(json: unknown): Conversation[] {
  let candidates: unknown[] = [];
  if (Array.isArray(json)) candidates = json;
  else if (isObj(json)) {
    for (const k of ["conversations", "chats", "data", "items"]) {
      const v = json[k];
      if (Array.isArray(v)) {
        candidates = v;
        break;
      }
    }
    if (!candidates.length) {
      const single = parseConversation(json);
      return single ? [single] : [];
    }
  }
  return candidates.map(parseConversation).filter((c): c is Conversation => c !== null);
}

export function renderTranscript(c: Conversation): string {
  return c.messages.map((m) => `${m.role === "user" ? "You" : "AI"}: ${m.content}`).join("\n\n");
}

/** Content hash so the same conversation from two different zips dedupes. */
export function conversationHash(c: Conversation): string {
  const canonical = JSON.stringify([c.title, c.messages.map((m) => [m.role, m.content])]);
  return createHash("sha256").update(canonical).digest("hex");
}
