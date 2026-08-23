import { v } from "convex/values";

/**
 * Storage literals, exactly as pinned in PRD §4. These strings live in every
 * `threads.model` and `messages.model` row, so they are effectively permanent.
 */
export const MODEL_IDS = ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5-20251001"] as const;

export type ModelId = (typeof MODEL_IDS)[number];

export const modelId = v.union(
  v.literal("claude-opus-5"),
  v.literal("claude-sonnet-5"),
  v.literal("claude-haiku-4-5-20251001"),
);

export const DEFAULT_MODEL: ModelId = "claude-sonnet-5";
/** PRD §5 F2: Haiku for titles, skill classification, cheap summarisation. */
export const CHEAP_MODEL: ModelId = "claude-haiku-4-5-20251001";

/**
 * Storage literal -> Anthropic wire id. These are deliberately not the same
 * type: PRD §4 pins a dated Haiku literal, but the API rejects date-suffixed
 * ids. Keeping the mapping here means a vendor rename costs one line rather
 * than a migration across every stored row.
 */
const WIRE_MODEL: Record<ModelId, string> = {
  "claude-opus-5": "claude-opus-5",
  "claude-sonnet-5": "claude-sonnet-5",
  "claude-haiku-4-5-20251001": "claude-haiku-4-5",
};

export function wireModel(id: ModelId): string {
  return WIRE_MODEL[id];
}

export function isModelId(value: string): value is ModelId {
  return (MODEL_IDS as readonly string[]).includes(value);
}

/** PRD §5 F2: Opus is deliberate, Sonnet is the default, Haiku is machinery. */
export const MODEL_LABELS: Record<ModelId, string> = {
  "claude-opus-5": "Opus 5",
  "claude-sonnet-5": "Sonnet 5",
  "claude-haiku-4-5-20251001": "Haiku 4.5",
};

/** Max output tokens per request. Streaming, so these can be generous. */
export const MAX_OUTPUT_TOKENS = 64_000;
/** PRD §5 F3(a): collapse the oldest half of a thread above this. */
export const CONTEXT_COLLAPSE_THRESHOLD_TOKENS = 120_000;
