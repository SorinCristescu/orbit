import { httpRouter } from "convex/server";
import { Webhook } from "svix";
import { z } from "zod";
import { httpAction } from "./_generated/server.js";
import { env } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import { ask } from "./anthropic.js";
import { speak, transcribeAudio } from "./elevenlabs.js";
import { desktopCode, desktopRefresh, desktopSignOut, desktopToken } from "./desktopAuth.js";
import { jsonError, preflight } from "./lib/http.js";

/**
 * Only the fields Orbit uses. Clerk sends far more; validating a narrow shape
 * means a payload change upstream fails loudly here rather than writing a
 * half-populated user row.
 */
const clerkUserEvent = z.object({
  type: z.enum(["user.created", "user.updated", "user.deleted"]),
  data: z.object({
    id: z.string(),
    email_addresses: z.array(z.object({ id: z.string(), email_address: z.string() })).optional(),
    primary_email_address_id: z.string().nullish(),
    first_name: z.string().nullish(),
    last_name: z.string().nullish(),
    image_url: z.string().nullish(),
  }),
});

function primaryEmail(data: z.infer<typeof clerkUserEvent>["data"]): string | null {
  const addresses = data.email_addresses ?? [];
  const primary = addresses.find((a) => a.id === data.primary_email_address_id);
  return primary?.email_address ?? addresses[0]?.email_address ?? null;
}

/**
 * PRD §6.3: Clerk provisions users, so this endpoint is the write path for the
 * `users` table. Svix signature verification is mandatory — the URL is public
 * and an unverified body would let anyone mint an account row.
 */
const clerkWebhook = httpAction(async (ctx, request) => {
  const payload = await request.text();
  const headers = {
    "svix-id": request.headers.get("svix-id") ?? "",
    "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
    "svix-signature": request.headers.get("svix-signature") ?? "",
  };

  let verified: unknown;
  try {
    verified = new Webhook(env.CLERK_WEBHOOK_SECRET).verify(payload, headers);
  } catch {
    return jsonError(400, "BAD_SIGNATURE", "Signature verification failed.");
  }

  const result = clerkUserEvent.safeParse(verified);
  if (!result.success) {
    // A shape Orbit does not model is not an error worth retrying; ack it.
    return new Response(null, { status: 204 });
  }
  const { type, data } = result.data;

  if (type === "user.deleted") {
    await ctx.runMutation(internal.users.deleteFromClerk, { clerkId: data.id });
    return new Response(null, { status: 200 });
  }

  const email = primaryEmail(data);
  if (email === null) {
    return jsonError(422, "NO_EMAIL", "Clerk user has no email address.");
  }
  const name = [data.first_name, data.last_name].filter(Boolean).join(" ").trim();

  await ctx.runMutation(internal.users.upsertFromClerk, {
    clerkId: data.id,
    email,
    ...(name.length > 0 ? { name } : {}),
    ...(data.image_url ? { imageUrl: data.image_url } : {}),
  });
  return new Response(null, { status: 200 });
});

const http = httpRouter();

http.route({ path: "/clerk-webhook", method: "POST", handler: clerkWebhook });

/** Browser-called routes: the POST handlers are browserAction-wrapped where defined. */
for (const path of ["/stream", "/tts", "/transcribe", "/desktop-code"]) {
  http.route({ path, method: "OPTIONS", handler: preflight });
}
http.route({ path: "/stream", method: "POST", handler: ask });
http.route({ path: "/tts", method: "POST", handler: speak });
// Dictation refinement: raw audio in, transcript out (elevenlabs.ts).
http.route({ path: "/transcribe", method: "POST", handler: transcribeAudio });
// PRD §6.3 — desktop sign-in hand-off.
http.route({ path: "/desktop-code", method: "POST", handler: desktopCode });
http.route({ path: "/desktop-token", method: "POST", handler: desktopToken });
http.route({ path: "/desktop-refresh", method: "POST", handler: desktopRefresh });
http.route({ path: "/desktop-signout", method: "POST", handler: desktopSignOut });

export default http;
