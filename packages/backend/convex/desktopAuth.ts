import { ConvexError, v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api.js";
import { httpAction, internalMutation, internalQuery } from "./_generated/server.js";
import { env } from "./_generated/server.js";
import { requireUser } from "./lib/identity.js";
import { browserAction, json, jsonError } from "./lib/http.js";

/**
 * PRD §6.3 steps 3–6, server side. The browser (signed in with Clerk) mints a
 * one-time code bound to the desktop's PKCE challenge; the desktop redeems it
 * with the verifier for an opaque refresh token; every later call trades that
 * token for a short-lived Clerk JWT that Convex verifies like any other.
 *
 * Only hashes of codes and refresh tokens ever touch the database, so a DB
 * read alone cannot impersonate a desktop.
 */

const CODE_TTL_MS = 5 * 60_000;
const CLERK_API = "https://api.clerk.com/v1";
const JWT_TEMPLATE = "convex";

const b64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

async function sha256(input: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
}

function randomToken(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
}

async function clerk<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${CLERK_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.CLERK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  if (!res.ok) {
    throw new ConvexError({ code: "CLERK_API", message: `Clerk ${path} → ${res.status}` });
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// DB access, all internal.

export const issueCode = internalMutation({
  args: { codeHash: v.string(), challenge: v.string() },
  returns: v.null(),
  handler: async (ctx, { codeHash, challenge }) => {
    const user = await requireUser(ctx);
    await ctx.db.insert("desktopCodes", {
      codeHash,
      challenge,
      userId: user._id,
      clerkId: user.clerkId,
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    return null;
  },
});

/** Single use: the row is deleted whether or not the verifier matches. */
export const redeemCode = internalMutation({
  args: { codeHash: v.string(), challenge: v.string() },
  returns: v.union(v.object({ userId: v.id("users"), clerkId: v.string() }), v.null()),
  handler: async (ctx, { codeHash, challenge }) => {
    const row = await ctx.db
      .query("desktopCodes")
      .withIndex("by_hash", (q) => q.eq("codeHash", codeHash))
      .unique();
    if (row === null) return null;
    await ctx.db.delete(row._id);
    if (row.expiresAt < Date.now() || row.challenge !== challenge) return null;
    return { userId: row.userId, clerkId: row.clerkId };
  },
});

export const createSession = internalMutation({
  args: { tokenHash: v.string(), userId: v.id("users"), clerkSessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("desktopSessions", { ...args, lastUsedAt: Date.now() });
    return null;
  },
});

export const sessionByHash = internalQuery({
  args: { tokenHash: v.string() },
  returns: v.union(v.object({ _id: v.id("desktopSessions"), clerkSessionId: v.string() }), v.null()),
  handler: async (ctx, { tokenHash }) => {
    const row = await ctx.db
      .query("desktopSessions")
      .withIndex("by_hash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    return row === null ? null : { _id: row._id, clerkSessionId: row.clerkSessionId };
  },
});

export const touchSession = internalMutation({
  args: { id: v.id("desktopSessions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await ctx.db.patch(id, { lastUsedAt: Date.now() });
    return null;
  },
});

export const deleteSession = internalMutation({
  args: { id: v.id("desktopSessions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await ctx.db.delete(id);
    return null;
  },
});

/** Cron target: codes are minutes-lived, so anything expired is garbage. */
export const reapExpiredCodes = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    for await (const row of ctx.db.query("desktopCodes")) {
      if (row.expiresAt < now) await ctx.db.delete(row._id);
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// HTTP surface.

async function body<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T> | null> {
  try {
    const parsed = schema.safeParse(await request.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const challengeShape = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Step 3. Bearer: the browser's Clerk JWT. Body: the desktop's PKCE challenge. */
export const desktopCode = browserAction(async (ctx, request) => {
  const input = await body(request, z.object({ challenge: challengeShape }));
  if (input === null) return jsonError(400, "BAD_REQUEST", "Expected { challenge }.");
  if ((await ctx.auth.getUserIdentity()) === null) {
    return jsonError(401, "UNAUTHENTICATED", "Sign in first.");
  }
  const code = randomToken();
  await ctx.runMutation(internal.desktopAuth.issueCode, {
    codeHash: await sha256(code),
    challenge: input.challenge,
  });
  return json({ code });
});

/** Step 4. Unauthenticated by design: the code + verifier are the credential. */
export const desktopToken = httpAction(async (ctx, request) => {
  const input = await body(request, z.object({ code: z.string().min(20), verifier: z.string().min(20) }));
  if (input === null) return jsonError(400, "BAD_REQUEST", "Expected { code, verifier }.");
  const owner = await ctx.runMutation(internal.desktopAuth.redeemCode, {
    codeHash: await sha256(input.code),
    challenge: await sha256(input.verifier),
  });
  if (owner === null) return jsonError(401, "INVALID_CODE", "Code is invalid, used, or expired.");

  // ponytail: Clerk documents POST /sessions as "for testing"; it is the only
  // Backend API route that yields a session without Clerk's frontend JS, and
  // the user was verified by a real Clerk sign-in seconds ago. Revisit if
  // Clerk ships a desktop SDK.
  const session = await clerk<{ id: string }>("/sessions", {
    method: "POST",
    body: JSON.stringify({ user_id: owner.clerkId }),
  });
  const token = await clerk<{ jwt: string }>(`/sessions/${session.id}/tokens/${JWT_TEMPLATE}`, {
    method: "POST",
  });

  const refreshToken = randomToken();
  await ctx.runMutation(internal.desktopAuth.createSession, {
    tokenHash: await sha256(refreshToken),
    userId: owner.userId,
    clerkSessionId: session.id,
  });
  return json({ refreshToken, jwt: token.jwt });
});

const refreshShape = z.object({ refreshToken: z.string().min(20) });

/** Step 5. 401 tells the desktop the session is gone; it must sign in again. */
export const desktopRefresh = httpAction(async (ctx, request) => {
  const input = await body(request, refreshShape);
  if (input === null) return jsonError(400, "BAD_REQUEST", "Expected { refreshToken }.");
  const session = await ctx.runQuery(internal.desktopAuth.sessionByHash, {
    tokenHash: await sha256(input.refreshToken),
  });
  if (session === null) return jsonError(401, "INVALID_SESSION", "Session not found.");

  let token: { jwt: string };
  try {
    token = await clerk<{ jwt: string }>(`/sessions/${session.clerkSessionId}/tokens/${JWT_TEMPLATE}`, {
      method: "POST",
    });
  } catch {
    // Clerk no longer honours the session (revoked, expired, user deleted).
    await ctx.runMutation(internal.desktopAuth.deleteSession, { id: session._id });
    return jsonError(401, "SESSION_REVOKED", "Session was revoked.");
  }
  await ctx.runMutation(internal.desktopAuth.touchSession, { id: session._id });
  return json({ jwt: token.jwt });
});

/** Step 6. Idempotent. */
export const desktopSignOut = httpAction(async (ctx, request) => {
  const input = await body(request, refreshShape);
  if (input === null) return jsonError(400, "BAD_REQUEST", "Expected { refreshToken }.");
  const session = await ctx.runQuery(internal.desktopAuth.sessionByHash, {
    tokenHash: await sha256(input.refreshToken),
  });
  if (session !== null) {
    await ctx.runMutation(internal.desktopAuth.deleteSession, { id: session._id });
    await clerk(`/sessions/${session.clerkSessionId}/revoke`, { method: "POST" }).catch(() => undefined);
  }
  return new Response(null, { status: 204 });
});
