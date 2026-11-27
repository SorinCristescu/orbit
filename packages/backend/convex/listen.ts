import { v } from "convex/values";
import { action } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import type { Doc } from "./_generated/dataModel.js";
import { requireClerkSubject } from "./lib/identity.js";
import { enforceLimit } from "./rateLimit.js";
import { generateText } from "./lib/anthropic.js";
import { CHEAP_MODEL } from "./model/ids.js";
import { DETECT_SYSTEM_PROMPT, detectionPrompt, parseDetection } from "./lib/listen.js";

/** A detection that takes longer than this is late for a live conversation; treat it as "no". */
const DETECT_TIMEOUT_MS = 4_000;

/**
 * Was the other person's last utterance a question for the user? The
 * listening assistant calls this after each pause; a "yes" carries the
 * question restated so it stands on its own in the thread.
 */
export const detectQuestion = action({
  args: { transcript: v.string(), latest: v.string(), hasImage: v.boolean() },
  returns: v.object({ answer: v.boolean(), question: v.string() }),
  handler: async (ctx, args): Promise<{ answer: boolean; question: string }> => {
    const clerkId = await requireClerkSubject(ctx);
    const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, { clerkId });
    await enforceLimit(ctx, "listenDetect", user._id);
    if (args.latest.trim().length === 0) return { answer: false, question: "" };
    try {
      const raw = await generateText({
        model: CHEAP_MODEL,
        maxTokens: 300,
        timeoutMs: DETECT_TIMEOUT_MS,
        system: [{ type: "text", text: DETECT_SYSTEM_PROMPT }],
        messages: [{ role: "user", content: [{ type: "text", text: detectionPrompt(args) }] }],
      });
      return parseDetection(raw);
    } catch (error) {
      console.warn("listen: detection failed", error instanceof Error ? error.message : error);
      return { answer: false, question: "" };
    }
  },
});
