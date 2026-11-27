import { z } from "zod";
import { ConvexError, v } from "convex/values";
import { action, type ActionCtx } from "./_generated/server.js";
import { env } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import { requireClerkSubject } from "./lib/identity.js";
import type { Doc } from "./_generated/dataModel.js";
import { enforceLimit } from "./rateLimit.js";
import { humanizeTranscriptionError } from "./lib/errors.js";
import { stripCodeForSpeech } from "./lib/text.js";
import { mergeKeyterms, realtimeKeyterms } from "./lib/keyterms.js";
import { browserAction, json, jsonError } from "./lib/http.js";
import {
  RESTORE_SYSTEM_PROMPT,
  hasRomanianDiacritics,
  mergeDiacritics,
  normalizeRomanian,
} from "./lib/romanian.js";
import { batchLanguage, realtimeLanguage, toIso1, type SttLanguage } from "./lib/sttLanguage.js";
import { generateText } from "./lib/anthropic.js";
import { CHEAP_MODEL } from "./model/ids.js";

/**
 * Romanian dictation, restored and verified.
 *
 * Scribe punctuates and hears Romanian well (3.1% WER on FLEURS), but it does
 * not reliably place ă/â/î/ș/ț — and in Romanian those change the word, not
 * just its look. A cheap model restores them; its output is then merged word
 * by word (`mergeDiacritics`) rather than trusted, because a model asked to add
 * diacritics will also happily fix grammar and drop fillers, quietly changing
 * what was said.
 *
 * The model runs only when Scribe placed no diacritics at all. That is the
 * failure worth a round-trip on the dictation hot path; a transcript that
 * already has them is returned as heard.
 *
 * Every exit returns usable text: a failed or slow call and a non-Romanian
 * transcript all fall through to the raw words, normalised.
 */
const RESTORE_TIMEOUT_MS = 2_500;

async function restoreRomanian(raw: string, language: string | undefined): Promise<string> {
  const normalized = normalizeRomanian(raw);
  if (toIso1(language) !== "ro") return normalized;
  if (normalized.trim().length === 0 || hasRomanianDiacritics(normalized)) return normalized;

  try {
    const corrected = await generateText({
      model: CHEAP_MODEL,
      maxTokens: 2_000,
      timeoutMs: RESTORE_TIMEOUT_MS,
      system: [{ type: "text", text: RESTORE_SYSTEM_PROMPT }],
      messages: [{ role: "user", content: [{ type: "text", text: normalized }] }],
    });
    return mergeDiacritics(normalized, corrected);
  } catch {
    // Dictation must never fail because a correction could not be made.
    return normalized;
  }
}

const API = "https://api.elevenlabs.io/v1";
/** PRD §0.2: 75 ms, Romanian supported, half the per-character price of v2/v3. */
/**
 * Multilingual v2 over Flash: it is the higher-quality model, and Romanian
 * prosody is where the difference is audible. It ignores `language_code`, so
 * the diacritics in the text are what tell it the language — which is exactly
 * what the normalisation above guarantees.
 */
const TTS_MODEL = "eleven_multilingual_v2";
const STT_MODEL = "scribe_v2";
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * Scribe returns a per-word confidence list rather than one number; the mean is
 * the useful summary for the UI ("re-record this?" is the only decision it drives).
 */
const scribeResponse = z.object({
  text: z.string(),
  language_code: z.string().optional(),
  language_probability: z.number().optional(),
  words: z.array(z.object({ text: z.string(), logprob: z.number().optional() })).optional(),
});

const voicesResponse = z.object({
  voices: z.array(
    z.object({
      voice_id: z.string(),
      name: z.string().nullish(),
      labels: z.record(z.string(), z.unknown()).nullish(),
    }),
  ),
});

interface Transcript {
  text: string;
  detectedLanguage?: string;
  confidence?: number;
}

/** Scribe reads the format from the filename; a WAV sent as "x.webm" is a guess it should not have to make. */
function filenameFor(type: string): string {
  if (type.includes("wav")) return "dictation.wav";
  if (type.includes("ogg")) return "dictation.ogg";
  if (type.includes("mp4") || type.includes("m4a")) return "dictation.m4a";
  return "dictation.webm";
}

/**
 * One batch Scribe v2 call, shared by the `transcribe` action (stored clips)
 * and the `/transcribe` route (dictation's refinement pass).
 *
 * `heard` is the language realtime detected for the same audio, which is the
 * best hint the batch call can get when the preference is "ro-en".
 */
async function transcribeBlob(
  ctx: ActionCtx,
  user: Doc<"users">,
  blob: Blob,
  options: { language: SttLanguage; heard?: string },
): Promise<Transcript> {
  const form = new FormData();
  form.append("file", blob, filenameFor(blob.type));
  form.append("model_id", STT_MODEL);
  // PRD §5 F6: Scribe's own filler removal is preferred over an LLM clean-up pass.
  form.append("no_verbatim", "true");
  form.append("diarize", "false");
  // "(laughter)" and "(coughs)" are not dictation.
  form.append("tag_audio_events", "false");
  const language = batchLanguage(options.language, options.heard);
  if (language !== undefined) form.append("language_code", language);

  // Each keyterm is its own repeated field. A JSON array is read literally
  // by the API and rejected for its brackets — verified against the live
  // endpoint, see lib/keyterms.ts.
  const derived: string[] = await ctx.runQuery(internal.knowledge.vocabulary, {
    userId: user._id,
  });
  for (const term of mergeKeyterms(user.preferences.sttKeyterms ?? [], derived)) {
    form.append("keyterms", term);
  }

  const response = await fetch(`${API}/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
    body: form,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`ElevenLabs STT ${response.status}: ${await response.text()}`);
  }
  const parsed = scribeResponse.parse(await response.json());

  const logprobs = (parsed.words ?? [])
    .map((w) => w.logprob)
    .filter((p): p is number => p !== undefined);
  // Word confidence is what "re-record this?" needs; language probability is
  // only the fallback when Scribe returns no words.
  const confidence =
    logprobs.length > 0
      ? Math.exp(logprobs.reduce((a, b) => a + b, 0) / logprobs.length)
      : parsed.language_probability;

  const text = await restoreRomanian(parsed.text, parsed.language_code ?? language);
  return {
    text,
    ...(parsed.language_code === undefined ? {} : { detectedLanguage: parsed.language_code }),
    ...(confidence === undefined ? {} : { confidence }),
  };
}

const sttLanguage = v.union(v.literal("auto"), v.literal("ro-en"), v.literal("ro"), v.literal("en"));

export const transcribe = action({
  args: { storageId: v.id("_storage"), languageOverride: v.optional(sttLanguage) },
  returns: v.object({
    text: v.string(),
    detectedLanguage: v.optional(v.string()),
    confidence: v.optional(v.number()),
  }),
  handler: async (ctx, { storageId, languageOverride }) => {
    const clerkId = await requireClerkSubject(ctx);
    const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, {
      clerkId,
    });
    await enforceLimit(ctx, "transcribe", user._id);

    const blob = await ctx.storage.get(storageId);
    if (blob === null) {
      throw new ConvexError({ code: "AUDIO_NOT_FOUND", message: "That recording is gone." });
    }

    try {
      return await transcribeBlob(ctx, user, blob, {
        language: languageOverride ?? user.preferences.sttLanguage,
      });
    } catch (error) {
      throw new ConvexError({
        code: "TRANSCRIPTION_FAILED",
        message: humanizeTranscriptionError(error),
      });
    }
  },
});

/** A dictation clip is seconds long; anything near this is a stuck recorder, not speech. */
const MAX_DICTATION_BYTES = 20 * 1024 * 1024;

/**
 * Dictation's refinement pass: the raw recording in the body, the transcript
 * back, one round-trip. No upload to storage first — the clip is not kept, so
 * storing it would only add two network legs to the time before text lands.
 *
 * `?heard=` carries the language realtime detected for the same audio.
 */
export const transcribeAudio = browserAction(async (ctx, request) => {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return jsonError(401, "UNAUTHENTICATED", "Sign in to continue.");

  const blob = await request.blob();
  if (blob.size === 0) return jsonError(400, "EMPTY_AUDIO", "That recording was empty.");
  if (blob.size > MAX_DICTATION_BYTES) return jsonError(413, "TOO_LONG", "That recording is too long.");

  const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, {
    clerkId: identity.subject,
  });
  try {
    await enforceLimit(ctx, "transcribe", user._id);
  } catch {
    return jsonError(429, "RATE_LIMITED", "Slow down a moment, then retry.");
  }

  const heard = new URL(request.url).searchParams.get("heard") ?? undefined;
  try {
    const transcript = await transcribeBlob(ctx, user, blob, {
      language: user.preferences.sttLanguage,
      ...(heard === undefined ? {} : { heard }),
    });
    return json(transcript);
  } catch (error) {
    return jsonError(502, "TRANSCRIPTION_FAILED", humanizeTranscriptionError(error));
  }
});

/**
 * Everything a live dictation needs to open its socket, in one call: a
 * single-use realtime token (15-minute lifetime, consumed on use — PRD §0.2,
 * which is how the api key never reaches the client) plus the language and
 * keyterms the socket is configured with.
 *
 * The desktop app mints one ahead of time, so pressing the hotkey never waits
 * on this.
 */
export const dictationSession = action({
  args: {},
  returns: v.object({
    token: v.string(),
    languageCode: v.union(v.string(), v.null()),
    secondaryLanguages: v.array(v.string()),
    keyterms: v.array(v.string()),
  }),
  handler: async (
    ctx,
  ): Promise<{ token: string; languageCode: string | null; secondaryLanguages: string[]; keyterms: string[] }> => {
    const clerkId = await requireClerkSubject(ctx);
    const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, {
      clerkId,
    });
    await enforceLimit(ctx, "mintScribeToken", user._id);

    const [response, derived]: [Response, string[]] = await Promise.all([
      fetch(`${API}/single-use-token/realtime_scribe`, {
        method: "POST",
        headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
      ctx.runQuery(internal.knowledge.vocabulary, { userId: user._id }),
    ]);
    if (!response.ok) {
      // The status is the diagnosis: 401 is a key without the realtime scope,
      // 429 is a rate limit, and a generic "retry" message hides both.
      const detail = await response.text().catch(() => "");
      throw new ConvexError({
        code: "TOKEN_MINT_FAILED",
        message:
          response.status === 401
            ? "The ElevenLabs API key cannot mint a realtime token. Check its permissions."
            : `Could not start live dictation (${response.status}). ${detail.slice(0, 160)}`.trim(),
      });
    }
    const parsed = z.object({ token: z.string() }).parse(await response.json());
    // Only the token crosses the boundary — never the api key, never the raw body.
    return {
      token: parsed.token,
      ...realtimeLanguage(user.preferences.sttLanguage),
      keyterms: realtimeKeyterms(user.preferences.sttKeyterms ?? [], derived),
    };
  },
});

const speakRequest = z.object({
  text: z.string().min(1).max(20_000),
  voiceId: z.string().min(1).optional(),
});

/**
 * PRD §5 F7: audio must start under 800 ms, so the ElevenLabs stream is piped
 * straight through rather than buffered and re-served.
 */
export const speak = browserAction(async (ctx, request) => {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return jsonError(401, "UNAUTHENTICATED", "Sign in to continue.");

  let parsed;
  try {
    parsed = speakRequest.parse(await request.json());
  } catch {
    return jsonError(400, "BAD_REQUEST", "Malformed request body.");
  }

  const user = await ctx.runQuery(internal.users.requireByClerkId, { clerkId: identity.subject });
  try {
    await enforceLimit(ctx, "speak", user._id);
  } catch {
    return jsonError(429, "RATE_LIMITED", "Slow down a moment, then retry.");
  }

  const spoken = stripCodeForSpeech(parsed.text);
  if (spoken.length === 0) {
    return jsonError(422, "NOTHING_TO_SPEAK", "That message is all code — nothing to read aloud.");
  }

  const voiceId = parsed.voiceId ?? user.preferences.ttsVoiceId;
  const upstream = await fetch(
    `${API}/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: spoken,
        model_id: TTS_MODEL,
        voice_settings: { stability: 0.5, similarity_boost: 0.75 },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (!upstream.ok || upstream.body === null) {
    return jsonError(502, "TTS_FAILED", "Could not generate audio. Retry.");
  }

  return new Response(upstream.body, {
    status: 200,
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
  });
});

/**
 * Diacritics for text the user *typed*, on request.
 *
 * Never automatic, and that is the whole design: "fata" and "fată" are
 * different words, so silently rewriting typed text would put words in the
 * user's mouth. The same guard as dictation applies — a correction that
 * changes more than diacritics, casing and punctuation is discarded — so the
 * worst case is that the button appears to do nothing.
 */
export const restoreDiacritics = action({
  args: { text: v.string() },
  returns: v.object({ text: v.string(), changed: v.boolean() }),
  handler: async (ctx, { text }): Promise<{ text: string; changed: boolean }> => {
    const clerkId = await requireClerkSubject(ctx);
    const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, { clerkId });
    await enforceLimit(ctx, "restoreText", user._id);

    const normalized = normalizeRomanian(text);
    if (normalized.trim().length === 0) return { text: normalized, changed: false };
    if (normalized.length > 20_000) {
      throw new ConvexError({
        code: "TOO_LONG",
        message: "That is too much text to correct at once.",
      });
    }

    try {
      const corrected = mergeDiacritics(
        normalized,
        await generateText({
          model: CHEAP_MODEL,
          maxTokens: 8_000,
          system: [{ type: "text", text: RESTORE_SYSTEM_PROMPT }],
          messages: [{ role: "user", content: [{ type: "text", text: normalized }] }],
        }),
      );
      return { text: corrected, changed: corrected !== text };
    } catch {
      throw new ConvexError({
        code: "RESTORE_FAILED",
        message: "Could not add diacritics just now.",
      });
    }
  },
});

/**
 * The voices available for read-aloud.
 *
 * Judging a voice on Romanian is something only the user can do by ear, so the
 * app's job is to list them and get out of the way.
 */
export const listVoices = action({
  args: {},
  returns: v.array(v.object({ voiceId: v.string(), name: v.string(), labels: v.string() })),
  handler: async (ctx) => {
    await requireClerkSubject(ctx);
    try {
      const response = await fetch(`${API}/voices`, {
        headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        // A key without `voices_read` is the likely case and has a specific
        // fix, so it gets a sentence rather than a JSON dump. Speech itself
        // uses a different permission and keeps working meanwhile.
        throw new Error(
          detail.includes("voices_read")
            ? "The ElevenLabs API key is missing the voices_read permission. Add it to the key, or paste a voice ID below."
            : `ElevenLabs returned ${response.status}.`,
        );
      }
      const parsed = voicesResponse.parse(await response.json());
      return parsed.voices.map((voice) => ({
        voiceId: voice.voice_id,
        name: voice.name ?? "Unnamed",
        labels: Object.values(voice.labels ?? {})
          .filter((v): v is string => typeof v === "string")
          .join(" · "),
      }));
    } catch (error) {
      throw new ConvexError({
        code: "VOICES_FAILED",
        message: `Could not load the voice list. ${error instanceof Error ? error.message : ""}`.trim(),
      });
    }
  },
});
