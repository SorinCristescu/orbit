import { z } from "zod";
import { ConvexError, v } from "convex/values";
import { action } from "./_generated/server.js";
import { env } from "./_generated/server.js";
import { internal } from "./_generated/api.js";
import { requireClerkSubject } from "./lib/identity.js";
import type { Doc } from "./_generated/dataModel.js";
import { enforceLimit } from "./rateLimit.js";
import { humanizeTranscriptionError } from "./lib/errors.js";
import { stripCodeForSpeech } from "./lib/text.js";
import { mergeKeyterms } from "./lib/keyterms.js";
import { browserAction, jsonError } from "./lib/http.js";
import {
  RESTORE_SYSTEM_PROMPT,
  isSafeCorrection,
  normalizeRomanian,
} from "./lib/romanian.js";
import { generateText } from "./lib/anthropic.js";
import { CHEAP_MODEL } from "./model/ids.js";

/**
 * Romanian dictation, restored and verified.
 *
 * Scribe punctuates and hears Romanian well (3.1% WER on FLEURS), but it does
 * not reliably place ă/â/î/ș/ț — and in Romanian those change the word, not
 * just its look. A cheap model restores them; the result is then *checked*
 * rather than trusted, because a model asked to add diacritics will also
 * happily fix grammar and drop fillers, quietly changing what was said.
 *
 * Every exit returns usable text: a rejected correction, a failed call and a
 * non-Romanian transcript all fall through to the raw words, normalised.
 */
async function restoreRomanian(raw: string, language: string | undefined): Promise<string> {
  const normalized = normalizeRomanian(raw);
  if (language === undefined || !language.toLowerCase().startsWith("ro")) return normalized;
  if (normalized.trim().length === 0) return normalized;

  try {
    const corrected = await generateText({
      model: CHEAP_MODEL,
      maxTokens: 2_000,
      system: [{ type: "text", text: RESTORE_SYSTEM_PROMPT }],
      messages: [{ role: "user", content: [{ type: "text", text: normalized }] }],
    });
    const cleaned = normalizeRomanian(corrected.trim());
    return isSafeCorrection(normalized, cleaned) ? cleaned : normalized;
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

export const transcribe = action({
  args: { storageId: v.id("_storage"), languageOverride: v.optional(v.string()) },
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

    const language = languageOverride ?? user.preferences.sttLanguage;
    const form = new FormData();
    form.append("file", blob, "dictation.webm");
    form.append("model_id", STT_MODEL);
    // PRD §5 F6: Scribe's own filler removal is preferred over an LLM clean-up pass.
    form.append("no_verbatim", "true");
    form.append("diarize", "false");
    // "auto" means: send nothing and let Scribe detect, including mid-sentence
    // RO/EN switching — the reason Scribe was chosen over Nova-3 (PRD §0.2).
    if (language !== "auto") form.append("language_code", language);

    // Each keyterm is its own repeated field. A JSON array is read literally
    // by the API and rejected for its brackets — verified against the live
    // endpoint, see lib/keyterms.ts.
    const derived: string[] = await ctx.runQuery(internal.knowledge.vocabulary, {
      userId: user._id,
    });
    for (const term of mergeKeyterms(user.preferences.sttKeyterms ?? [], derived)) {
      form.append("keyterms", term);
    }

    try {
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
      const confidence =
        parsed.language_probability ??
        (logprobs.length > 0
          ? Math.exp(logprobs.reduce((a, b) => a + b, 0) / logprobs.length)
          : undefined);

      const text = await restoreRomanian(parsed.text, parsed.language_code);

      return {
        text,
        ...(parsed.language_code === undefined ? {} : { detectedLanguage: parsed.language_code }),
        ...(confidence === undefined ? {} : { confidence }),
      };
    } catch (error) {
      throw new ConvexError({
        code: "TRANSCRIPTION_FAILED",
        message: humanizeTranscriptionError(error),
      });
    }
  },
});

/**
 * PRD §0.2: the realtime path authenticates from the client with a single-use
 * token that expires in 15 minutes and is consumed on use — which is how live
 * dictation stays compatible with §3.1. Built now, consumed in P6.
 */
export const mintScribeToken = action({
  args: {},
  returns: v.object({ token: v.string() }),
  handler: async (ctx) => {
    const clerkId = await requireClerkSubject(ctx);
    const user: Doc<"users"> = await ctx.runQuery(internal.users.requireByClerkId, {
      clerkId,
    });
    await enforceLimit(ctx, "mintScribeToken", user._id);

    const response = await fetch(`${API}/single-use-token/realtime_scribe`, {
      method: "POST",
      headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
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
    return { token: parsed.token };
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
      const corrected = normalizeRomanian(
        (
          await generateText({
            model: CHEAP_MODEL,
            maxTokens: 8_000,
            system: [{ type: "text", text: RESTORE_SYSTEM_PROMPT }],
            messages: [{ role: "user", content: [{ type: "text", text: normalized }] }],
          })
        ).trim(),
      );
      if (!isSafeCorrection(normalized, corrected)) {
        return { text: normalized, changed: normalized !== text };
      }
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
