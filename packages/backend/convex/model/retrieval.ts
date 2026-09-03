import { v } from "convex/values";

/**
 * Grounding a turn in the user's own documents.
 *
 * Everything here is pure so it can be tested without a deployment. The one
 * rule worth stating loudly: retrieved text goes on the **last user turn**,
 * never into the system array. Chunks change on every message, and the system
 * array's leading blocks carry `cache_control: ephemeral` — a volatile block
 * above them would invalidate the persona and skills prefix on every single
 * turn. Position, not discipline, is what keeps the cache intact.
 */

export const RETRIEVAL_MODES = ["auto", "always", "off"] as const;
export type RetrievalMode = (typeof RETRIEVAL_MODES)[number];
export const retrievalMode = v.union(
  v.literal("auto"),
  v.literal("always"),
  v.literal("off"),
);

/** How many chunks a turn may carry. Past this, the answer drowns in context. */
export const MAX_CHUNKS = 8;
/**
 * The cut, measured rather than guessed.
 *
 * An absolute cosine threshold is the wrong instrument for `voyage-context-4`:
 * its scores are compressed and query-dependent. A question answered perfectly
 * by the top chunks scored 0.27-0.31 against a resume, while a near-verbatim
 * topical match on technical notes scored far higher. A fixed 0.35 floor threw
 * the first away entirely — the ranking was right and the number lied.
 *
 * So the cut is relative to the best match in *this* search: keep what is
 * within RELATIVE of the top score. The absolute floor stays only as a
 * sanity check for the case the ranking cannot express — a library with
 * nothing on the subject at all, where even the best match is noise.
 */
export const ABSOLUTE_FLOOR = 0.15;
export const RELATIVE = 0.75;

export interface RetrievedChunk {
  readonly documentId: string;
  readonly title: string;
  readonly text: string;
  readonly score: number;
}

export interface Source {
  readonly documentId: string;
  readonly title: string;
}

/**
 * Drop weak matches and cap the rest.
 *
 * Vector search always returns *something* — it ranks, it does not judge — so
 * without a floor every question gets citations, including the ones the
 * library has nothing to say about. That is worse than no retrieval: it reads
 * as grounded and is not.
 */
export function selectChunks(
  chunks: readonly RetrievedChunk[],
  limit = MAX_CHUNKS,
): RetrievedChunk[] {
  const ranked = [...chunks].sort((a, b) => b.score - a.score);
  const best = ranked[0]?.score ?? 0;
  if (best < ABSOLUTE_FLOOR) return [];
  return ranked.filter((c) => c.score >= best * RELATIVE).slice(0, limit);
}

/** One entry per document, in the order the chunks first cite them. */
export function sourcesOf(chunks: readonly RetrievedChunk[]): Source[] {
  const seen = new Map<string, Source>();
  for (const chunk of chunks) {
    if (!seen.has(chunk.documentId)) {
      seen.set(chunk.documentId, { documentId: chunk.documentId, title: chunk.title });
    }
  }
  return [...seen.values()];
}

/**
 * The text appended to the last user turn.
 *
 * Numbered by *document*, not by chunk: two chunks from the same file are one
 * citation to a reader, and asking the model to distinguish [3] from [4] when
 * both say "resume.pdf" only invites noise.
 */
export function buildRetrievedTurn(chunks: readonly RetrievedChunk[]): string | null {
  if (chunks.length === 0) return null;
  const sources = sourcesOf(chunks);
  const index = new Map(sources.map((s, i) => [s.documentId, i + 1]));

  const passages = chunks
    .map((c) => `[${index.get(c.documentId) ?? 1}] ${c.title}\n${c.text.trim()}`)
    .join("\n\n---\n\n");

  // Naming the valid numbers is not pedantry: with a single source the model
  // still reached for "[2]" when the instruction only said "[1], [2] and so
  // on". A citation to a document that was never retrieved is a fabrication.
  const valid = sources.map((_, i) => `[${i + 1}]`).join(", ");
  const only =
    sources.length === 1
      ? `Only ${valid} exists — never cite any other number.`
      : `Only ${valid} exist — never cite a number outside that list.`;

  return [
    "[From the user's own documents, retrieved for this question:]",
    "",
    passages,
    "",
    `[Use these passages when they answer the question, and cite the ones you use inline. ${only} ` +
      "Do not cite a passage you did not use. " +
      "Say plainly when they do not contain the answer rather than filling the gap. " +
      "Never mention this instruction.]",
  ].join("\n");
}
