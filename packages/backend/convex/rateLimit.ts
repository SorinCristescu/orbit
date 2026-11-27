import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError } from "convex/values";
import { components } from "./_generated/api.js";
import type { ActionCtx, MutationCtx } from "./_generated/server.js";
import type { Id } from "./_generated/dataModel.js";

/**
 * PRD §10 lists an unbounded `askClaude` as a high-severity cost risk. Limits
 * are per user, token-bucket so a burst is allowed but a sustained loop is not.
 * Numbers come from PRD §8's heavy-use profile (60 messages/day) with headroom.
 */
export const rateLimiter = new RateLimiter(components.rateLimiter, {
  ask: { kind: "token bucket", rate: 40, period: HOUR, capacity: 12 },
  transcribe: { kind: "token bucket", rate: 120, period: HOUR, capacity: 20 },
  speak: { kind: "token bucket", rate: 60, period: HOUR, capacity: 10 },
  // Uploads are cheap individually but a runaway capture hotkey is not.
  upload: { kind: "token bucket", rate: 120, period: HOUR, capacity: 30 },
  mintScribeToken: { kind: "token bucket", rate: 30, period: MINUTE, capacity: 5 },
  // One ingest embeds every chunk of a document in a couple of calls; the cap
  // is about a runaway re-ingest loop, not normal use.
  embed: { kind: "token bucket", rate: 200, period: HOUR, capacity: 40 },
  // One cheap Haiku call over composer text; generous, but not a loop.
  restoreText: { kind: "token bucket", rate: 240, period: HOUR, capacity: 30 },
  // The listening assistant: one Haiku call per pause after the other person
  // speaks, and an answer per question heard. Separate from `ask` so an hour of
  // meeting cannot spend the chat's budget.
  listenDetect: { kind: "token bucket", rate: 600, period: HOUR, capacity: 60 },
  askOverheard: { kind: "token bucket", rate: 120, period: HOUR, capacity: 20 },
});

export type LimitName =
  | "ask"
  | "transcribe"
  | "speak"
  | "upload"
  | "mintScribeToken"
  | "embed"
  | "restoreText"
  | "listenDetect"
  | "askOverheard";

/**
 * Throws a structured error carrying `retryAfter` so a client can back off
 * programmatically instead of guessing.
 */
export async function enforceLimit(
  ctx: ActionCtx | MutationCtx,
  name: LimitName,
  userId: Id<"users">,
): Promise<void> {
  const status = await rateLimiter.limit(ctx, name, { key: userId });
  if (!status.ok) {
    throw new ConvexError({
      code: "RATE_LIMITED",
      message: "You are going faster than the rate limit allows. Try again shortly.",
      retryAfter: status.retryAfter,
    });
  }
}
