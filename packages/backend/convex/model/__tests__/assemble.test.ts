import { describe, expect, it } from "vitest";
import { buildSystem, SCREENSHOT_DIRECTIVE, toAnthropicMessages } from "../assemble.js";

const persona = { userName: "Sorin", todayIso: "2026-08-23", platformNote: undefined };

describe("buildSystem — PRD §6.4 block order", () => {
  it("caches persona and skills but never memories", () => {
    const blocks = buildSystem(
      persona,
      [{ name: "Review", body: "Skip praise." }],
      ["Uses Convex"],
    );
    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.cache_control).toEqual({ type: "ephemeral" });
    expect(blocks[1]?.cache_control).toEqual({ type: "ephemeral" });
    // Memories change per message; caching them would invalidate the prefix on
    // every turn and defeat the skills cache above it.
    expect(blocks[2]?.cache_control).toBeUndefined();
  });

  it("keeps stable blocks first so the cached prefix is contiguous", () => {
    const blocks = buildSystem(persona, [{ name: "S", body: "b" }], ["m"]);
    expect(blocks[1]?.text).toContain("# Active Skills");
    expect(blocks[2]?.text).toContain("# What you remember");
  });

  it("omits absent sections rather than emitting empty blocks", () => {
    expect(buildSystem(persona, [], [])).toHaveLength(1);
    expect(buildSystem(persona, [{ name: "S", body: "b" }], [])).toHaveLength(2);
  });

  it("keeps the persona block byte-identical across turns", () => {
    // A timestamp or nonce here would silently zero the cache hit rate.
    expect(buildSystem(persona, [], [])[0]?.text).toBe(buildSystem(persona, [], [])[0]?.text);
  });

  it("concatenates multiple skills in activation order", () => {
    const blocks = buildSystem(
      persona,
      [
        { name: "First", body: "one" },
        { name: "Second", body: "two" },
      ],
      [],
    );
    const text = blocks[1]?.text ?? "";
    expect(text.indexOf("First")).toBeLessThan(text.indexOf("Second"));
  });
});

describe("toAnthropicMessages", () => {
  it("drops thinking blocks, which are not valid input for another model", () => {
    const out = toAnthropicMessages(
      [
        {
          role: "assistant",
          blocks: [
            { type: "thinking", thinking: "hmm" },
            { type: "text", text: "hi" },
          ],
        },
      ],
      undefined,
    );
    expect(out[0]?.content).toEqual([{ type: "text", text: "hi" }]);
  });

  it("skips a message with no replayable content instead of sending an empty array", () => {
    // An empty content array is a 400 from the API.
    const out = toAnthropicMessages(
      [{ role: "assistant", blocks: [{ type: "thinking", thinking: "x" }] }],
      undefined,
    );
    expect(out).toEqual([]);
  });

  it("prepends the collapse summary as a synthetic user/assistant pair", () => {
    const out = toAnthropicMessages(
      [{ role: "user", blocks: [{ type: "text", text: "now" }] }],
      "earlier stuff",
    );
    expect(out).toHaveLength(3);
    expect(out[0]?.role).toBe("user");
    expect(out[1]?.role).toBe("assistant");
    expect(JSON.stringify(out[0])).toContain("earlier stuff");
  });

  it("passes images through as url sources", () => {
    const out = toAnthropicMessages(
      [
        {
          role: "user",
          blocks: [{ type: "image", imageUrl: "https://x/y.webp", mimeType: "image/webp" }],
        },
      ],
      undefined,
    );
    expect(out[0]?.content).toEqual([
      { type: "text", text: SCREENSHOT_DIRECTIVE },
      { type: "image", source: { type: "url", url: "https://x/y.webp" } },
    ]);
  });

  it("PRD F5: the directive precedes the user's own caption and never touches assistant turns", () => {
    const out = toAnthropicMessages(
      [
        {
          role: "user",
          blocks: [
            { type: "image", imageUrl: "https://x/y.webp", mimeType: "image/webp" },
            { type: "text", text: "in Romanian please" },
          ],
        },
        { role: "assistant", blocks: [{ type: "text", text: "Sigur." }] },
      ],
      undefined,
    );
    expect(out[0]?.content).toMatchObject([
      { type: "text", text: SCREENSHOT_DIRECTIVE },
      { type: "image" },
      { type: "text", text: "in Romanian please" },
    ]);
    expect(out[1]?.content).toEqual([{ type: "text", text: "Sigur." }]);
  });
});
