import { describe, expect, it } from "vitest";
import { hasUnbalancedFence, stripCodeForSpeech } from "../text.js";

describe("stripCodeForSpeech — PRD §5 F7 AC3", () => {
  it("replaces a fenced block rather than reading it character by character", () => {
    const out = stripCodeForSpeech("Here you go:\n```ts\nconst x = 1;\n```\nThat's it.");
    expect(out).not.toContain("const x");
    expect(out).toContain("code block skipped");
    expect(out).toContain("That's it.");
  });

  it("handles several blocks and tilde fences", () => {
    const out = stripCodeForSpeech("a\n```\nx\n```\nb\n~~~\ny\n~~~\nc");
    expect(out).not.toMatch(/\bx\b|\by\b/);
    expect(out).toContain("a");
    expect(out).toContain("c");
  });

  it("removes inline code and markdown emphasis that would be vocalised", () => {
    expect(stripCodeForSpeech("Use `npm i` and **be careful**")).toBe("Use and be careful");
  });

  it("keeps link text but drops the url", () => {
    expect(stripCodeForSpeech("See [the docs](https://example.com/x)")).toBe("See the docs");
  });

  it("leaves Romanian diacritics untouched", () => {
    const ro = "Hai să facem un refactor la componenta asta.";
    expect(stripCodeForSpeech(ro)).toBe(ro);
  });

  it("returns empty for an all-code message so the caller can refuse", () => {
    expect(
      stripCodeForSpeech("```\nonly code\n```")
        .replace(/\(code block skipped\)/, "")
        .trim(),
    ).toBe("");
  });

  it("flags an unterminated fence, which would swallow the rest of the answer", () => {
    expect(hasUnbalancedFence("text ```ts\nconst x = 1;")).toBe(true);
    expect(hasUnbalancedFence("text ```ts\nconst x = 1;\n```")).toBe(false);
  });
});
