import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { env } from "../_generated/server.js";
import type { ModelId } from "../model/ids.js";
import { MAX_OUTPUT_TOKENS, wireModel } from "../model/ids.js";
import { reconcile, type ReasoningSettings } from "../model/reasoning.js";
import { parseSseFrames } from "./sse.js";

/**
 * Transport is hand-rolled `fetch` rather than the SDK: Convex's V8 runtime
 * cannot bundle `@anthropic-ai/sdk` (its credential resolver statically imports
 * `node:fs`), and an HTTP action cannot opt into the Node runtime. The SDK's
 * *types* are still authoritative here — `import type` is erased at compile
 * time, so we get the real wire types with none of the bundle.
 *
 * This is also what PRD §2 asked for: raw access to cache_control, thinking,
 * and image blocks rather than a provider abstraction.
 */
const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

export interface GenerateRequest {
  readonly model: ModelId;
  readonly system: Anthropic.TextBlockParam[];
  readonly messages: Anthropic.MessageParam[];
  readonly maxTokens?: number;
  /** Unset falls back to the per-model default in model/reasoning.ts. */
  readonly reasoning?: Partial<ReasoningSettings>;
  /** Server tools (web search). Omitted entirely when the turn may not search. */
  readonly tools?: readonly unknown[];
  /** generateText only: give up sooner than the 60 s default (dictation is on a budget). */
  readonly timeoutMs?: number;
}

/**
 * Per-model request shaping. The 5-series supports adaptive thinking and the
 * effort control; Haiku 4.5 predates both and rejects them, so capability is
 * keyed off the model rather than assumed uniform.
 */
function shapeFor(
  model: ModelId,
  maxTokens: number | undefined,
  requested: Partial<ReasoningSettings> | undefined,
): Record<string, unknown> {
  // Haiku 4.5 predates both adaptive thinking and the effort control and
  // rejects either, so capability is keyed off the model, not assumed uniform.
  if (model === "claude-haiku-4-5-20251001") {
    return { model: wireModel(model), max_tokens: maxTokens ?? 8192 };
  }

  const { thinking, effort } = reconcile(model, requested ?? {});
  return {
    model: wireModel(model),
    max_tokens: maxTokens ?? MAX_OUTPUT_TOKENS,
    // display:"summarized" is opt-in; the default omits the text, which would
    // render a collapsed thinking panel as blank.
    thinking:
      thinking === "adaptive" ? { type: "adaptive", display: "summarized" } : { type: "disabled" },
    output_config: { effort },
  };
}

function headers(): HeadersInit {
  return {
    "x-api-key": env.ANTHROPIC_API_KEY,
    "anthropic-version": API_VERSION,
    "content-type": "application/json",
  };
}

/** House style: Zod at every trust boundary, and provider JSON is one. */
const usageSchema = z.object({
  input_tokens: z.number().optional(),
  output_tokens: z.number().optional(),
  cache_creation_input_tokens: z.number().nullish(),
  cache_read_input_tokens: z.number().nullish(),
});

const streamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message_start"), message: z.object({ usage: usageSchema }) }),
  z.object({
    type: z.literal("content_block_delta"),
    delta: z.union([
      z.object({ type: z.literal("text_delta"), text: z.string() }),
      z.object({ type: z.literal("thinking_delta"), thinking: z.string() }),
      z.object({ type: z.literal("signature_delta") }).loose(),
      z.object({ type: z.literal("input_json_delta") }).loose(),
      // Web search attaches its citations to the text block as it streams.
      // These are what the docs require be shown alongside the answer, so they
      // are parsed rather than ignored.
      z.object({
        type: z.literal("citations_delta"),
        citation: z
          .object({ url: z.string().optional(), title: z.string().nullish() })
          .loose(),
      }),
    ]),
  }),
  z.object({
    type: z.literal("message_delta"),
    delta: z.object({ stop_reason: z.string().nullish() }),
    usage: usageSchema.optional(),
  }),
  z.object({ type: z.literal("message_stop") }),
  z.object({
    type: z.literal("error"),
    error: z.object({ type: z.string(), message: z.string() }),
  }),
  z.object({ type: z.literal("ping") }),
  z.object({
    type: z.literal("content_block_start"),
    content_block: z
      .object({ type: z.string(), name: z.string().optional() })
      .loose()
      .optional(),
  }).loose(),
  z.object({ type: z.literal("content_block_stop") }).loose(),
]);

export type StreamEvent = z.infer<typeof streamEvent>;

export interface NormalizedUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationTokens: number;
  readonly cacheReadTokens: number;
}

export const ZERO_USAGE: NormalizedUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
};

export function mergeUsage(
  base: NormalizedUsage,
  raw: z.infer<typeof usageSchema> | undefined,
): NormalizedUsage {
  if (raw === undefined) return base;
  return {
    // message_start carries input/cache counts; message_delta carries the
    // running output count. Taking the max means either arrival order is safe.
    inputTokens: Math.max(base.inputTokens, raw.input_tokens ?? 0),
    outputTokens: Math.max(base.outputTokens, raw.output_tokens ?? 0),
    cacheCreationTokens: Math.max(base.cacheCreationTokens, raw.cache_creation_input_tokens ?? 0),
    cacheReadTokens: Math.max(base.cacheReadTokens, raw.cache_read_input_tokens ?? 0),
  };
}

export class AnthropicError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AnthropicError";
    this.status = status;
  }
}

/**
 * Yields validated SSE events. Frames are split on the blank-line delimiter and
 * a partial trailing frame is carried across chunk boundaries — a `data:` line
 * is not guaranteed to arrive whole.
 */
export async function* streamGeneration(
  request: GenerateRequest,
): AsyncGenerator<StreamEvent, void, undefined> {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      ...shapeFor(request.model, request.maxTokens, request.reasoning),
      system: request.system,
      messages: request.messages,
      // Tools sit ahead of the system array in the cache hierarchy, so toggling
      // them mid-thread would invalidate the cached prefix. They are a
      // per-thread setting for exactly that reason.
      ...(request.tools === undefined || request.tools.length === 0
        ? {}
        : { tools: request.tools }),
      stream: true,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok || response.body === null) {
    const detail = response.body === null ? "empty response body" : await response.text();
    throw new AnthropicError(`Anthropic ${response.status}: ${detail}`, response.status);
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      const { payloads, rest } = parseSseFrames(buffer + value);
      buffer = rest;

      for (const payload of payloads) {
        const parsed = streamEvent.safeParse(JSON.parse(payload));
        // An event shape we do not model is not fatal — the provider adds new
        // ones, and dropping an unknown ping must never kill a live answer.
        if (parsed.success) yield parsed.data;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

const messageResponse = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).loose()),
  stop_reason: z.string().nullish(),
  usage: usageSchema.optional(),
});

/** Non-streaming call, for the short Haiku jobs (titles, classification). */
export async function generateText(request: GenerateRequest): Promise<string> {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      ...shapeFor(request.model, request.maxTokens, request.reasoning),
      system: request.system,
      messages: request.messages,
    }),
    signal: AbortSignal.timeout(request.timeoutMs ?? 60_000),
  });

  if (!response.ok) {
    throw new AnthropicError(
      `Anthropic ${response.status}: ${await response.text()}`,
      response.status,
    );
  }

  const parsed = messageResponse.parse(await response.json());
  return parsed.content
    .filter((b) => b.type === "text" && b.text !== undefined)
    .map((b) => b.text ?? "")
    .join("")
    .trim();
}
