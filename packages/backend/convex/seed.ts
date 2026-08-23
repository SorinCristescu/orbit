import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server.js";
import { defaultPreferences } from "./lib/defaults.js";
import { DEFAULT_MODEL, modelId } from "./model/ids.js";

/**
 * Development seeding. Every export here is `internal`, so none of it is
 * reachable from a client — only from the CLI or dashboard, both of which
 * already require deploy credentials.
 */
export const seedUser = internalMutation({
  args: { clerkId: v.string(), email: v.string(), name: v.optional(v.string()) },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", args.clerkId))
      .unique();
    if (existing !== null) return existing._id;
    return await ctx.db.insert("users", { ...args, preferences: defaultPreferences() });
  },
});

export const seedThread = internalMutation({
  args: { userId: v.id("users"), title: v.string(), model: v.optional(modelId) },
  returns: v.id("threads"),
  handler: async (ctx, { userId, title, model }) => {
    return await ctx.db.insert("threads", {
      userId,
      title,
      model: model ?? DEFAULT_MODEL,
      activeSkillIds: [],
      pinned: false,
      archived: false,
      lastMessageAt: Date.now(),
      tokenTotals: { input: 0, output: 0, cacheRead: 0 },
    });
  },
});

export const seedUserMessage = internalMutation({
  args: { threadId: v.id("threads"), userId: v.id("users"), text: v.string() },
  returns: v.id("messages"),
  handler: async (ctx, { threadId, userId, text }) => {
    const id = await ctx.db.insert("messages", {
      threadId,
      userId,
      role: "user",
      content: [{ type: "text", text }],
      status: "complete",
      source: "keyboard",
    });
    await ctx.db.patch(threadId, { lastMessageAt: Date.now() });
    return id;
  },
});

export const seedKeyterms = internalMutation({
  args: { userId: v.id("users"), keyterms: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { userId, keyterms }) => {
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    await ctx.db.patch(userId, {
      preferences: { ...user.preferences, sttKeyterms: keyterms },
    });
    return null;
  },
});

/** Read-back used by the verification script to assert persisted state. */
export const inspectThread = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.object({
    title: v.string(),
    tokenTotals: v.object({ input: v.number(), output: v.number(), cacheRead: v.number() }),
    messages: v.array(
      v.object({
        role: v.string(),
        status: v.string(),
        text: v.string(),
        blockCount: v.number(),
        stopReason: v.optional(v.string()),
        costUsd: v.optional(v.number()),
        error: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.db.get(threadId);
    if (thread === null) throw new Error("Thread not found");
    const rows = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("asc")
      .take(200);

    return {
      title: thread.title,
      tokenTotals: thread.tokenTotals,
      messages: rows.map((m) => ({
        role: m.role,
        status: m.status,
        text: m.content
          .filter((b) => b.type === "text")
          .map((b) => (b.type === "text" ? b.text : ""))
          .join(""),
        blockCount: m.content.length,
        ...(m.stopReason === undefined ? {} : { stopReason: m.stopReason }),
        ...(m.usage === undefined ? {} : { costUsd: m.usage.costUsd }),
        ...(m.error === undefined ? {} : { error: m.error }),
      })),
    };
  },
});

export const wipe = internalMutation({
  args: { clerkId: v.string() },
  returns: v.null(),
  handler: async (ctx, { clerkId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", clerkId))
      .unique();
    if (user === null) return null;
    const threads = await ctx.db
      .query("threads")
      .withIndex("by_user_recent", (q) => q.eq("userId", user._id))
      .collect();
    for (const thread of threads) {
      const rows = await ctx.db
        .query("messages")
        .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
      await ctx.db.delete(thread._id);
    }
    await ctx.db.delete(user._id);
    return null;
  },
});
