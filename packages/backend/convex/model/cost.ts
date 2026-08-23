import type { ModelId } from "./ids.js";

interface Rate {
  /** USD per 1M tokens. */
  readonly input: number;
  readonly output: number;
}

/**
 * Anthropic list prices, USD per million tokens. Sonnet 5 carries an
 * introductory rate through 2026-08-31; this table records the standard rate,
 * so cost is over-reported rather than under-reported until then. Prices drift
 * — this table is the single place to correct them.
 */
const RATES: Record<ModelId, Rate> = {
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 3, output: 15 },
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
};

/** Cache writes cost ~1.25x the input rate; cache reads ~0.1x. */
const CACHE_WRITE_MULTIPLIER = 1.25;
const CACHE_READ_MULTIPLIER = 0.1;

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationTokens: number;
  readonly cacheReadTokens: number;
}

export function computeCostUsd(model: ModelId, usage: TokenUsage): number {
  const rate = RATES[model];
  const perToken = rate.input / 1_000_000;
  const outPerToken = rate.output / 1_000_000;

  const total =
    usage.inputTokens * perToken +
    usage.outputTokens * outPerToken +
    usage.cacheCreationTokens * perToken * CACHE_WRITE_MULTIPLIER +
    usage.cacheReadTokens * perToken * CACHE_READ_MULTIPLIER;

  // Sub-cent precision matters: a single Haiku title costs ~$0.00002.
  return Math.round(total * 1_000_000) / 1_000_000;
}

export const EMPTY_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
};
