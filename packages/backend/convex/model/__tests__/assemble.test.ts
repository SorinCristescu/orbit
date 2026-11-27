import { describe, expect, it } from "vitest";
import {
  buildPersonaBlock,
  buildSystem,
  SCREENSHOT_DIRECTIVE,
  toAnthropicMessages,
  OVERHEARD_DIRECTIVE,
} from "../assemble.js";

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

describe("answer language — per-thread output language override", () => {
  // Anchored to the *latest* message on purpose: phrased as "the language the
  // user used", the rule lost to the standing bilingual hint and answered an
  // English question in Romanian.
  const mirrorLine = "Reply in the language of their most recent message";
  const last = (language?: "auto" | "ro" | "pt") =>
    buildSystem(
      { ...persona, ...(language === undefined ? {} : { answerLanguage: language }) },
      [],
      [],
    ).at(-1)?.text ?? "";

  it("keeps the mirror-language rule when no language is chosen", () => {
    expect(buildPersonaBlock(persona)).toContain(mirrorLine);
    expect(buildPersonaBlock({ ...persona, answerLanguage: "auto" })).toContain(mirrorLine);
    // Auto must add no extra block at all, or every thread pays for the default.
    expect(buildSystem(persona, [], [])).toHaveLength(1);
  });

  it("drops the mirror rule from the persona once a language is chosen", () => {
    // Two competing language rules would leave the model to pick a winner.
    expect(buildPersonaBlock({ ...persona, answerLanguage: "pt" })).not.toContain(mirrorLine);
  });

  it("puts the language directive in the final block, closest to the conversation", () => {
    const blocks = buildSystem({ ...persona, answerLanguage: "pt" }, [{ name: "S", body: "b" }], ["m"]);
    expect(blocks).toHaveLength(4);
    expect(blocks.at(-1)?.text).toContain("Portuguese");
  });

  it("overrides the user's language and the thread's earlier replies", () => {
    // The actual failure: a Romanian question in a Romanian thread still pulled
    // Romanian answers, because nothing said the instruction outranks momentum.
    const text = last("pt");
    expect(text).toContain("regardless");
    expect(text).toContain("earlier");
  });

  it("keeps code and technical terms in English whatever the answer language", () => {
    expect(last("pt")).toContain("English");
  });

  it("leaves the cached persona prefix untouched by the directive", () => {
    // The language block is last and uncached, so skills stay cacheable.
    const blocks = buildSystem({ ...persona, answerLanguage: "pt" }, [{ name: "S", body: "b" }], []);
    expect(blocks[1]?.cache_control).toEqual({ type: "ephemeral" });
    expect(blocks.at(-1)?.cache_control).toBeUndefined();
  });
});

describe("answer language — the per-turn reminder that actually holds", () => {
  const romanianThread = [
    { role: "user" as const, blocks: [{ type: "text" as const, text: "spune ceva" }] },
    { role: "assistant" as const, blocks: [{ type: "text" as const, text: "Salut, Sorin!" }] },
    { role: "user" as const, blocks: [{ type: "text" as const, text: "Care este capitala Frantei?" }] },
  ];

  it("adds nothing when the language is auto", () => {
    const plain = toAnthropicMessages(romanianThread, undefined);
    expect(toAnthropicMessages(romanianThread, undefined, "auto")).toEqual(plain);
    expect(toAnthropicMessages(romanianThread, undefined, undefined)).toEqual(plain);
  });

  it("puts the reminder on the last user turn, where nothing outranks it", () => {
    // The real failure: a system-prompt rule sits before the whole
    // conversation, so a thread full of Romanian answers won it.
    const messages = toAnthropicMessages(romanianThread, undefined, "pt");
    const last = messages.at(-1);
    expect(last?.role).toBe("user");
    const text = (last?.content as { type: string; text?: string }[])
      .map((b) => b.text ?? "")
      .join(" ");
    expect(text).toContain("Portuguese");
    // The user's own words must survive alongside the reminder.
    expect(text).toContain("Care este capitala Frantei?");
  });

  it("leaves earlier turns untouched so the replayed history stays honest", () => {
    const messages = toAnthropicMessages(romanianThread, undefined, "pt");
    const first = (messages[0]?.content as { text?: string }[]).map((b) => b.text ?? "").join(" ");
    expect(first).toBe("spune ceva");
  });
});

describe("toAnthropicMessages — overheard questions", () => {
  it("a message without an excerpt replays exactly as before", () => {
    const stored = [{ role: "user" as const, blocks: [{ type: "text" as const, text: "salut" }] }];
    expect(toAnthropicMessages(stored, undefined)).toEqual([
      { role: "user", content: [{ type: "text", text: "salut" }] },
    ]);
  });

  it("puts the conversation before the question, labelled as overheard", () => {
    const out = toAnthropicMessages(
      [
        {
          role: "user",
          excerpt: "Interlocutor: Cât costă integrarea?",
          blocks: [{ type: "text", text: "Cât costă integrarea cu sistemul lor?" }],
        },
      ],
      undefined,
    );
    const blocks = out[0]?.content as { type: string; text?: string }[];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.text).toContain(OVERHEARD_DIRECTIVE);
    expect(blocks[0]?.text).toContain("Interlocutor: Cât costă integrarea?");
    expect(blocks[1]?.text).toBe("Cât costă integrarea cu sistemul lor?");
  });

  it("an overheard question with a screenshot uses its own framing, not the solve-this directive", () => {
    const out = toAnthropicMessages(
      [
        {
          role: "user",
          excerpt: "Interlocutor: Ce zici de graficul ăsta?",
          blocks: [
            { type: "image", imageUrl: "https://x/y.webp", mimeType: "image/webp" },
            { type: "text", text: "Ce părere am despre grafic?" },
          ],
        },
      ],
      undefined,
    );
    const text = JSON.stringify(out[0]?.content);
    expect(text).not.toContain(SCREENSHOT_DIRECTIVE);
    expect(text).toContain("screenshot");
  });
});
