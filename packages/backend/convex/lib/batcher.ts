/**
 * PRD §3.2 / §10: LLM deltas reach the DB in batches, never one mutation per
 * token. Thousands of writes per answer would wreck both the bandwidth bill and
 * the rate limits, and the other devices cannot perceive the difference — four
 * updates a second already reads as smooth at reading speed.
 *
 * Pure and clock-injectable so the boundary conditions are testable without
 * timers or a live stream.
 */
export const FLUSH_INTERVAL_MS = 250;
export const FLUSH_TOKEN_COUNT = 80;
/**
 * Anthropic does not stream one token per SSE delta. Measured against the live
 * API, a single `text_delta` carried ~140 characters (~35 tokens), so counting
 * deltas would have made the 80-token rule fire at ~2800 tokens and never bind.
 * Characters divided by this is the standard English token approximation and is
 * an order of magnitude closer to what the PRD's rule actually means.
 */
export const CHARS_PER_TOKEN = 4;

export interface DeltaBatcherOptions {
  readonly onFlush: (text: string) => Promise<void>;
  readonly intervalMs?: number;
  readonly tokenCount?: number;
  /** Injectable for tests; defaults to wall clock. */
  readonly now?: () => number;
}

export class DeltaBatcher {
  #buffer = "";
  #pendingTokens = 0;
  #lastFlushAt: number;
  #flushCount = 0;

  readonly #onFlush: (text: string) => Promise<void>;
  readonly #intervalMs: number;
  readonly #tokenCount: number;
  readonly #now: () => number;

  constructor(options: DeltaBatcherOptions) {
    this.#onFlush = options.onFlush;
    this.#intervalMs = options.intervalMs ?? FLUSH_INTERVAL_MS;
    this.#tokenCount = options.tokenCount ?? FLUSH_TOKEN_COUNT;
    this.#now = options.now ?? Date.now;
    this.#lastFlushAt = this.#now();
  }

  /**
   * One call per SSE text_delta. Deltas are chunks, not tokens, so the pending
   * count is estimated from characters — cheap, and close enough for a flush
   * heuristic without tokenising mid-stream.
   */
  async push(delta: string): Promise<void> {
    if (delta.length === 0) return;
    this.#buffer += delta;
    this.#pendingTokens += Math.max(1, Math.round(delta.length / CHARS_PER_TOKEN));

    const elapsed = this.#now() - this.#lastFlushAt;
    if (this.#pendingTokens >= this.#tokenCount || elapsed >= this.#intervalMs) {
      await this.flush();
    }
  }

  /** Writes whatever is buffered. No-op when empty, so it is safe to call in a finally. */
  async flush(): Promise<void> {
    if (this.#buffer.length === 0) {
      this.#lastFlushAt = this.#now();
      return;
    }
    const text = this.#buffer;
    this.#buffer = "";
    this.#pendingTokens = 0;
    this.#lastFlushAt = this.#now();
    this.#flushCount += 1;
    await this.#onFlush(text);
  }

  get pendingText(): string {
    return this.#buffer;
  }

  get flushCount(): number {
    return this.#flushCount;
  }
}
