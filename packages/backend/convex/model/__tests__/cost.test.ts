import { describe, expect, it } from "vitest";
import { EMPTY_USAGE, computeCostUsd } from "../cost.js";

describe("computeCostUsd", () => {
  it("prices a plain Sonnet turn from the published rates", () => {
    expect(
      computeCostUsd("claude-sonnet-5", {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
      }),
    ).toBeCloseTo(18, 5);
  });

  it("charges cache reads at a tenth of the input rate", () => {
    const read = computeCostUsd("claude-opus-5", { ...EMPTY_USAGE, cacheReadTokens: 1_000_000 });
    const fresh = computeCostUsd("claude-opus-5", { ...EMPTY_USAGE, inputTokens: 1_000_000 });
    expect(read).toBeCloseTo(fresh * 0.1, 5);
  });

  it("charges cache writes at 1.25x, so caching loses money on a single turn", () => {
    const write = computeCostUsd("claude-opus-5", {
      ...EMPTY_USAGE,
      cacheCreationTokens: 1_000_000,
    });
    const fresh = computeCostUsd("claude-opus-5", { ...EMPTY_USAGE, inputTokens: 1_000_000 });
    expect(write).toBeCloseTo(fresh * 1.25, 5);
  });

  it("keeps sub-cent precision: a Haiku title must not round to zero", () => {
    const title = computeCostUsd("claude-haiku-4-5-20251001", {
      inputTokens: 500,
      outputTokens: 12,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    });
    expect(title).toBeGreaterThan(0);
    expect(title).toBeLessThan(0.001);
  });

  it("is zero for an errored turn that produced nothing", () => {
    expect(computeCostUsd("claude-opus-5", EMPTY_USAGE)).toBe(0);
  });

  it("ranks the models in the expected order for identical usage", () => {
    const usage = {
      inputTokens: 10_000,
      outputTokens: 1_000,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    };
    expect(computeCostUsd("claude-haiku-4-5-20251001", usage)).toBeLessThan(
      computeCostUsd("claude-sonnet-5", usage),
    );
    expect(computeCostUsd("claude-sonnet-5", usage)).toBeLessThan(
      computeCostUsd("claude-opus-5", usage),
    );
  });
});
