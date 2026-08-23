import { v } from "convex/values";
import type { ModelId } from "./ids.js";

/**
 * PRD §5 F1 AC1 (<1.5s to first text) and answer quality pull in opposite
 * directions, so this is exposed to the user rather than decided here.
 * Measured through the full stack on Sonnet: adaptive thinking ~2100ms to
 * first text, thinking off ~1300ms.
 */
export const thinkingMode = v.union(v.literal("off"), v.literal("adaptive"));
export const effortLevel = v.union(
  v.literal("low"),
  v.literal("medium"),
  v.literal("high"),
  v.literal("xhigh"),
  v.literal("max"),
);

export type ThinkingMode = "off" | "adaptive";
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max";

export interface ReasoningSettings {
  readonly thinking: ThinkingMode;
  readonly effort: EffortLevel;
}

/**
 * Per PRD §5 F2's taxonomy: Opus is the deliberate ⌘1 "think hard" choice, so
 * it thinks by default; Sonnet is the everyday default and must feel instant.
 */
export function defaultReasoningFor(model: ModelId): ReasoningSettings {
  if (model === "claude-opus-5") return { thinking: "adaptive", effort: "high" };
  return { thinking: "off", effort: "medium" };
}

/**
 * Not every combination the UI can express is legal. Anthropic rejects
 * `thinking: disabled` at effort `xhigh`/`max` with a 400, so that pairing is
 * clamped here rather than allowed to fail mid-answer.
 */
export function reconcile(
  model: ModelId,
  requested: Partial<ReasoningSettings>,
): ReasoningSettings {
  const base = defaultReasoningFor(model);
  const thinking = requested.thinking ?? base.thinking;
  let effort = requested.effort ?? base.effort;

  if (thinking === "off" && (effort === "xhigh" || effort === "max")) {
    effort = "high";
  }
  return { thinking, effort };
}
