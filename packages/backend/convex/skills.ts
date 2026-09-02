import { ConvexError, v } from "convex/values";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { parseSkillFile } from "./lib/frontmatter.js";
import { requireUser } from "./lib/identity.js";
import { modelId } from "./model/ids.js";

const skillShape = v.object({
  _id: v.id("skills"),
  _creationTime: v.number(),
  slug: v.string(),
  name: v.string(),
  description: v.string(),
  version: v.number(),
  enabled: v.boolean(),
  autoActivate: v.boolean(),
  preferredModel: v.optional(modelId),
  hasPreviousVersion: v.boolean(),
});

function publicShape(s: Doc<"skills">) {
  return {
    _id: s._id,
    _creationTime: s._creationTime,
    slug: s.slug,
    name: s.name,
    description: s.description,
    version: s.version,
    enabled: s.enabled,
    autoActivate: s.autoActivate,
    ...(s.preferredModel === undefined ? {} : { preferredModel: s.preferredModel }),
    hasPreviousVersion: s.previousBody !== undefined,
  };
}

/** Bodies stay server-side: the UI needs names and descriptions, the prompt needs the rest. */
export const list = query({
  args: {},
  returns: v.array(skillShape),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("skills")
      .withIndex("by_user_slug", (q) => q.eq("userId", user._id))
      .collect();
    return rows.map(publicShape);
  },
});

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * PRD §5 F8: parse → validate → store body and the original file. A parse
 * failure is a ConvexError carrying the line, so the composer can show
 * "line 4: description: …" rather than "invalid file" (AC1).
 */
export const upload = action({
  args: { text: v.string() },
  returns: v.object({ slug: v.string(), version: v.number() }),
  handler: async (ctx, { text }): Promise<{ slug: string; version: number }> => {
    const parsed = parseSkillFile(text);
    if (!parsed.ok) {
      throw new ConvexError({
        code: "INVALID_SKILL",
        message: `line ${parsed.error.line}: ${parsed.error.message}`,
        line: parsed.error.line,
      });
    }
    const storageId = await ctx.storage.store(new Blob([text], { type: "text/markdown" }));
    return await ctx.runMutation(internal.skills.upsert, {
      slug: parsed.data.slug,
      name: parsed.data.name,
      description: parsed.data.description,
      body: parsed.body,
      autoActivate: parsed.data.auto_activate,
      ...(parsed.data.model === undefined ? {} : { preferredModel: parsed.data.model }),
      storageId,
      checksum: await sha256(text),
    });
  },
});

/** Re-uploading a slug bumps `version` and keeps one previous body for revert. */
export const upsert = internalMutation({
  args: {
    slug: v.string(),
    name: v.string(),
    description: v.string(),
    body: v.string(),
    autoActivate: v.boolean(),
    preferredModel: v.optional(modelId),
    storageId: v.id("_storage"),
    checksum: v.string(),
  },
  returns: v.object({ slug: v.string(), version: v.number() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const existing = await ctx.db
      .query("skills")
      .withIndex("by_user_slug", (q) => q.eq("userId", user._id).eq("slug", args.slug))
      .unique();
    if (existing === null) {
      await ctx.db.insert("skills", { ...args, userId: user._id, version: 1, enabled: true });
      return { slug: args.slug, version: 1 };
    }
    if (existing.checksum === args.checksum) {
      await ctx.storage.delete(args.storageId);
      return { slug: args.slug, version: existing.version };
    }
    await ctx.storage.delete(existing.storageId);
    const version = existing.version + 1;
    await ctx.db.patch(existing._id, { ...args, version, previousBody: existing.body });
    return { slug: args.slug, version };
  },
});

async function owned(ctx: Parameters<typeof requireUser>[0], skillId: Id<"skills">): Promise<Doc<"skills">> {
  const user = await requireUser(ctx);
  const skill = await ctx.db.get(skillId);
  if (skill === null || skill.userId !== user._id) {
    throw new ConvexError({ code: "SKILL_NOT_FOUND", message: "Skill not found." });
  }
  return skill;
}

export const revert = mutation({
  args: { skillId: v.id("skills") },
  returns: v.null(),
  handler: async (ctx, { skillId }) => {
    const skill = await owned(ctx, skillId);
    if (skill.previousBody === undefined) {
      throw new ConvexError({ code: "NO_PREVIOUS", message: "No earlier version to revert to." });
    }
    // One level only: the reverted-from body becomes the new "previous".
    await ctx.db.patch(skillId, {
      body: skill.previousBody,
      previousBody: skill.body,
      version: skill.version + 1,
    });
    return null;
  },
});

export const setEnabled = mutation({
  args: { skillId: v.id("skills"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { skillId, enabled }) => {
    await owned(ctx, skillId);
    await ctx.db.patch(skillId, { enabled });
    return null;
  },
});

export const remove = mutation({
  args: { skillId: v.id("skills") },
  returns: v.null(),
  handler: async (ctx, { skillId }) => {
    const skill = await owned(ctx, skillId);
    await ctx.storage.delete(skill.storageId);
    await ctx.db.delete(skillId);
    return null;
  },
});

/** Classifier input (PRD §5 F8 progressive disclosure): descriptions only, never bodies. */
export const autoCandidates = internalQuery({
  args: { userId: v.id("users"), exclude: v.array(v.id("skills")) },
  returns: v.array(v.object({ _id: v.id("skills"), slug: v.string(), description: v.string() })),
  handler: async (ctx, { userId, exclude }) => {
    const rows = await ctx.db
      .query("skills")
      .withIndex("by_user_enabled", (q) => q.eq("userId", userId).eq("enabled", true))
      .collect();
    const skip = new Set(exclude);
    return rows
      .filter((s) => s.autoActivate && !skip.has(s._id))
      .map((s) => ({ _id: s._id, slug: s.slug, description: s.description }));
  },
});
