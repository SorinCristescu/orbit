/**
 * PRD §5 F7 AC3: TTS must skip code, not read it character by character.
 * Fenced blocks go first, then inline spans, then the leftover markdown
 * punctuation that otherwise gets vocalised as "asterisk asterisk".
 */
export function stripCodeForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " (code block skipped) ")
    .replace(/~~~[\s\S]*?~~~/g, " (code block skipped) ")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__|\*|_)/g, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** An unterminated fence would otherwise swallow the entire remaining answer. */
export function hasUnbalancedFence(input: string): boolean {
  return (input.match(/```/g) ?? []).length % 2 !== 0;
}
