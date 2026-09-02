import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server.js";
import { requireUser } from "./lib/identity.js";

/**
 * PRD §5 F3(b). Nothing is written here without the user's explicit act:
 * `/remember …` in the composer, or ⌥↵ on a proposal (AC2). The model never
 * gets a write path.
 *
 * ponytail: retrieval is "all of them" (lib/context.ts), correct for one user
 * with tens of facts. Fill `embedding` and switch to the vector index when the
 * memories block starts costing real tokens.
 */

const MAX_LENGTH = 500;

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("memories"),
      text: v.string(),
      confirmedAt: v.number(),
      sourceThreadId: v.optional(v.id("threads")),
    }),
  ),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("memories")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .order("desc")
      .collect();
    return rows.map(({ _id, text, confirmedAt, sourceThreadId }) => ({
      _id,
      text,
      confirmedAt,
      ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
    }));
  },
});

export const remember = mutation({
  args: { text: v.string(), sourceThreadId: v.optional(v.id("threads")) },
  returns: v.id("memories"),
  handler: async (ctx, { text, sourceThreadId }) => {
    const user = await requireUser(ctx);
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_LENGTH) {
      throw new ConvexError({ code: "BAD_MEMORY", message: `A memory is 1–${MAX_LENGTH} characters.` });
    }
    return await ctx.db.insert("memories", {
      userId: user._id,
      text: trimmed,
      confirmedAt: Date.now(),
      ...(sourceThreadId === undefined ? {} : { sourceThreadId }),
    });
  },
});

export const remove = mutation({
  args: { memoryId: v.id("memories") },
  returns: v.null(),
  handler: async (ctx, { memoryId }) => {
    const user = await requireUser(ctx);
    const row = await ctx.db.get(memoryId);
    if (row === null || row.userId !== user._id) {
      throw new ConvexError({ code: "MEMORY_NOT_FOUND", message: "Memory not found." });
    }
    await ctx.db.delete(memoryId);
    return null;
  },
});
