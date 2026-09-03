import type { ActionCtx } from "../_generated/server.js";
import { internal } from "../_generated/api.js";
import type { Id } from "../_generated/dataModel.js";
import { embedQuery } from "./voyage.js";
import {
  buildRetrievedTurn,
  selectChunks,
  sourcesOf,
  type RetrievedChunk,
  type Source,
} from "../model/retrieval.js";

/**
 * Searching the user's documents for a turn.
 *
 * This lives in an action and cannot move: `ctx.vectorSearch` is action-only,
 * which is also why retrieval can never be a reactive query. The sequence is
 * embed the question -> vector search -> hydrate the matched rows, and each
 * step is one round trip, so the whole thing costs three.
 */

/** Over-fetch when scoping to collections, since the scope is applied after. */
const RAW_LIMIT = 24;

export interface Retrieved {
  readonly turn: string | null;
  readonly sources: readonly Source[];
}

export const NOTHING: Retrieved = { turn: null, sources: [] };

export async function retrieve(
  ctx: ActionCtx,
  userId: Id<"users">,
  question: string,
  collectionIds: readonly Id<"collections">[],
): Promise<Retrieved> {
  if (question.trim().length === 0) return NOTHING;

  const embedding = await embedQuery(question.slice(0, 8_000));

  const matches = await ctx.vectorSearch("chunks", "by_embedding", {
    vector: embedding,
    limit: RAW_LIMIT,
    // userId only, and deliberately: this filter is the account boundary, and
    // Convex vector filters have no `and`. Collection scoping is applied when
    // the rows are hydrated.
    filter: (q) => q.eq("userId", userId),
  });
  if (matches.length === 0) return NOTHING;

  const score = new Map(matches.map((m) => [m._id as string, m._score]));
  const rows = await ctx.runQuery(internal.knowledge.chunksByIds, {
    chunkIds: matches.map((m) => m._id),
    userId,
    ...(collectionIds.length === 0 ? {} : { collectionIds: [...collectionIds] }),
  });

  // Scores are matched by id, not by position: `chunksByIds` drops rows the
  // collection scope excludes, so the two arrays are not parallel.
  const chunks: RetrievedChunk[] = rows.map((row) => ({
    documentId: row.documentId,
    title: row.title,
    text: row.text,
    score: score.get(row.chunkId) ?? 0,
  }));

  const selected = selectChunks(chunks);
  return { turn: buildRetrievedTurn(selected), sources: sourcesOf(selected) };
}
