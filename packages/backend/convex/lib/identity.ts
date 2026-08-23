import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server.js";

type ReadCtx = QueryCtx | MutationCtx;

/**
 * PRD §6.2 treats every caller as untrusted. Every read path resolves the user
 * from the verified Clerk token, never from a client-supplied id.
 */
export async function requireUser(ctx: ReadCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue." });
  }
  const user = await ctx.db
    .query("users")
    .withIndex("by_clerk", (q) => q.eq("clerkId", identity.subject))
    .unique();
  if (user === null) {
    throw new ConvexError({
      code: "USER_NOT_PROVISIONED",
      message: "Account is still being created. Retry in a moment.",
    });
  }
  return user;
}

export async function requireClerkSubject(ctx: ActionCtx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in to continue." });
  }
  return identity.subject;
}

/**
 * Ownership check for any row carrying a userId. Returning the row rather than
 * a boolean means callers cannot forget to use the checked value.
 */
export async function requireOwnedThread(
  ctx: ReadCtx,
  threadId: Id<"threads">,
  userId: Id<"users">,
): Promise<Doc<"threads">> {
  const thread = await ctx.db.get(threadId);
  if (thread === null || thread.userId !== userId) {
    // Same error for missing and forbidden: a 404/403 split leaks existence.
    throw new ConvexError({ code: "THREAD_NOT_FOUND", message: "Thread not found." });
  }
  return thread;
}

export async function requireOwnedMessage(
  ctx: ReadCtx,
  messageId: Id<"messages">,
  userId: Id<"users">,
): Promise<Doc<"messages">> {
  const message = await ctx.db.get(messageId);
  if (message === null || message.userId !== userId) {
    throw new ConvexError({ code: "MESSAGE_NOT_FOUND", message: "Message not found." });
  }
  return message;
}
