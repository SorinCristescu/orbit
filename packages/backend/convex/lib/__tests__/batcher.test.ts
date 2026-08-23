import { describe, expect, it } from "vitest";
import { CHARS_PER_TOKEN, DeltaBatcher, FLUSH_INTERVAL_MS, FLUSH_TOKEN_COUNT } from "../batcher.js";

/** One push of this length counts as exactly one token. */
const ONE_TOKEN = "x".repeat(CHARS_PER_TOKEN);

function harness(startAt = 0) {
  let clock = startAt;
  const writes: string[] = [];
  const batcher = new DeltaBatcher({
    onFlush: async (text) => {
      writes.push(text);
    },
    now: () => clock,
  });
  return { batcher, writes, advance: (ms: number) => (clock += ms) };
}

describe("DeltaBatcher", () => {
  it("does not write before either threshold is reached", async () => {
    const { batcher, writes } = harness();
    for (let i = 0; i < FLUSH_TOKEN_COUNT - 1; i++) await batcher.push(ONE_TOKEN);
    expect(writes).toEqual([]);
  });

  it("flushes exactly at the 80th token, not the 79th or 81st", async () => {
    const { batcher, writes } = harness();
    for (let i = 0; i < FLUSH_TOKEN_COUNT - 1; i++) await batcher.push(ONE_TOKEN);
    expect(writes).toHaveLength(0);
    await batcher.push(ONE_TOKEN);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toBe(ONE_TOKEN.repeat(FLUSH_TOKEN_COUNT));
  });

  it("counts characters, not deltas: one fat chunk can trip the rule alone", async () => {
    // Measured against the live API a single text_delta carried ~140 chars.
    // Counting deltas would have made this take 80 chunks instead of one.
    const { batcher, writes } = harness();
    await batcher.push("y".repeat(FLUSH_TOKEN_COUNT * CHARS_PER_TOKEN));
    expect(writes).toHaveLength(1);
  });

  it("treats a realistic ~140-char delta as ~35 tokens, not 1", async () => {
    const { batcher, writes } = harness();
    // Three such deltas is ~105 tokens, so the rule binds before the fourth.
    for (let i = 0; i < 3; i++) await batcher.push("z".repeat(140));
    expect(writes.length).toBeGreaterThanOrEqual(1);
  });

  it("flushes on the 250ms boundary even with a single token pending", async () => {
    const { batcher, writes, advance } = harness();
    await batcher.push("a");
    expect(writes).toHaveLength(0);
    advance(FLUSH_INTERVAL_MS);
    await batcher.push("b");
    expect(writes).toEqual(["ab"]);
  });

  it("uses whichever threshold arrives first", async () => {
    const { batcher, writes, advance } = harness();
    // Fast stream: token count wins, elapsed time never reaches the interval.
    for (let i = 0; i < FLUSH_TOKEN_COUNT; i++) {
      advance(1);
      await batcher.push(ONE_TOKEN);
    }
    expect(writes).toHaveLength(1);
  });

  it("never loses the tail: flush() writes the remainder", async () => {
    const { batcher, writes } = harness();
    await batcher.push("tail");
    await batcher.flush();
    expect(writes).toEqual(["tail"]);
    expect(batcher.pendingText).toBe("");
  });

  it("flush() on an empty buffer is a no-op, so a finally block is safe", async () => {
    const { batcher, writes } = harness();
    await batcher.flush();
    await batcher.flush();
    expect(writes).toEqual([]);
  });

  it("concatenation across flushes reconstructs the stream exactly", async () => {
    const { batcher, writes, advance } = harness();
    const tokens = Array.from({ length: 500 }, (_, i) => `t${i} `);
    for (const t of tokens) {
      advance(3);
      await batcher.push(t);
    }
    await batcher.flush();
    expect(writes.join("")).toBe(tokens.join(""));
  });

  it("keeps 500 tokens well under one write per token", async () => {
    const { batcher, advance } = harness();
    for (let i = 0; i < 500; i++) {
      advance(3);
      await batcher.push(ONE_TOKEN);
    }
    await batcher.flush();
    // 500 tokens at 3ms each = 1500ms => bounded by both rules, never per-token.
    expect(batcher.flushCount).toBeLessThanOrEqual(500 / FLUSH_TOKEN_COUNT + 8);
    expect(batcher.flushCount).toBeGreaterThan(1);
  });
});
