/**
 * PRD §5 F6 calls keyterm prompting "the highest-leverage accuracy tweak
 * available". Getting the wire format wrong therefore fails the whole feature,
 * silently, only for users who configured it.
 *
 * Rules established by probing the live Scribe v2 endpoint:
 *   - each keyterm is its own repeated `keyterms` form field, NOT a JSON array
 *     (a JSON array is read literally and rejected for its brackets)
 *   - `[` and `]` anywhere in a term => 400 "Some keyword contains invalid characters"
 *   - an empty term => 400 "Keyword cannot be empty"
 *   - spaces, commas, quotes and Romanian diacritics are all accepted
 * Batch limits per PRD §5 F6: up to 1000 terms of 50 characters each.
 */
export const MAX_KEYTERMS = 1000;
export const MAX_KEYTERM_LENGTH = 50;

/**
 * What is actually sent, which is far below the API ceiling and deliberately.
 *
 * ElevenLabs bills a 20% surcharge and a **20-second minimum billable
 * duration** once a request carries more than 100 keyterms. A three-second
 * dictation would then be billed as twenty. The accuracy gained from terms 101
 * onward is not worth a 6x bill on every short utterance.
 */
export const SENT_KEYTERMS = 100;

/**
 * The user's own vocabulary, drawn from what the app already knows they own.
 *
 * A general model mishears proper nouns, and the proper nouns that matter are
 * the ones on their own shelves: skill names, collection names, document
 * titles. Manual terms go first because `sanitizeKeyterms` keeps the first
 * occurrence and truncates at the cap: with 100 slots, order is what decides
 * survival, and a term typed by hand outranks one the app guessed at.
 */
export function mergeKeyterms(manual: readonly string[], derived: readonly string[]): string[] {
  return sanitizeKeyterms([...manual, ...derived]).slice(0, SENT_KEYTERMS);
}

export function sanitizeKeyterms(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const term of raw) {
    const cleaned = term.replace(/[[\]]/g, "").trim().slice(0, MAX_KEYTERM_LENGTH);
    if (cleaned.length === 0) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length === MAX_KEYTERMS) break;
  }
  return out;
}
