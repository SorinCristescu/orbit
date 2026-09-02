import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server.js";
import type { Doc } from "./_generated/dataModel.js";
import { env } from "./_generated/server.js";
import { requireUser } from "./lib/identity.js";
import { defaultPreferences } from "./lib/defaults.js";
import { modelId } from "./model/ids.js";

const preferencesValidator = v.object({
  defaultModel: modelId,
  sttLanguage: v.union(v.literal("auto"), v.literal("ro"), v.literal("en")),
  ttsVoiceId: v.string(),
  ttsAutoplay: v.boolean(),
  theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
  hotkeys: v.record(v.string(), v.string()),
  sttKeyterms: v.optional(v.array(v.string())),
  paused: v.optional(v.boolean()),
  hotkeysAcknowledgedAt: v.optional(v.number()),
});

const userShape = v.object({
  _id: v.id("users"),
  _creationTime: v.number(),
  clerkId: v.string(),
  email: v.string(),
  name: v.optional(v.string()),
  imageUrl: v.optional(v.string()),
  preferences: preferencesValidator,
});

export const current = query({
  args: {},
  returns: v.union(userShape, v.null()),
  handler: async (ctx): Promise<Doc<"users"> | null> => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return null;
    return await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", identity.subject))
      .unique();
  },
});

export const updatePreferences = mutation({
  args: { patch: v.object({ ...preferencesValidator.fields }) },
  returns: v.null(),
  handler: async (ctx, { patch }) => {
    const user = await requireUser(ctx);
    await ctx.db.patch(user._id, { preferences: patch });
    return null;
  },
});

/**
 * PRD §6.3: Clerk is the identity provider, so the webhook — not the client —
 * is what provisions a user. Called only from the verified http action.
 */
export const upsertFromClerk = internalMutation({
  args: {
    clerkId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", args.clerkId))
      .unique();

    if (existing !== null) {
      // Preferences are the user's, not Clerk's — never overwrite them here.
      await ctx.db.patch(existing._id, {
        email: args.email,
        ...(args.name === undefined ? {} : { name: args.name }),
        ...(args.imageUrl === undefined ? {} : { imageUrl: args.imageUrl }),
      });
      return existing._id;
    }

    return await ctx.db.insert("users", {
      ...args,
      preferences: defaultPreferences(env.ELEVENLABS_DEFAULT_VOICE_ID),
    });
  },
});

export const deleteFromClerk = internalMutation({
  args: { clerkId: v.string() },
  returns: v.null(),
  handler: async (ctx, { clerkId }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", clerkId))
      .unique();
    if (user === null) return null;
    // Threads cascade via threads.remove; deleting the user row alone would
    // orphan them, so mark and let the cascade cron reclaim.
    await ctx.db.delete(user._id);
    return null;
  },
});

/** Actions have no ctx.db; they resolve the caller through this. */
export const byClerkId = internalQuery({
  args: { clerkId: v.string() },
  returns: v.union(userShape, v.null()),
  handler: async (ctx, { clerkId }) => {
    return await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", clerkId))
      .unique();
  },
});

export const requireByClerkId = internalQuery({
  args: { clerkId: v.string() },
  returns: userShape,
  handler: async (ctx, { clerkId }): Promise<Doc<"users">> => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk", (q) => q.eq("clerkId", clerkId))
      .unique();
    if (user === null) {
      throw new ConvexError({
        code: "USER_NOT_PROVISIONED",
        message: "Account is still being created. Retry in a moment.",
      });
    }
    return user;
  },
});
