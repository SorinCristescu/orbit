import { defineApp } from "convex/server";
import { v } from "convex/values";
import rateLimiter from "@convex-dev/rate-limiter/convex.config";

/**
 * PRD §3.1 — the critical invariant. Every one of these is a server-only
 * secret; none may ever reach a client bundle. Declaring them here gives a
 * typed `env` export, so a missing var fails at push time rather than at 3am
 * inside an action.
 */
const app = defineApp({
  env: {
    ANTHROPIC_API_KEY: v.string(),
    ELEVENLABS_API_KEY: v.string(),
    CLERK_WEBHOOK_SECRET: v.string(),
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // PRD §6.3: only the desktop session mint/refresh path uses the Backend API.
    CLERK_SECRET_KEY: v.string(),
    ELEVENLABS_DEFAULT_VOICE_ID: v.optional(v.string()),
    // Comma-separated browser origins allowed to call the HTTP actions (dev localhost is implicit).
    ALLOWED_ORIGINS: v.optional(v.string()),
    // Optional against house style, deliberately: the knowledge base is one
    // subsystem, and a required var here would make the whole deployment refuse
    // to push until a key exists. Ingestion fails loudly instead (lib/voyage.ts).
    VOYAGE_API_KEY: v.optional(v.string()),
  },
});

app.use(rateLimiter);

export default app;
