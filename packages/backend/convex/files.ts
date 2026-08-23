import { v } from "convex/values";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import { requireUser } from "./lib/identity.js";
import { enforceLimit } from "./rateLimit.js";

/** PRD §5 F4: screenshots buffer in memory and upload; they never touch disk. */
export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    await enforceLimit(ctx, "upload", user._id);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Storage URLs expire, so they are minted on read and never persisted into a
 * row. Callers get null for a missing blob rather than an exception — a purged
 * screenshot is an expected state, not an error.
 */
export const getUrl = query({
  args: { storageId: v.id("_storage") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { storageId }) => {
    await requireUser(ctx);
    return await ctx.storage.getUrl(storageId);
  },
});

export const remove = mutation({
  args: { storageId: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { storageId }) => {
    await requireUser(ctx);
    await ctx.storage.delete(storageId);
    return null;
  },
});

export const purgeBlob = internalMutation({
  args: { messageId: v.id("messages") },
  returns: v.boolean(),
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return false;

    const kept = [];
    let purged = false;
    for (const block of message.content) {
      if (block.type === "image") {
        await ctx.storage.delete(block.storageId);
        purged = true;
        // PRD §10: the blob goes, the model's text response stays.
        kept.push({ type: "text" as const, text: "_[screenshot expired after 180 days]_" });
      } else {
        kept.push(block);
      }
    }
    if (purged) await ctx.db.patch(messageId, { content: kept });
    return purged;
  },
});

const RETENTION_DAYS = 180;
const PURGE_BATCH = 100;

/**
 * PRD §10: bounded Convex bandwidth. Scanning ascending by creation time means
 * the oldest rows surface first, so one bounded batch per day drains the tail
 * without an index or a full scan.
 */
export const purgeExpiredScreenshots = internalAction({
  args: {},
  returns: v.object({ purged: v.number() }),
  handler: async (ctx) => {
    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const candidates = await ctx.runQuery(internal.files.findPurgeable, {
      cutoff,
      limit: PURGE_BATCH,
    });
    let purged = 0;
    for (const messageId of candidates) {
      if (await ctx.runMutation(internal.files.purgeBlob, { messageId })) purged += 1;
    }
    return { purged };
  },
});

export const findPurgeable = internalQuery({
  args: { cutoff: v.number(), limit: v.number() },
  returns: v.array(v.id("messages")),
  handler: async (ctx, { cutoff, limit }) => {
    const old = await ctx.db
      .query("messages")
      .order("asc")
      .filter((q) => q.lt(q.field("_creationTime"), cutoff))
      .take(limit * 4);
    return old
      .filter((m) => m.content.some((b) => b.type === "image"))
      .slice(0, limit)
      .map((m) => m._id);
  },
});
