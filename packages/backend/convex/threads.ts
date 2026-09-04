import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { requireOwnedThread, requireUser } from "./lib/identity.js";
import { DEFAULT_MODEL, modelId } from "./model/ids.js";
import { defaultReasoningFor, effortLevel, thinkingMode } from "./model/reasoning.js";
import { answerLanguage } from "./model/languages.js";
import { retrievalMode } from "./model/retrieval.js";
import { toolId } from "./model/tools.js";

const threadShape = v.object({
  _id: v.id("threads"),
  _creationTime: v.number(),
  userId: v.id("users"),
  title: v.string(),
  model: modelId,
  activeSkillIds: v.array(v.id("skills")),
  pinned: v.boolean(),
  archived: v.boolean(),
  lastMessageAt: v.number(),
  tokenTotals: v.object({ input: v.number(), output: v.number(), cacheRead: v.number() }),
  summary: v.optional(v.string()),
  summarizedThroughMs: v.optional(v.number()),
  incognito: v.optional(v.boolean()),
  draft: v.optional(v.string()),
  thinking: v.optional(thinkingMode),
  effort: v.optional(effortLevel),
  answerLanguage: v.optional(answerLanguage),
  retrieval: v.optional(retrievalMode),
  tools: v.optional(v.array(toolId)),
});

export const create = mutation({
  args: {
    title: v.optional(v.string()),
    model: v.optional(modelId),
    incognito: v.optional(v.boolean()),
    // Set at creation so a skill-scoped thread is never briefly unscoped: a
    // create-then-configure pair renders once without the skill in between.
    activeSkillIds: v.optional(v.array(v.id("skills"))),
    // Chosen on the empty screen, before there was a thread to store them on.
    thinking: v.optional(thinkingMode),
    effort: v.optional(effortLevel),
    answerLanguage: v.optional(answerLanguage),
    retrieval: v.optional(retrievalMode),
    tools: v.optional(v.array(toolId)),
  },
  returns: v.id("threads"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    return await ctx.db.insert("threads", {
      userId: user._id,
      // Replaced by generateTitle after the first exchange (PRD §4).
      title: args.title ?? "New thread",
      model: args.model ?? user.preferences.defaultModel ?? DEFAULT_MODEL,
      activeSkillIds: args.activeSkillIds ?? [],
      pinned: false,
      archived: false,
      lastMessageAt: Date.now(),
      tokenTotals: { input: 0, output: 0, cacheRead: 0 },
      ...(args.incognito === undefined ? {} : { incognito: args.incognito }),
      ...(args.thinking === undefined ? {} : { thinking: args.thinking }),
      ...(args.effort === undefined ? {} : { effort: args.effort }),
      ...(args.answerLanguage === undefined ? {} : { answerLanguage: args.answerLanguage }),
      ...(args.retrieval === undefined ? {} : { retrieval: args.retrieval }),
      ...(args.tools === undefined ? {} : { tools: args.tools }),
    });
  },
});

/**
 * Whether this thread may search the knowledge base.
 *
 * Three states rather than a switch: "auto" lets a cheap router decide per
 * message, which is right almost always; "always" and "off" exist for the two
 * cases where the user knows better than the router and should not have to
 * phrase the question to persuade it.
 */
export const setRetrieval = mutation({
  args: { threadId: v.id("threads"), retrieval: retrievalMode },
  returns: v.null(),
  handler: async (ctx, { threadId, retrieval }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { retrieval });
    return null;
  },
});

/**
 * Which tools this thread may use.
 *
 * Setting it at all is the user taking over from whatever the active skills
 * declare — including setting it to nothing, which is why there is no way to
 * express "go back to the skill's choice" other than starting a thread.
 */
export const setTools = mutation({
  args: { threadId: v.id("threads"), tools: v.array(toolId) },
  returns: v.null(),
  handler: async (ctx, { threadId, tools }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { tools });
    return null;
  },
});

/** Per-thread answer language, so one thread can be Romanian and the next English. */
export const setAnswerLanguage = mutation({
  args: { threadId: v.id("threads"), language: answerLanguage },
  returns: v.null(),
  handler: async (ctx, { threadId, language }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { answerLanguage: language });
    return null;
  },
});

/**
 * PRD §5 F9: the sidebar groups by recency. The index is
 * [userId, archived, lastMessageAt] so descending order arrives already
 * grouped-ready and the client only has to bucket by date, never sort.
 */
export const list = query({
  args: { archived: v.optional(v.boolean()), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(threadShape),
    isDone: v.boolean(),
    continueCursor: v.string(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(
      v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null()),
    ),
  }),
  handler: async (ctx, { archived, paginationOpts }) => {
    const user = await requireUser(ctx);
    return await ctx.db
      .query("threads")
      .withIndex("by_user_recent", (q) =>
        q.eq("userId", user._id).eq("archived", archived ?? false),
      )
      .order("desc")
      .paginate(paginationOpts);
  },
});

/** Pinned threads render as their own section, so they are a separate small read. */
export const listPinned = query({
  args: {},
  returns: v.array(threadShape),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const recent = await ctx.db
      .query("threads")
      .withIndex("by_user_recent", (q) => q.eq("userId", user._id).eq("archived", false))
      .order("desc")
      .take(200);
    return recent.filter((t) => t.pinned);
  },
});

export const get = query({
  args: { threadId: v.id("threads") },
  returns: v.union(threadShape, v.null()),
  handler: async (ctx, { threadId }) => {
    const user = await requireUser(ctx);
    const thread = await ctx.db.get(threadId);
    if (thread === null || thread.userId !== user._id) return null;
    return thread;
  },
});

export const rename = mutation({
  args: { threadId: v.id("threads"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, title }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { title: title.slice(0, 200) });
    return null;
  },
});

export const setPinned = mutation({
  args: { threadId: v.id("threads"), pinned: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { threadId, pinned }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { pinned });
    return null;
  },
});

export const setArchived = mutation({
  args: { threadId: v.id("threads"), archived: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { threadId, archived }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { archived });
    return null;
  },
});

export const setModel = mutation({
  args: { threadId: v.id("threads"), model: modelId },
  returns: v.null(),
  handler: async (ctx, { threadId, model }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    // PRD §5 F2 AC1: history is untouched, so the next turn replays in full.
    await ctx.db.patch(threadId, { model });
    return null;
  },
});

/**
 * PRD §5 F1 AC1 (<1.5s to first text) trades directly against answer quality,
 * so the choice belongs to the user rather than to a hardcoded default.
 * Unset falls back to the per-model default in model/reasoning.ts.
 */
export const setReasoning = mutation({
  args: {
    threadId: v.id("threads"),
    thinking: v.optional(thinkingMode),
    effort: v.optional(effortLevel),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, thinking, effort }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, {
      ...(thinking === undefined ? {} : { thinking }),
      ...(effort === undefined ? {} : { effort }),
    });
    return null;
  },
});

/**
 * What the composer renders as the current state. Unset fields resolve to the
 * per-model default so the control is never blank.
 */
export const reasoningFor = query({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.object({ thinking: thinkingMode, effort: effortLevel, isDefault: v.boolean() }),
    v.null(),
  ),
  handler: async (ctx, { threadId }) => {
    const user = await requireUser(ctx);
    const thread = await ctx.db.get(threadId);
    if (thread === null || thread.userId !== user._id) return null;
    const fallback = defaultReasoningFor(thread.model);
    return {
      thinking: thread.thinking ?? fallback.thinking,
      effort: thread.effort ?? fallback.effort,
      isDefault: thread.thinking === undefined && thread.effort === undefined,
    };
  },
});

const DRAFT_MAX = 20_000;

/** Synced composer draft. Empty string clears it. */
export const setDraft = mutation({
  args: { threadId: v.id("threads"), draft: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, draft }) => {
    const user = await requireUser(ctx);
    const thread = await requireOwnedThread(ctx, threadId, user._id);
    const next = draft.slice(0, DRAFT_MAX);
    const current = thread.draft ?? "";
    if (next === current) return null;
    await ctx.db.patch(threadId, { draft: next.length === 0 ? undefined : next });
    return null;
  },
});

/** PRD §6.5: incognito threads skip memory retrieval and extraction. */
export const setIncognito = mutation({
  args: { threadId: v.id("threads"), incognito: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { threadId, incognito }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { incognito });
    return null;
  },
});

export const setActiveSkills = mutation({
  args: { threadId: v.id("threads"), skillIds: v.array(v.id("skills")) },
  returns: v.null(),
  handler: async (ctx, { threadId, skillIds }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);
    await ctx.db.patch(threadId, { activeSkillIds: skillIds });
    return null;
  },
});

/**
 * Cascade: messages, then their stored blobs, then the thread. Done inline
 * because a thread's message count is bounded by the context window in
 * practice; a runaway thread would hit the 8k-write ceiling, which is the
 * signal to move this to the migrations component.
 */
export const remove = mutation({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const user = await requireUser(ctx);
    await requireOwnedThread(ctx, threadId, user._id);

    const messages = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", threadId))
      .collect();

    for (const message of messages) {
      for (const block of message.content) {
        if (block.type === "image") await ctx.storage.delete(block.storageId);
      }
      if (message.audioStorageId !== undefined) {
        await ctx.storage.delete(message.audioStorageId);
      }
      await ctx.db.delete(message._id);
    }
    await ctx.db.delete(threadId);
    return null;
  },
});

/** PRD §5 F9: ⌘K fuzzy thread search over titles. */
export const search = query({
  args: { term: v.string(), limit: v.optional(v.number()) },
  returns: v.array(threadShape),
  handler: async (ctx, { term, limit }) => {
    const user = await requireUser(ctx);
    if (term.trim().length === 0) return [];
    return await ctx.db
      .query("threads")
      .withSearchIndex("search_title", (q) => q.search("title", term).eq("userId", user._id))
      .take(Math.min(limit ?? 20, 50));
  },
});

export const forGeneration = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(threadShape, v.null()),
  handler: async (ctx, { threadId }): Promise<Doc<"threads"> | null> => {
    return await ctx.db.get(threadId);
  },
});

export const recordUsage = internalMutation({
  args: {
    threadId: v.id("threads"),
    input: v.number(),
    output: v.number(),
    cacheRead: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { threadId, input, output, cacheRead }) => {
    const thread = await ctx.db.get(threadId);
    if (thread === null) return null;
    await ctx.db.patch(threadId, {
      tokenTotals: {
        input: thread.tokenTotals.input + input,
        output: thread.tokenTotals.output + output,
        cacheRead: thread.tokenTotals.cacheRead + cacheRead,
      },
    });
    return null;
  },
});

/**
 * A title is a one-line slot in a sidebar, so it is enforced as one here
 * rather than hoped for in a prompt. Asked for six words, the model has
 * returned the opening paragraph of its own answer — markdown heading and
 * all — which then filled the header and the sidebar row.
 */
export function tidyTitle(raw: string): string {
  const firstLine = raw.split("\n").find((l) => l.trim().length > 0) ?? "";
  const cleaned = firstLine
    .replace(/^#{1,6}\s*/, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^["'\u201c\u2018]+|["'\u201d\u2019.]+$/g, "")
    .trim();
  if (cleaned.length <= 60) return cleaned.length > 0 ? cleaned : "New thread";
  // Cut on a word boundary so the ellipsis does not land mid-word.
  const cut = cleaned.slice(0, 60);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export const setTitle = internalMutation({
  args: { threadId: v.id("threads"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, { threadId, title }) => {
    await ctx.db.patch(threadId, { title: tidyTitle(title) });
    return null;
  },
});

export const getInternal = internalQuery({
  args: { threadId: v.id("threads") },
  returns: v.union(
    v.object({
      activeSkillIds: v.array(v.id("skills")),
      summary: v.optional(v.string()),
      summarizedThroughMs: v.optional(v.number()),
    }),
    v.null(),
  ),
  handler: async (ctx, { threadId }) => {
    const t = await ctx.db.get(threadId);
    if (t === null) return null;
    return {
      activeSkillIds: t.activeSkillIds,
      ...(t.summary === undefined ? {} : { summary: t.summary }),
      ...(t.summarizedThroughMs === undefined ? {} : { summarizedThroughMs: t.summarizedThroughMs }),
    };
  },
});

/** Auto-activation appends; manual chips stay in their activation order. */
export const addActiveSkills = internalMutation({
  args: { threadId: v.id("threads"), skillIds: v.array(v.id("skills")) },
  returns: v.null(),
  handler: async (ctx, { threadId, skillIds }) => {
    const thread = await ctx.db.get(threadId);
    if (thread === null) return null;
    const merged = [...thread.activeSkillIds];
    for (const id of skillIds) if (!merged.includes(id)) merged.push(id);
    await ctx.db.patch(threadId, { activeSkillIds: merged });
    return null;
  },
});

export const setSummary = internalMutation({
  args: { threadId: v.id("threads"), summary: v.string(), throughMs: v.number() },
  returns: v.null(),
  handler: async (ctx, { threadId, summary, throughMs }) => {
    await ctx.db.patch(threadId, { summary, summarizedThroughMs: throughMs });
    return null;
  },
});

export type ThreadDoc = Doc<"threads">;
export type ThreadId = Id<"threads">;
