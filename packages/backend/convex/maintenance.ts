import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";

/** A generation that has not progressed in this long is not coming back. */
const STALL_TIMEOUT_MS = 5 * 60 * 1000;
const REAP_BATCH = 50;

export const reapStalled = internalAction({
  args: {},
  returns: v.object({ reaped: v.number() }),
  // Explicit annotation breaks the cross-file inference cycle Convex
  // creates between `internal.*` and the handlers it references.
  handler: async (ctx): Promise<{ reaped: number }> => {
    const ids: Id<"messages">[] = await ctx.runQuery(internal.messages.findStale, {
      olderThanMs: Date.now() - STALL_TIMEOUT_MS,
      limit: REAP_BATCH,
    });
    for (const messageId of ids) {
      await ctx.runMutation(internal.maintenance.markStalled, { messageId });
    }
    return { reaped: ids.length };
  },
});

export const markStalled = internalMutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return null;
    if (message.status === "complete" || message.status === "error") return null;

    const hasText = message.content.some((b) => b.type === "text" && b.text.length > 0);
    // Partial text is worth keeping and marking truncated; an empty row is a
    // clean failure the user can retry.
    await ctx.db.patch(
      messageId,
      hasText
        ? { status: "complete", stopReason: "interrupted" }
        : { status: "error", error: "The answer was interrupted before it started. Retry." },
    );
    return null;
  },
});
