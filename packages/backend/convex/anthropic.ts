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
import { NOTHING, retrieve } from "./lib/retrieval.js";
import {
  dedupeWebSources,
  resolveTools,
  toolDefinitions,
  type WebSource,
} from "./model/tools.js";

/** House style: Zod at every trust boundary. This one faces the public internet. */
const askRequest = z.object({
  threadId: z.string().min(1),
  modelOverride: z.string().refine(isModelId, "Unknown model").optional(),
  historyLimit: z.number().int().positive().max(400).optional(),
  // Answers to questions the listening assistant overheard draw on their own
  // budget. Absent for every other turn, which keeps the `ask` limit.
  purpose: z.literal("overheard").optional(),
});

/** The question to search on: the newest user turn's text, nothing older. */
function latestUserText(
  messages: readonly { role: string; blocks: readonly { type: string; text?: string }[] }[],
): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "user") continue;
    return message.blocks
      .filter((b) => b.type === "text" && b.text !== undefined)
      .map((b) => b.text)
      .join("\n");
  }
  return "";
}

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
    await enforceLimit(ctx, parsed.purpose === "overheard" ? "askOverheard" : "ask", user._id);
  } catch {
    return jsonError(429, "RATE_LIMITED", "Slow down a moment, then retry.");
  }

  const plan = await ctx.runQuery(internal.lib.context.retrievalPlan, {
    threadId,
    userId: user._id,
  });
  const routed = await routeTurn(
    ctx,
    user._id,
    threadId,
    plan.mode === "auto" && plan.hasDocuments,
  );

  // The router runs first because it can activate a skill, and a skill can
  // scope retrieval to a collection — so the collections are read after it.
  const context = await ctx.runQuery(internal.lib.context.forGeneration, {
    threadId,
    userId: user._id,
    ...(parsed.historyLimit === undefined ? {} : { historyLimit: parsed.historyLimit }),
  });

  // A skill that names a collection has *declared* it leans on those documents,
  // so under "auto" that declaration decides rather than the router: the user
  // already answered the question the router would be asked.
  const skillWantsKnowledge = context.collectionIds.length > 0;
  const shouldRetrieve =
    plan.hasDocuments &&
    (plan.mode === "always" ||
      (plan.mode === "auto" && (skillWantsKnowledge || routed.search)));
  let retrieved = NOTHING;
  if (shouldRetrieve) {
    try {
      retrieved = await retrieve(ctx, user._id, latestUserText(context.messages), context.collectionIds);
    } catch (error) {
      // Voyage being down must not cost the user their turn. The answer is
      // simply ungrounded, and says so by carrying no citations — but a silent
      // swallow makes "retrieval returned nothing" and "retrieval exploded"
      // look identical from the outside, so the reason is logged.
      console.error("retrieval failed", error);
      retrieved = NOTHING;
    }
  }

  const model: ModelId = parsed.modelOverride ?? context.model;
  const isFirstExchange = context.messages.length <= 1;

  const assistantMessageId = await ctx.runMutation(internal.messages.createAssistantPlaceholder, {
    threadId,
    userId: user._id,
    model,
    ...(retrieved.sources.length === 0
      ? {}
      : { sources: retrieved.sources.map((s) => ({ documentId: s.documentId as Id<"documents">, title: s.title })) }),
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
  const messages = toAnthropicMessages(
    context.messages,
    context.summary,
    context.answerLanguage,
    retrieved.turn ?? undefined,
  );

  // Server tools: Anthropic runs them inside the turn and streams the results
  // back, so there is no execute-and-resume loop here. Tool definitions sit
  // ahead of the system array in the cache hierarchy, which is why this is a
  // per-thread setting rather than something toggled mid-conversation.
  const activeTools = resolveTools(context.threadTools, context.skillTools);
  const tools = toolDefinitions(activeTools);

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
      const webSources: WebSource[] = [];

      try {
        controller.enqueue(sse({ type: "start", messageId: assistantMessageId, model }));

        for await (const event of streamGeneration({ model, system, messages, tools })) {
          if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") {
              controller.enqueue(sse({ type: "delta", text: event.delta.text }));
              await batcher.push(event.delta.text);
            } else if (event.delta.type === "citations_delta") {
              // Web search and fetch attach their sources to the text as it
              // streams. The docs require these be shown to the reader, so
              // they are collected rather than ignored.
              const { url, title } = event.delta.citation;
              if (url !== undefined && url.length > 0) {
                webSources.push({ url, title: title ?? url });
              }
            } else if (event.delta.type === "thinking_delta") {
              controller.enqueue(sse({ type: "thinking", text: event.delta.thinking }));
              await ctx.runMutation(internal.messages.appendThinking, {
                messageId: assistantMessageId,
                delta: event.delta.thinking,
              });
            }
          } else if (event.type === "content_block_start") {
            // A search or fetch can pause the stream for seconds. Saying which
            // one is running beats a cursor that appears to have frozen.
            const block = event.content_block;
            if (block?.type === "server_tool_use" && block.name !== undefined) {
              const label = block.name === "web_fetch" ? "Reading a page" : "Searching the web";
              controller.enqueue(sse({ type: "tool", name: block.name, label }));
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

        const cited = dedupeWebSources(webSources);
        if (cited.length > 0) {
          await ctx.runMutation(internal.messages.setWebSources, {
            messageId: assistantMessageId,
            webSources: cited,
          });
        }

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

const routerOutput = z.object({
  skills: z.array(z.string()).default([]),
  search: z.boolean().default(false),
});

/**
 * One cheap call routes the turn: which skills to activate, and whether to
 * search the knowledge base.
 *
 * PRD §5 F8 auto-activation with progressive disclosure — Haiku sees the new
 * user turn and the *descriptions* of enabled auto-activate skills; only the
 * skills it picks have their bodies loaded into the real request. The retrieval
 * decision rides along rather than costing a second round trip: both questions
 * are "does this message call for X", asked of the same text.
 *
 * ponytail: every candidate description is sent, no vector pre-filter. Fine
 * for tens of skills; add @convex-dev/rag over descriptions past ~50.
 */
async function routeTurn(
  ctx: { runQuery: ActionCtx["runQuery"]; runMutation: ActionCtx["runMutation"] },
  userId: Id<"users">,
  threadId: Id<"threads">,
  /** Whether asking about search is even meaningful — an empty library is not. */
  askAboutSearch: boolean,
): Promise<{ search: boolean }> {
  const thread = await ctx.runQuery(internal.threads.getInternal, { threadId });
  if (thread === null) return { search: false };
  const candidates: { _id: Id<"skills">; slug: string; description: string }[] = await ctx.runQuery(
    internal.skills.autoCandidates,
    { userId, exclude: thread.activeSkillIds },
  );
  if (candidates.length === 0 && !askAboutSearch) return { search: false };
  const userText = await ctx.runQuery(internal.messages.latestUserText, { threadId });
  if (userText.trim().length === 0) return { search: false };

  try {
    const raw = await generateText({
      model: CHEAP_MODEL,
      maxTokens: 200,
      system: [
        {
          type: "text",
          text:
            "You route a user's message. Reply with JSON only, of the form " +
            '{"skills": ["slug", ...], "search": true|false}' +
            ", and nothing else.\n" +
            "skills: the slugs whose description clearly applies to the message. When in doubt, [].\n" +
            "search: true when answering well needs the user's own uploaded documents — their notes, " +
            "papers, contracts, resume, or anything personal or project-specific that a general model " +
            "could not know. false for general knowledge, code, or anything the conversation already contains.",
        },
      ],
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                (candidates.length === 0
                  ? "Skills: (none)\n\n"
                  : `Skills:\n${candidates.map((c) => `- ${c.slug}: ${c.description}`).join("\n")}\n\n`) +
                `Message:\n${userText.slice(0, 4000)}`,
            },
          ],
        },
      ],
    });
    const routed = routerOutput.parse(JSON.parse(raw.trim().replace(/^```(?:json)?|```$/g, "")));
    const picked = candidates.filter((c) => routed.skills.includes(c.slug)).map((c) => c._id);
    if (picked.length > 0) {
      await ctx.runMutation(internal.threads.addActiveSkills, { threadId, skillIds: picked });
    }
    return { search: askAboutSearch && routed.search };
  } catch {
    // A routing miss costs nothing but a manual /slug; never block the turn.
    // Failing closed on search is the cheap side of the trade: an un-grounded
    // answer, not a failed one.
    return { search: false };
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
