import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server.js";
import { api, internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { parseSkillFile } from "./lib/frontmatter.js";
import { normalizeRomanian } from "./lib/romanian.js";
import { requireUser } from "./lib/identity.js";
import { modelId } from "./model/ids.js";
import { canPin, normalizeLabel } from "./model/buttons.js";
import { parseToolList, toolId } from "./model/tools.js";
import { enforceLimit } from "./rateLimit.js";

/**
 * A skill body rides in the system prompt of every turn it is active on, so the
 * cap is about recurring tokens rather than storage. 40k characters is roughly
 * 10k tokens — already more than any skill should need.
 */
const MAX_SKILL_FILE_CHARS = 40_000;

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
  buttonLabel: v.optional(v.string()),
  collectionId: v.optional(v.id("collections")),
  tools: v.optional(v.array(toolId)),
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
    ...(s.buttonLabel === undefined ? {} : { buttonLabel: s.buttonLabel }),
    ...(s.collectionId === undefined ? {} : { collectionId: s.collectionId }),
    ...(s.tools === undefined ? {} : { tools: s.tools }),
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

/**
 * One skill in full, including its body.
 *
 * `list` deliberately withholds bodies — they are prompt material, and sending
 * every one to render a list would be wasteful. Editing needs exactly one, so
 * it is fetched on its own and only for the owner.
 */
export const detail = query({
  args: { skillId: v.id("skills") },
  returns: v.union(
    v.object({
      _id: v.id("skills"),
      slug: v.string(),
      name: v.string(),
      description: v.string(),
      body: v.string(),
      version: v.number(),
      enabled: v.boolean(),
      autoActivate: v.boolean(),
      preferredModel: v.optional(modelId),
      hasPreviousVersion: v.boolean(),
      buttonLabel: v.optional(v.string()),
      collectionId: v.optional(v.id("collections")),
      tools: v.optional(v.array(toolId)),
    }),
    v.null(),
  ),
  handler: async (ctx, { skillId }) => {
    const user = await requireUser(ctx);
    const skill = await ctx.db.get(skillId);
    if (skill === null || skill.userId !== user._id) return null;
    return {
      _id: skill._id,
      slug: skill.slug,
      name: skill.name,
      description: skill.description,
      body: skill.body,
      version: skill.version,
      enabled: skill.enabled,
      autoActivate: skill.autoActivate,
      ...(skill.preferredModel === undefined ? {} : { preferredModel: skill.preferredModel }),
      hasPreviousVersion: skill.previousBody !== undefined,
      ...(skill.buttonLabel === undefined ? {} : { buttonLabel: skill.buttonLabel }),
      ...(skill.collectionId === undefined ? {} : { collectionId: skill.collectionId }),
      ...(skill.tools === undefined ? {} : { tools: skill.tools }),
    };
  },
});

/** Knowledge the skill leans on; `null` unscopes it back to the whole library. */
export const setCollection = mutation({
  args: { skillId: v.id("skills"), collectionId: v.union(v.id("collections"), v.null()) },
  returns: v.null(),
  handler: async (ctx, { skillId, collectionId }) => {
    const skill = await owned(ctx, skillId);
    if (collectionId !== null) {
      const collection = await ctx.db.get(collectionId);
      if (collection === null || collection.userId !== skill.userId) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Collection not found." });
      }
    }
    await ctx.db.patch(skillId, { collectionId: collectionId ?? undefined });
    return null;
  },
});

/**
 * A collection name from frontmatter to an id the user owns.
 *
 * Matching is case-insensitive because the name is typed by a human into a
 * markdown file, not picked from a list. A name that matches nothing is an
 * error rather than a silent no-op: a skill that believes it is grounded and
 * quietly is not is worse than one that refuses to install.
 */
async function resolveCollection(
  ctx: MutationCtx,
  userId: Id<"users">,
  name: string | undefined,
): Promise<Id<"collections"> | undefined> {
  if (name === undefined || name.trim() === "") return undefined;
  const wanted = name.trim().toLowerCase();
  const collections = await ctx.db
    .query("collections")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const match = collections.find((c) => c.name.trim().toLowerCase() === wanted);
  if (match === undefined) {
    throw new ConvexError({
      code: "COLLECTION_NOT_FOUND",
      message: `No knowledge collection named "${name.trim()}". Create it under Knowledge, or remove the \`knowledge:\` line.`,
    });
  }
  return match._id;
}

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
    const user: Doc<"users"> | null = await ctx.runQuery(api.users.current, {});
    if (user === null) {
      throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue." });
    }
    // PRD §3.5, and the only public write path that had neither: uploads spend
    // storage and every active skill body is re-sent on every turn, so an
    // oversized one is a recurring cost, not a one-off.
    await enforceLimit(ctx, "upload", user._id);
    if (text.length > MAX_SKILL_FILE_CHARS) {
      throw new ConvexError({
        code: "SKILL_TOO_LARGE",
        message: `A skill is capped at ${Math.floor(MAX_SKILL_FILE_CHARS / 1000)}k characters — it is loaded into the prompt on every turn that uses it.`,
      });
    }
    const parsed = parseSkillFile(normalizeRomanian(text));
    if (!parsed.ok) {
      throw new ConvexError({
        code: "INVALID_SKILL",
        message: `line ${parsed.error.line}: ${parsed.error.message}`,
        line: parsed.error.line,
      });
    }
    const storageId = await ctx.storage.store(
      new Blob([normalizeRomanian(text)], { type: "text/markdown" }),
    );
    return await ctx.runMutation(internal.skills.upsert, {
      slug: parsed.data.slug,
      name: parsed.data.name,
      description: parsed.data.description,
      body: parsed.body,
      autoActivate: parsed.data.auto_activate,
      ...(parsed.data.model === undefined ? {} : { preferredModel: parsed.data.model }),
      ...(parsed.data.knowledge === undefined ? {} : { knowledge: parsed.data.knowledge }),
      tools: parseToolList(parsed.data.tools),
      storageId,
      checksum: await sha256(normalizeRomanian(text)),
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
    // The frontmatter names a collection; the id is resolved here, where the
    // user's own collections are readable. Resolving by name keeps the file
    // portable between deployments.
    knowledge: v.optional(v.string()),
    tools: v.optional(v.array(toolId)),
  },
  returns: v.object({ slug: v.string(), version: v.number() }),
  handler: async (ctx, { knowledge, ...args }) => {
    const user = await requireUser(ctx);
    const collectionId = await resolveCollection(ctx, user._id, knowledge);
    const existing = await ctx.db
      .query("skills")
      .withIndex("by_user_slug", (q) => q.eq("userId", user._id).eq("slug", args.slug))
      .unique();
    if (existing === null) {
      await ctx.db.insert("skills", {
        ...args,
        userId: user._id,
        version: 1,
        enabled: true,
        ...(collectionId === undefined ? {} : { collectionId }),
      });
      return { slug: args.slug, version: 1 };
    }
    if (existing.checksum === args.checksum) {
      await ctx.storage.delete(args.storageId);
      return { slug: args.slug, version: existing.version };
    }
    await ctx.storage.delete(existing.storageId);
    const version = existing.version + 1;
    await ctx.db.patch(existing._id, {
      ...args,
      version,
      previousBody: existing.body,
      // Undefined clears it: a `knowledge:` line removed from the file means
      // the skill no longer scopes retrieval, not that the old scope lingers.
      collectionId,
    });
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

/**
 * Pin a skill to the empty-state buttons, or unpin it with `label: null`.
 *
 * The cap is enforced here, not in the UI: two devices could otherwise pin a
 * fifth simultaneously. A Convex mutation is a serializable transaction, so
 * reading the user's skills through an index puts that range in the read set —
 * a concurrent pin re-executes against the committed state and sees the cap.
 * The read must go through `withIndex`; a `.filter()` scan would put every
 * skill row in the read set and make unrelated edits conflict.
 */
export const setButton = mutation({
  args: { skillId: v.id("skills"), label: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { skillId, label }) => {
    const skill = await owned(ctx, skillId);
    const next = normalizeLabel(label, skill.name);

    if (next !== null && skill.buttonLabel === undefined) {
      const siblings = await ctx.db
        .query("skills")
        .withIndex("by_user_slug", (q) => q.eq("userId", skill.userId))
        .collect();
      const pinned = siblings.filter(
        (s) => s.buttonLabel !== undefined && s._id !== skillId,
      ).length;
      if (!canPin(pinned, false)) {
        throw new ConvexError({
          code: "PIN_LIMIT",
          message: "Four buttons is the maximum. Unpin one first.",
        });
      }
    }

    await ctx.db.patch(skillId, { buttonLabel: next ?? undefined });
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
