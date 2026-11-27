import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server.js";
import type { Doc } from "./_generated/dataModel.js";
import { requireOwnedMessage, requireOwnedThread, requireUser } from "./lib/identity.js";
import { modelId } from "./model/ids.js";
import { normalizeRomanian } from "./lib/romanian.js";

const contentBlock = v.union(
  v.object({ type: v.literal("text"), text: v.string() }),
  v.object({
    type: v.literal("image"),
    storageId: v.id("_storage"),
    mimeType: v.string(),
    width: v.number(),
    height: v.number(),
  }),
  v.object({ type: v.literal("thinking"), thinking: v.string() }),
);

const sourceValidator = v.union(
  v.literal("keyboard"),
  v.literal("voice"),
  v.literal("screenshot"),
  v.literal("mobile"),
  v.literal("overheard"),
);

const usageValidator = v.object({
  inputTokens: v.number(),
  outputTokens: v.number(),
  cacheCreationTokens: v.number(),
  cacheReadTokens: v.number(),
  costUsd: v.number(),
});

const messageShape = v.object({
  _id: v.id("messages"),
  _creationTime: v.number(),
  threadId: v.id("threads"),
  userId: v.id("users"),
  role: v.union(v.literal("user"), v.literal("assistant")),
  content: v.array(contentBlock),
  status: v.union(
    v.literal("pending"),
    v.literal("streaming"),
    v.literal("complete"),
    v.literal("error"),
  ),
  error: v.optional(v.string()),
  model: v.optional(modelId),
  source: sourceValidator,
  conversationExcerpt: v.optional(v.string()),
  originDeviceId: v.optional(v.string()),
  audioStorageId: v.optional(v.id("_storage")),
  transcriptConfidence: v.optional(v.number()),
  detectedLanguage: v.optional(v.string()),
  stopReason: v.optional(v.string()),
  proposedMemory: v.optional(v.string()),
  // Denormalised titles, so a citation still reads after the document is gone.
  sources: v.optional(
    v.array(v.object({ documentId: v.id("documents"), title: v.string() })),
  ),
  webSources: v.optional(v.array(v.object({ url: v.string(), title: v.string() }))),
  usage: v.optional(usageValidator),
});

/** PRD §F10: the client holds no state the DB does not have, so this is the only read path. */
export const listByThread = query({
  args: { threadId: v.id("threads"), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(messageShape),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(
      v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null()),
    ),
  }),
  handler: async (ctx, { threadId, paginationOpts }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    return await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("desc")
      .paginate(paginationOpts);
  },
});

export const appendUserMessage = mutation({
  args: {
    threadId: v.id("threads"),
    content: v.array(contentBlock),
    source: sourceValidator,
    conversationExcerpt: v.optional(v.string()),
    originDeviceId: v.optional(v.string()),
    audioStorageId: v.optional(v.id("_storage")),
    transcriptConfidence: v.optional(v.number()),
    detectedLanguage: v.optional(v.string()),
  },
  returns: v.id("messages"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, args.threadId, user._id);
    if (args.content.length === 0) {
      throw new ConvexError({ code: "EMPTY_MESSAGE", message: "Message has no content." });
    }
    const messageId = await ctx.db.insert("messages", {
      ...args,
      // Cedilla ş/ţ and comma-below ș/ț are different codepoints, so text
      // stored in the wrong one fails to match text stored correctly. Folding
      // at the boundary is deterministic and cannot change meaning.
      content: args.content.map((block) =>
        block.type === "text" ? { ...block, text: normalizeRomanian(block.text) } : block,
      ),
      userId: user._id,
      role: "user",
      status: "complete",
    });
    await ctx.db.patch(args.threadId, { lastMessageAt: Date.now() });
    return messageId;
  },
});

export const createAssistantPlaceholder = internalMutation({
  args: {
    threadId: v.id("threads"),
    userId: v.id("users"),
    model: modelId,
    // Written at creation rather than on finalize: the sources are known before
    // the first token, and a row that streams for 30s should show what it is
    // reading from while it does.
    sources: v.optional(
      v.array(v.object({ documentId: v.id("documents"), title: v.string() })),
    ),
  },
  returns: v.id("messages"),
  handler: async (ctx, { threadId, userId, model, sources }) => {
    return await ctx.db.insert("messages", {
      threadId,
      userId,
      role: "assistant",
      content: [],
      status: "pending",
      model,
      source: "keyboard",
      ...(sources === undefined ? {} : { sources }),
    });
  },
});

/**
 * PRD §3.2: called at most ~4x/second per generation by the batcher, never per
 * token. Appends into the trailing text block rather than pushing a new one —
 * a new block per flush would grow `content` unboundedly toward the 1 MiB
 * document ceiling and force subscribers to re-render a longer array each time.
 */
export const patchAssistantDelta = internalMutation({
  args: { messageId: v.id("messages"), delta: v.string() },
  returns: v.null(),
  handler: async (ctx, { messageId, delta }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return null;
    // A delta for an already-terminal message is a late write from a stopped or
    // reaped generation. Dropping it silently is correct: the stream can still
    // be in flight when Esc lands.
    if (message.status === "complete" || message.status === "error") return null;

    const content = [...message.content];
    const last = content.at(-1);
    if (last !== undefined && last.type === "text") {
      content[content.length - 1] = { type: "text", text: last.text + delta };
    } else {
      content.push({ type: "text", text: delta });
    }
    await ctx.db.patch(messageId, { content, status: "streaming" });
    return null;
  },
});

export const appendThinking = internalMutation({
  args: { messageId: v.id("messages"), delta: v.string() },
  returns: v.null(),
  handler: async (ctx, { messageId, delta }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return null;
    if (message.status === "complete" || message.status === "error") return null;

    const content = [...message.content];
    const idx = content.findIndex((b) => b.type === "thinking");
    if (idx >= 0) {
      const existing = content[idx];
      if (existing !== undefined && existing.type === "thinking") {
        content[idx] = { type: "thinking", thinking: existing.thinking + delta };
      }
    } else {
      content.unshift({ type: "thinking", thinking: delta });
    }
    await ctx.db.patch(messageId, { content, status: "streaming" });
    return null;
  },
});

/** PRD §5 F3(b): the model's proposal protocol, one trailing line. */
export const PROPOSAL_RE = /\n?\s*\[\[remember:\s*([^\]]{1,500})\]\]\s*$/;

export const finalizeAssistant = internalMutation({
  args: {
    messageId: v.id("messages"),
    stopReason: v.optional(v.string()),
    usage: v.optional(usageValidator),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, stopReason, usage }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return null;

    // Lift a `[[remember: …]]` tail out of the answer into a proposal the
    // user can accept or ignore; the stored text never shows the tag.
    let proposedMemory: string | undefined;
    const content = [...message.content];
    const last = content.at(-1);
    if (last !== undefined && last.type === "text") {
      const match = PROPOSAL_RE.exec(last.text);
      if (match !== null) {
        const thread = await ctx.db.get(message.threadId);
        // PRD §6.5: an incognito thread proposes nothing; the tag is still removed.
        if (thread?.incognito !== true) proposedMemory = match[1]?.trim();
        content[content.length - 1] = { type: "text", text: last.text.slice(0, match.index).trimEnd() };
      }
    }

    await ctx.db.patch(messageId, {
      status: "complete",
      content,
      ...(proposedMemory === undefined ? {} : { proposedMemory }),
      ...(stopReason === undefined ? {} : { stopReason }),
      ...(usage === undefined ? {} : { usage }),
    });
    await ctx.db.patch(message.threadId, { lastMessageAt: Date.now() });
    return null;
  },
});

/**
 * PRD §5 F1 AC3: a failed generation is never left permanently "streaming", and
 * the reason must be legible to a human, not a provider stack trace.
 */
/**
 * Pages the finished answer cited.
 *
 * Written at the end rather than streamed: citations arrive interleaved with
 * the text, and a partial source list flickering under a streaming answer is
 * worse than one that appears with the finished answer.
 */
export const setWebSources = internalMutation({
  args: {
    messageId: v.id("messages"),
    webSources: v.array(v.object({ url: v.string(), title: v.string() })),
  },
  returns: v.null(),
  handler: async (ctx, { messageId, webSources }) => {
    if (webSources.length > 0) await ctx.db.patch(messageId, { webSources });
    return null;
  },
});

export const markError = internalMutation({
  args: { messageId: v.id("messages"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, { messageId, error }) => {
    const message = await ctx.db.get(messageId);
    if (message === null) return null;
    if (message.status === "complete") return null;
    await ctx.db.patch(messageId, { status: "error", error: error.slice(0, 500) });
    return null;
  },
});

export const dismissProposal = mutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const user = await requireUser(ctx);
    await requireOwnedMessage(ctx, messageId, user._id);
    await ctx.db.patch(messageId, { proposedMemory: undefined });
    return null;
  },
});

/** The classifier (PRD §5 F8) sees only the newest user turn's text. */
export const latestUserText = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.string(),
  handler: async (ctx, { threadId }) => {
    const latest = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("desc")
      .first();
    if (latest === null || latest.role !== "user") return "";
    return latest.content
      .filter((b) => b.type === "text")
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("\n");
  },
});

/** PRD §5 F1 AC2: stopping persists what was produced, marked as truncated. */
export const stopGeneration = mutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const user = await requireUser(ctx);
    const message = await requireOwnedMessage(ctx, messageId, user._id);
    if (message.status === "complete" || message.status === "error") return null;
    await ctx.db.patch(messageId, { status: "complete", stopReason: "stopped_by_user" });
    return null;
  },
});

export const remove = mutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const user = await requireUser(ctx);
    const message = await requireOwnedMessage(ctx, messageId, user._id);
    for (const block of message.content) {
      if (block.type === "image") await ctx.storage.delete(block.storageId);
    }
    if (message.audioStorageId !== undefined) await ctx.storage.delete(message.audioStorageId);
    await ctx.db.delete(messageId);
    return null;
  },
});

export const forGeneration = internalQuery({
  args: { threadId: v.id("threads"), limit: v.optional(v.number()) },
  returns: v.array(messageShape),
  handler: async (ctx, { threadId, limit }): Promise<Doc<"messages">[]> => {
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .order("desc")
      .take(limit ?? 100);
    return recent.reverse();
  },
});

/**
 * PRD §10: a row left "streaming" is the failure mode the reaper exists for.
 * Ordered ascending so the oldest offenders surface first and the scan is bounded.
 */
export const findStale = internalQuery({
  args: { olderThanMs: v.number(), limit: v.number() },
  returns: v.array(v.id("messages")),
  handler: async (ctx, { olderThanMs, limit }) => {
    const stale = await ctx.db
      .query("messages")
      .order("asc")
      .filter((q) =>
        q.and(
          q.lt(q.field("_creationTime"), olderThanMs),
          q.or(q.eq(q.field("status"), "streaming"), q.eq(q.field("status"), "pending")),
        ),
      )
      .take(limit);
    return stale.map((m) => m._id);
  },
});
