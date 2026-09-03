import { describe, expect, it } from "vitest";
import { buildRetrievedTurn, selectChunks, sourcesOf, MIN_SCORE } from "../retrieval.js";
import { toAnthropicMessages, type StoredMessage } from "../assemble.js";

const chunk = (documentId: string, title: string, text: string, score: number) => ({
  documentId,
  title,
  text,
  score,
});

describe("selectChunks", () => {
  it("drops matches below the floor", () => {
    // Vector search ranks, it does not judge — without a floor every question
    // comes back with citations, including the ones the library cannot answer.
    const kept = selectChunks([
      chunk("a", "A", "strong", 0.9),
      chunk("b", "B", "noise", MIN_SCORE - 0.01),
    ]);
    expect(kept.map((c) => c.documentId)).toEqual(["a"]);
  });

  it("returns nothing when every match is weak", () => {
    expect(selectChunks([chunk("a", "A", "x", 0.1)])).toEqual([]);
  });

  it("orders by score and caps", () => {
    const kept = selectChunks(
      [chunk("a", "A", "x", 0.5), chunk("b", "B", "y", 0.9)],
      1,
    );
    expect(kept.map((c) => c.documentId)).toEqual(["b"]);
  });
});

describe("sourcesOf", () => {
  it("lists each document once, in first-cited order", () => {
    const sources = sourcesOf([
      chunk("b", "Beta", "1", 1),
      chunk("a", "Alpha", "2", 1),
      chunk("b", "Beta", "3", 1),
    ]);
    expect(sources).toEqual([
      { documentId: "b", title: "Beta" },
      { documentId: "a", title: "Alpha" },
    ]);
  });
});

describe("buildRetrievedTurn", () => {
  it("is absent when nothing was retrieved", () => {
    expect(buildRetrievedTurn([])).toBeNull();
  });

  it("numbers by document, so two chunks of one file share a citation", () => {
    const turn = buildRetrievedTurn([
      chunk("a", "Resume", "first", 1),
      chunk("a", "Resume", "second", 1),
      chunk("b", "Notes", "third", 1),
    ]);
    expect(turn).toContain("[1] Resume\nfirst");
    expect(turn).toContain("[1] Resume\nsecond");
    expect(turn).toContain("[2] Notes\nthird");
  });

  it("tells the model to admit a gap rather than fill it", () => {
    const turn = buildRetrievedTurn([chunk("a", "A", "x", 1)]) ?? "";
    expect(turn).toMatch(/do not contain the answer/);
  });
});

describe("where the retrieved block lands", () => {
  const history: StoredMessage[] = [
    { role: "user", blocks: [{ type: "text", text: "earlier" }] },
    { role: "assistant", blocks: [{ type: "text", text: "ok" }] },
    { role: "user", blocks: [{ type: "text", text: "the question" }] },
  ];

  it("rides on the last user turn, never the system array", () => {
    // The whole cache argument in one assertion: chunks change every message,
    // and the system array's leading blocks are cached. Anything volatile above
    // them invalidates the persona and skills prefix on every turn.
    const messages = toAnthropicMessages(history, undefined, undefined, "PASSAGES");
    const last = messages.at(-1);
    expect(last?.role).toBe("user");
    const texts = (last?.content as { text: string }[]).map((b) => b.text);
    expect(texts).toEqual(["the question", "PASSAGES"]);
  });

  it("leaves earlier turns untouched", () => {
    const messages = toAnthropicMessages(history, undefined, undefined, "PASSAGES");
    expect(JSON.stringify(messages[0])).not.toContain("PASSAGES");
  });

  it("keeps the language directive last, after the passages", () => {
    const messages = toAnthropicMessages(history, undefined, "pt", "PASSAGES");
    const texts = (messages.at(-1)?.content as { text: string }[]).map((b) => b.text);
    expect(texts[1]).toBe("PASSAGES");
    expect(texts[2]).toContain("Portuguese");
  });

  it("changes nothing when there was no retrieval", () => {
    const withNone = toAnthropicMessages(history, undefined, undefined, undefined);
    const withEmpty = toAnthropicMessages(history, undefined, undefined, "");
    expect(withEmpty).toEqual(withNone);
  });
});
