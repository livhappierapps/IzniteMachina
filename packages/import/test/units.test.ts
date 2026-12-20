import { describe, expect, it } from "vitest";
import { classify, conversationHash, isJunkPath, parseConversations, safeEntryPath, titleFromPath } from "../src/index.js";

describe("paths", () => {
  it.each([
    ["a/b.txt", "a/b.txt"],
    ["./a//b.txt", "a/b.txt"],
    ["a\\b.txt", "a/b.txt"],
    ["../x", null],
    ["a/../../x", null],
    ["/etc/passwd", null],
    ["C:/x", null],
    ["a\0b", null],
  ])("safeEntryPath(%j) = %j", (input, out) => expect(safeEntryPath(input)).toBe(out));

  it("spots junk and builds titles", () => {
    expect(isJunkPath("__MACOSX/a/._b.jpg")).toBe(true);
    expect(isJunkPath("x/Thumbs.db")).toBe(true);
    expect(isJunkPath("x/real.jpg")).toBe(false);
    expect(titleFromPath("photos/2024/Beach Day.jpg")).toBe("Beach Day");
    expect(titleFromPath(".hidden")).toBe(".hidden");
  });

  it("classifies by extension", () => {
    expect(classify("A.JPG").kind).toBe("image");
    expect(classify("song.m4a").mime).toBe("audio/mp4");
    expect(classify("README").kind).toBe("other");
  });
});

describe("conversations", () => {
  it("parses a Claude-style export and ignores non-chat JSON", () => {
    const claude = [{ name: "Plan", chat_messages: [{ sender: "human", text: "hi" }, { sender: "assistant", content: [{ type: "text", text: "hello" }] }] }];
    const [c] = parseConversations(claude);
    expect(c?.title).toBe("Plan");
    expect(c?.messages.map((m) => m.content)).toEqual(["hi", "hello"]);
    expect(parseConversations({ theme: "neon" })).toEqual([]);
    expect(parseConversations([1, 2, 3])).toEqual([]);
  });

  it("titles untitled chats from the first user message, and hashes stably", () => {
    const [c] = parseConversations({ messages: [{ role: "user", content: "remember the blue door" }] });
    expect(c?.title).toBe("remember the blue door");
    const [d] = parseConversations({ messages: [{ role: "user", content: "remember the blue door" }] });
    expect(conversationHash(c!)).toBe(conversationHash(d!));
  });
});
