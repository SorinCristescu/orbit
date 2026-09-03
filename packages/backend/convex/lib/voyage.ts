import { ConvexError } from "convex/values";
import { z } from "zod";
import { env } from "../_generated/server.js";

/**
 * Embeddings through Voyage's contextualised endpoint.
 *
 * `voyage-context-4` embeds each chunk *with the rest of its document in view*,
 * which is why the chunker upstream can stay simple: a chunk that begins
 * mid-thought still carries its surroundings into the vector. That is also why
 * this is not the ordinary `/v1/embeddings` route — the payload nests chunks
 * per document (`inputs: [[chunk, chunk, ...]]`) rather than flattening them.
 */
const API = "https://api.voyageai.com/v1/contextualizedembeddings";
const MODEL = "voyage-context-4";

/** Must equal the `dimensions` on the chunks vector index. */
export const EMBEDDING_DIMENSIONS = 1024;
/** float64 per component: what one chunk costs in the vector index. */
export const BYTES_PER_EMBEDDING = EMBEDDING_DIMENSIONS * 8;

const REQUEST_TIMEOUT_MS = 60_000;
/** Voyage caps a request at 1,000 inputs; stay well under it per document. */
const MAX_CHUNKS_PER_REQUEST = 128;

const response = z.object({
  data: z.array(
    z.object({
      data: z.array(z.object({ embedding: z.array(z.number()) })),
    }),
  ),
});

function apiKey(): string {
  const key = env.VOYAGE_API_KEY;
  if (key === undefined || key.length === 0) {
    throw new ConvexError({
      code: "VOYAGE_NOT_CONFIGURED",
      message:
        "The knowledge base needs a Voyage API key. Set it with: npx convex env set VOYAGE_API_KEY <key>",
    });
  }
  return key;
}

export function batchChunks<T>(items: readonly T[], size = MAX_CHUNKS_PER_REQUEST): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

async function call(inputs: string[][], inputType: "document" | "query"): Promise<number[][]> {
  const res = await fetch(API, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      inputs,
      input_type: inputType,
      output_dimension: EMBEDDING_DIMENSIONS,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new ConvexError({
      code: "EMBEDDING_FAILED",
      message:
        res.status === 401
          ? "Voyage rejected the API key."
          : res.status === 429
            ? "Voyage rate limit reached. Try again shortly."
            : `Could not generate embeddings (${res.status}). ${detail.slice(0, 200)}`,
    });
  }

  const parsed = response.parse(await res.json());
  return parsed.data.flatMap((doc) => doc.data.map((d) => d.embedding));
}

/**
 * One document's chunks, in order. Batched only when a document is very large;
 * each batch still travels as one nested input so the model sees the chunks
 * together rather than in isolation.
 */
export async function embedDocument(chunks: readonly string[]): Promise<number[][]> {
  if (chunks.length === 0) return [];
  const out: number[][] = [];
  for (const batch of batchChunks(chunks)) {
    out.push(...(await call([batch], "document")));
  }
  if (out.length !== chunks.length) {
    throw new ConvexError({
      code: "EMBEDDING_FAILED",
      message: "Voyage returned a different number of embeddings than chunks sent.",
    });
  }
  return out;
}

/** `input_type: "query"` is not cosmetic — it is what makes a question match an answer. */
export async function embedQuery(text: string): Promise<number[]> {
  const [embedding] = await call([[text]], "query");
  if (embedding === undefined) {
    throw new ConvexError({ code: "EMBEDDING_FAILED", message: "No embedding returned." });
  }
  return embedding;
}
