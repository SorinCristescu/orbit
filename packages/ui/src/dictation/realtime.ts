/**
 * The Scribe v2 Realtime wire contract, kept pure so it can be tested.
 *
 * The first realtime client failed silently for a day because its field names
 * were reconstructed from an SDK example (`type`/`audio` instead of
 * `message_type`/`audio_base_64`), and its final commit never came back. The
 * names below are taken from the published AsyncAPI schema, where
 * `message_type`, `audio_base_64`, `commit` and `sample_rate` are all
 * *required* on every `input_audio_chunk` — the old commit omitted
 * `sample_rate`.
 */

export const REALTIME_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
export const REALTIME_MODEL = "scribe_v2_realtime";
export const SAMPLE_RATE = 16_000;

export interface DictationSession {
  readonly token: string;
  readonly languageCode: string | null;
  readonly secondaryLanguages: readonly string[];
  readonly keyterms: readonly string[];
}

export function realtimeUrl(session: DictationSession): string {
  const params = new URLSearchParams({
    model_id: REALTIME_MODEL,
    token: session.token,
    audio_format: `pcm_${SAMPLE_RATE}`,
    // Dictation ends when the user says so, not at the first pause.
    commit_strategy: "manual",
    no_verbatim: "true",
    include_language_detection: "true",
  });
  if (session.languageCode !== null) params.set("language_code", session.languageCode);
  for (const code of session.secondaryLanguages) params.append("secondary_languages", code);
  for (const term of session.keyterms) params.append("keyterms", term);
  return `${REALTIME_URL}?${params.toString()}`;
}

export function audioMessage(audioBase64: string, commit = false): string {
  return JSON.stringify({
    message_type: "input_audio_chunk",
    audio_base_64: audioBase64,
    commit,
    sample_rate: SAMPLE_RATE,
  });
}

export type RealtimeMessage =
  | { readonly kind: "started" }
  | { readonly kind: "partial"; readonly text: string }
  | { readonly kind: "committed"; readonly text: string }
  | { readonly kind: "language"; readonly code: string }
  | { readonly kind: "warning"; readonly message: string }
  | { readonly kind: "error"; readonly type: string; readonly message: string }
  | { readonly kind: "ignored" };

/** Every error the schema names; all of them end the dictation, and each names its own cause. */
const ERROR_TYPES = new Set([
  "error",
  "auth_error",
  "quota_exceeded",
  "commit_throttled",
  "unaccepted_terms",
  "rate_limited",
  "queue_overflow",
  "resource_exhausted",
  "session_time_limit_exceeded",
  "input_error",
  "invalid_request",
  "chunk_size_exceeded",
  "insufficient_audio_activity",
  "transcriber_error",
]);

export function parseMessage(raw: string): RealtimeMessage {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { kind: "ignored" };
  }
  const type = typeof data["message_type"] === "string" ? data["message_type"] : "";
  const text = typeof data["text"] === "string" ? data["text"] : "";

  switch (type) {
    case "session_started":
      return { kind: "started" };
    case "partial_transcript":
      return { kind: "partial", text };
    case "committed_transcript":
      return { kind: "committed", text };
    case "committed_transcript_with_timestamps": {
      const code = data["language_code"];
      return typeof code === "string" && code.length > 0 ? { kind: "language", code } : { kind: "ignored" };
    }
    case "warning":
      return { kind: "warning", message: String(data["warning"] ?? "") };
  }
  if (ERROR_TYPES.has(type)) {
    const message = typeof data["error"] === "string" && data["error"].length > 0 ? data["error"] : type;
    return { kind: "error", type, message };
  }
  return { kind: "ignored" };
}

/**
 * Committed segments plus the unstable tail. With manual commits there is
 * normally one segment, but the server may still split a long utterance, and
 * text the user could see must never be dropped because it was not final.
 */
export class TranscriptBuffer {
  private readonly segments: string[] = [];
  private partial = "";

  apply(message: RealtimeMessage): void {
    if (message.kind === "partial") this.partial = message.text;
    if (message.kind === "committed") {
      const text = message.text.trim();
      if (text.length > 0) this.segments.push(text);
      this.partial = "";
    }
  }

  /** Everything heard so far, for live display. */
  text(): string {
    return [...this.segments, this.partial.trim()].filter((s) => s.length > 0).join(" ");
  }

  /** Committed text only. */
  committed(): string {
    return this.segments.join(" ");
  }
}
