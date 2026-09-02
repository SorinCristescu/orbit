import { v } from "convex/values";
import { mutation, query } from "./_generated/server.js";
import { requireUser } from "./lib/identity.js";

/** PRD §5 F10: every device registers with a stable UUID and heartbeats every 60 s. */
export const heartbeat = mutation({
  args: {
    deviceId: v.string(),
    name: v.string(),
    platform: v.string(),
    appVersion: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const existing = await ctx.db
      .query("devices")
      .withIndex("by_user_device", (q) => q.eq("userId", user._id).eq("deviceId", args.deviceId))
      .unique();
    const row = { ...args, userId: user._id, lastSeenAt: Date.now() };
    if (existing === null) await ctx.db.insert("devices", row);
    else await ctx.db.patch(existing._id, row);
    return null;
  },
});

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("devices"),
      deviceId: v.string(),
      name: v.string(),
      platform: v.string(),
      appVersion: v.string(),
      lastSeenAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("devices")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    return rows.map(({ _id, deviceId, name, platform, appVersion, lastSeenAt }) => ({
      _id,
      deviceId,
      name,
      platform,
      appVersion,
      lastSeenAt,
    }));
  },
});
