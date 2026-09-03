import { z } from "zod";
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { DeltaBatcher } from "./lib/batcher.js";
import {
  ZERO_USAGE,
  generateText,
  mergeUsage,
  streamGeneration,
  type NormalizedUsage,
} from "./lib/anthropic.js";
import { buildSystem, toAnthropicMessages } from "./model/assemble.js";
import { computeCostUsd } from "./model/cost.js";
import { CHEAP_MODEL, CONTEXT_COLLAPSE_THRESHOLD_TOKENS, isModelId, type ModelId } from "./model/ids.js";
import { humanizeProviderError } from "./lib/errors.js";
import { enforceLimit } from "./rateLimit.js";
import { browserAction, jsonError, sseHeaders } from "./lib/http.js";

/** House style: Zod at every trust boundary. This one faces the public internet. */
const askRequest = z.object({
  threadId: z.string().min(1),
  modelOverride: z.string().refine(isModelId, "Unknown model").optional(),
  historyLimit: z.number().int().positive().max(400).optional(),
});

function sse(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

/**
 * PRD §3.2 — the dual path.
 *
 * The caller receives a token-level SSE stream, so the machine being typed on
 * feels immediate. The same loop batches deltas into the DB every 250 ms or 80
 * tokens (PRD's hard rule), so every *other* device re-renders from its
 * reactive subscription at roughly 4 Hz — indistinguishable from streaming at
 * reading speed, without thousands of writes per answer.
 *
 * ponytail: a client disconnect can cancel this request; the catch/finally
 * finalizes the row and crons.ts reaps anything it misses. Full lid-close
 * resilience (PRD §3.2) needs generation moved to a scheduled internal action
 * with the HTTP response tailing the DB — do that if disconnects during long
 * Opus answers prove to matter.
 */
export const ask = browserAction(async (ctx, request) => {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return jsonError(401, "UNAUTHENTICATED", "Sign in to continue.");

  let parsed;
  try {
    parsed = askRequest.parse(await request.json());
  } catch {
    return jsonError(400, "BAD_REQUEST", "Malformed request body.");
  }

  const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, {
    clerkId: identity.subject,
  });
  const threadId = parsed.threadId as Id<"threads">;

  try {
    await enforceLimit(ctx, "ask", user._id);
  } catch {
    return jsonError(429, "RATE_LIMITED", "Slow down a moment, then retry.");
  }

  await autoActivateSkills(ctx, user._id, threadId);

  const context = await ctx.runQuery(internal.lib.context.forGeneration, {
    threadId,
    userId: user._id,
    ...(parsed.historyLimit === undefined ? {} : { historyLimit: parsed.historyLimit }),
  });

  const model: ModelId = parsed.modelOverride ?? context.model;
  const isFirstExchange = context.messages.length <= 1;

  const assistantMessageId = await ctx.runMutation(internal.messages.createAssistantPlaceholder, {
    threadId,
    userId: user._id,
    model,
  });

  const system = buildSystem(
    {
      userName: context.userName,
      todayIso: new Date().toISOString().slice(0, 10),
      platformNote: undefined,
      ...(context.answerLanguage === undefined ? {} : { answerLanguage: context.answerLanguage }),
    },
    context.skills,
    context.memories,
  );
  const messages = toAnthropicMessages(context.messages, context.summary, context.answerLanguage);

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const batcher = new DeltaBatcher({
        onFlush: async (text) => {
          await ctx.runMutation(internal.messages.patchAssistantDelta, {
            messageId: assistantMessageId,
            delta: text,
          });
        },
      });

      let usage: NormalizedUsage = ZERO_USAGE;
      let stopReason = "end_turn";
      let settled = false;

      try {
        controller.enqueue(sse({ type: "start", messageId: assistantMessageId, model }));

        for await (const event of streamGeneration({ model, system, messages })) {
          if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") {
              controller.enqueue(sse({ type: "delta", text: event.delta.text }));
              await batcher.push(event.delta.text);
            } else if (event.delta.type === "thinking_delta") {
              controller.enqueue(sse({ type: "thinking", text: event.delta.thinking }));
              await ctx.runMutation(internal.messages.appendThinking, {
                messageId: assistantMessageId,
                delta: event.delta.thinking,
              });
            }
          } else if (event.type === "message_start") {
            usage = mergeUsage(usage, event.message.usage);
          } else if (event.type === "message_delta") {
            usage = mergeUsage(usage, event.usage);
            stopReason = event.delta.stop_reason ?? stopReason;
          } else if (event.type === "error") {
            throw new Error(`${event.error.type}: ${event.error.message}`);
          }
        }

        await batcher.flush();
        const costUsd = computeCostUsd(model, usage);

        await ctx.runMutation(internal.messages.finalizeAssistant, {
          messageId: assistantMessageId,
          stopReason,
          usage: { ...usage, costUsd },
        });
        await ctx.runMutation(internal.threads.recordUsage, {
          threadId,
          input: usage.inputTokens,
          output: usage.outputTokens,
          cacheRead: usage.cacheReadTokens,
        });
        settled = true;

        controller.enqueue(sse({ type: "done", stopReason, usage: { ...usage, costUsd } }));

        if (isFirstExchange) {
          await ctx.scheduler.runAfter(0, internal.anthropic.generateTitle, { threadId });
        }
        // PRD §5 F3(a): collapse once a turn's input exceeds the threshold.
        if (usage.inputTokens > CONTEXT_COLLAPSE_THRESHOLD_TOKENS) {
          await ctx.scheduler.runAfter(0, internal.anthropic.summarizeThread, { threadId });
        }
      } catch (error) {
        const message = humanizeProviderError(error);
        // Keep whatever streamed before the failure rather than discarding it.
        await batcher.flush().catch(() => undefined);
        await ctx.runMutation(internal.messages.markError, {
          messageId: assistantMessageId,
          error: message,
        });
        settled = true;
        controller.enqueue(sse({ type: "error", message }));
      } finally {
        if (!settled) {
          await ctx
            .runMutation(internal.messages.markError, {
              messageId: assistantMessageId,
              error: "The answer was interrupted. Retry.",
            })
            .catch(() => undefined);
        }
        controller.close();
      }
    },
  });

  return new Response(body, { status: 200, headers: sseHeaders() });
});

/**
 * PRD §4: the thread title is generated by Haiku after the first exchange.
 * Cheap enough that a failure is not worth surfacing — the thread simply keeps
 * its placeholder title.
 */
export const generateTitle = internalAction({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const messages: Doc<"messages">[] = await ctx.runQuery(internal.messages.forGeneration, {
      threadId,
      limit: 4,
    });
    const transcript = messages
      .flatMap((m) =>
        m.content
          .filter((b) => b.type === "text")
          .map((b) => `${m.role}: ${b.type === "text" ? b.text : ""}`),
      )
      .join("\n")
      .slice(0, 4000);

    if (transcript.trim().length === 0) return null;

    try {
      const title = await generateText({
        model: CHEAP_MODEL,
        maxTokens: 64,
        system: [
          {
            type: "text",
            text:
              "Produce a thread title of at most 6 words for the conversation below. " +
              "Use the conversation's own language. Plain text only: no quotes, no trailing period, no preamble.",
          },
        ],
        messages: [{ role: "user", content: [{ type: "text", text: transcript }] }],
      });

      const cleaned = title.replace(/^["'`]+|["'`.]+$/g, "").trim();
      if (cleaned.length > 0) {
        await ctx.runMutation(internal.threads.setTitle, { threadId, title: cleaned });
      }
    } catch {
      // A missing title is cosmetic; never fail the turn over it.
    }
    return null;
  },
});

const classifierOutput = z.array(z.string());

/**
 * PRD §5 F8 auto-activation with progressive disclosure: Haiku sees the new
 * user turn and the *descriptions* of enabled auto-activate skills; only the
 * skills it picks have their bodies loaded into the real request.
 *
 * ponytail: every candidate description is sent, no vector pre-filter. Fine
 * for tens of skills; add @convex-dev/rag over descriptions past ~50.
 */
async function autoActivateSkills(
  ctx: { runQuery: ActionCtx["runQuery"]; runMutation: ActionCtx["runMutation"] },
  userId: Id<"users">,
  threadId: Id<"threads">,
): Promise<void> {
  const thread = await ctx.runQuery(internal.threads.getInternal, { threadId });
  if (thread === null) return;
  const candidates: { _id: Id<"skills">; slug: string; description: string }[] = await ctx.runQuery(
    internal.skills.autoCandidates,
    { userId, exclude: thread.activeSkillIds },
  );
  if (candidates.length === 0) return;
  const userText = await ctx.runQuery(internal.messages.latestUserText, { threadId });
  if (userText.trim().length === 0) return;

  try {
    const raw = await generateText({
      model: CHEAP_MODEL,
      maxTokens: 200,
      system: [
        {
          type: "text",
          text:
            "You route a user's message to zero or more skills. Reply with a JSON array of the matching skill slugs and nothing else. " +
            "Pick a skill only when its description clearly applies; when in doubt reply [].",
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                `Skills:\n${candidates.map((c) => `- ${c.slug}: ${c.description}`).join("\n")}\n\n` +
                `Message:\n${userText.slice(0, 4000)}`,
            },
          ],
        },
      ],
    });
    const slugs = classifierOutput.parse(JSON.parse(raw.trim().replace(/^```(?:json)?|```$/g, "")));
    const picked = candidates.filter((c) => slugs.includes(c.slug)).map((c) => c._id);
    if (picked.length > 0) {
      await ctx.runMutation(internal.threads.addActiveSkills, { threadId, skillIds: picked });
    }
  } catch {
    // A routing miss costs nothing but a manual /slug; never block the turn.
  }
}

/**
 * PRD §5 F3(a): fold the oldest half of the un-summarised turns into the
 * running summary. Idempotent per run: `summarizedThroughMs` moves forward,
 * so a second scheduling only sees what is still verbatim.
 */
export const summarizeThread = internalAction({
  args: { threadId: v.id("threads") },
  returns: v.null(),
  handler: async (ctx, { threadId }) => {
    const thread = await ctx.runQuery(internal.threads.getInternal, { threadId });
    if (thread === null) return null;
    const verbatim: Doc<"messages">[] = await ctx.runQuery(internal.messages.forGeneration, {
      threadId,
      limit: 400,
    });
    const fresh = verbatim.filter((m) => m._creationTime > (thread.summarizedThroughMs ?? 0));
    if (fresh.length < 8) return null;
    const collapse = fresh.slice(0, Math.floor(fresh.length / 2));
    const last = collapse.at(-1);
    if (last === undefined) return null;

    const transcript = collapse
      .flatMap((m) =>
        m.content.filter((b) => b.type === "text").map((b) => `${m.role}: ${b.type === "text" ? b.text : ""}`),
      )
      .join("\n\n")
      .slice(0, 300_000);

    try {
      const summary = await generateText({
        model: CHEAP_MODEL,
        maxTokens: 2_000,
        system: [
          {
            type: "text",
            text:
              "Maintain a running summary of a conversation so a later turn can continue it without the original messages. " +
              "Keep decisions, facts, constraints, names, numbers and open questions; drop pleasantries. " +
              "Write in the conversation's language. Plain prose or terse bullets, no preamble.",
          },
        ],
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  (thread.summary === undefined ? "" : `Existing summary:\n${thread.summary}\n\n`) +
                  `New messages to fold in:\n${transcript}`,
              },
            ],
          },
        ],
      });
      if (summary.trim().length > 0) {
        await ctx.runMutation(internal.threads.setSummary, {
          threadId,
          summary: summary.trim(),
          throughMs: last._creationTime,
        });
      }
    } catch {
      // The next oversized turn reschedules; the thread still works meanwhile.
    }
    return null;
  },
});
