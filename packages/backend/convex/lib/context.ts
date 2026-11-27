import { v } from "convex/values";
import { internalQuery } from "../_generated/server.js";
import type { Doc, Id } from "../_generated/dataModel.js";
import { modelId } from "../model/ids.js";
import { answerLanguage } from "../model/languages.js";
import { retrievalMode } from "../model/retrieval.js";
import { toolId } from "../model/tools.js";

/**
 * One read for everything a generation needs: thread, model, replayable
 * history with resolved image URLs, active skill bodies, and memories.
 * Composed server-side so the action makes a single round trip (no waterfall).
 */
export const forGeneration = internalQuery({
  args: { threadId: v.id("threads"), userId: v.id("users"), historyLimit: v.optional(v.number()) },
  returns: v.object({
    model: modelId,
    summary: v.optional(v.string()),
    userName: v.optional(v.string()),
    answerLanguage: v.optional(answerLanguage),
    messages: v.array(
      v.object({
        role: v.union(v.literal("user"), v.literal("assistant")),
        excerpt: v.optional(v.string()),
        blocks: v.array(
          v.object({
            type: v.union(v.literal("text"), v.literal("image"), v.literal("thinking")),
            text: v.optional(v.string()),
            thinking: v.optional(v.string()),
            imageUrl: v.optional(v.string()),
            mimeType: v.optional(v.string()),
          }),
        ),
      }),
    ),
    skills: v.array(v.object({ name: v.string(), body: v.string() })),
    memories: v.array(v.string()),
    // Collections the active skills point at. Empty means "search everything",
    // which is also what a thread with no skills gets.
    collectionIds: v.array(v.id("collections")),
    /** Tools the active skills declare; the thread setting can override them. */
    skillTools: v.array(toolId),
    threadTools: v.optional(v.array(toolId)),
  }),
  handler: async (ctx, { threadId, userId, historyLimit }) => {
    const thread = await ctx.db.get(threadId);
    if (thread === null || thread.userId !== userId) {
      throw new Error("Thread not found");
    }
    const user = await ctx.db.get(userId);

    // PRD §5 F3(a): once collapsed, the summary stands in for everything up
    // to `summarizedThroughMs`; only later turns are replayed verbatim.
    const since = thread.summarizedThroughMs ?? 0;
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId).gt("_creationTime", since))
      .order("desc")
      .take(historyLimit ?? 100);
    recent.reverse();

    const messages = [];
    for (const message of recent) {
      // An errored assistant turn has no content worth replaying and would
      // teach the model that empty answers are acceptable.
      if (message.role === "assistant" && message.status === "error") continue;

      const blocks = [];
      for (const block of message.content) {
        if (block.type === "text") {
          blocks.push({ type: "text" as const, text: block.text });
        } else if (block.type === "thinking") {
          blocks.push({ type: "thinking" as const, thinking: block.thinking });
        } else {
          // Storage URLs expire, so they are minted on read and never stored.
          const url = await ctx.storage.getUrl(block.storageId);
          if (url !== null) {
            blocks.push({ type: "image" as const, imageUrl: url, mimeType: block.mimeType });
          }
        }
      }
      if (blocks.length > 0) {
        messages.push({
          role: message.role,
          blocks,
          ...(message.conversationExcerpt === undefined ? {} : { excerpt: message.conversationExcerpt }),
        });
      }
    }

    const skillDocs = await Promise.all(thread.activeSkillIds.map((id) => ctx.db.get(id)));
    const skills = skillDocs
      .filter((s): s is Doc<"skills"> => s !== null && s.enabled)
      .map((s) => ({ name: s.name, body: s.body }));

    // PRD §5 F3(b): retrieved per message. Vector retrieval lands in P4; until
    // then the full set is injected, which is correct for a single user.
    const memoryDocs =
      thread.incognito === true
        ? []
        : await ctx.db
            .query("memories")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .take(50);

    return {
      model: thread.model,
      ...(thread.summary === undefined ? {} : { summary: thread.summary }),
      ...(thread.answerLanguage === undefined ? {} : { answerLanguage: thread.answerLanguage }),
      ...(user?.name === undefined ? {} : { userName: user.name }),
      messages,
      skills,
      memories: memoryDocs.map((m) => m.text),
      ...(thread.tools === undefined ? {} : { threadTools: thread.tools }),
      skillTools: [
        ...new Set(
          skillDocs
            .filter((s): s is Doc<"skills"> => s !== null && s.enabled)
            .flatMap((s) => s.tools ?? []),
        ),
      ],
      collectionIds: [
        ...new Set(
          skillDocs
            .filter((s): s is Doc<"skills"> => s !== null && s.enabled)
            .map((s) => s.collectionId)
            .filter((id): id is Id<"collections"> => id !== undefined),
        ),
      ],
    };
  },
});

/**
 * The two facts the router needs before it runs, and only those.
 *
 * Read separately from `forGeneration` because the order matters: the router
 * may activate a skill, and `forGeneration` must run *after* that to see the
 * collection the new skill scopes retrieval to.
 */
export const retrievalPlan = internalQuery({
  args: { threadId: v.id("threads"), userId: v.id("users") },
  returns: v.object({ mode: retrievalMode, hasDocuments: v.boolean() }),
  handler: async (ctx, { threadId, userId }) => {
    const thread = await ctx.db.get(threadId);
    if (thread === null || thread.userId !== userId) {
      return { mode: "off" as const, hasDocuments: false };
    }
    const ready = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .filter((q) => q.eq(q.field("status"), "ready"))
      .first();
    return {
      // An incognito thread does not read memories; reading the document
      // library would be the same leak by another route.
      mode: thread.incognito === true ? ("off" as const) : (thread.retrieval ?? "auto"),
      hasDocuments: ready !== null,
    };
  },
});
