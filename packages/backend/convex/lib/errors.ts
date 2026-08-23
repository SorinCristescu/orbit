/**
 * PRD §5 F1 AC3: the error a user sees must be actionable, never a provider
 * stack trace. Anything unrecognised degrades to a generic line rather than
 * leaking internals into the UI.
 */
export function humanizeProviderError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message;
    if (/rate.?limit|429/i.test(message)) {
      return "Rate limited by the model provider. Wait a moment and retry.";
    }
    if (/overloaded|529/i.test(message)) {
      return "The model provider is overloaded right now. Retry in a few seconds.";
    }
    if (/authentication|401|invalid.*api.*key/i.test(message)) {
      return "The server's model credentials were rejected. Check the deployment configuration.";
    }
    if (/context|too many tokens|prompt is too long/i.test(message)) {
      return "This thread is too long for the selected model. Start a new thread or switch model.";
    }
    if (/abort|timeout|timed out/i.test(message)) {
      return "The model took too long to respond. Retry.";
    }
    if (/credit|billing|quota/i.test(message)) {
      return "The model provider reports a billing or quota problem.";
    }
  }
  return "The model could not complete this answer. Retry, or switch model.";
}

export function humanizeTranscriptionError(error: unknown): string {
  if (error instanceof Error) {
    if (/rate.?limit|429/i.test(error.message)) {
      return "Transcription is rate limited. Wait a moment and retry.";
    }
    if (/401|403|api.?key/i.test(error.message)) {
      return "The server's speech credentials were rejected.";
    }
  }
  return "Could not transcribe that clip. Try recording again.";
}
