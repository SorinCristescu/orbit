import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server.js";
import { requireUser } from "./lib/identity.js";
import { normalizeRomanian } from "./lib/romanian.js";
import { isUsefulTitle } from "./lib/keyterms.js";
import { chunkDocument } from "./lib/chunking.js";
import { extractDocument } from "./lib/extract.js";
import { BYTES_PER_EMBEDDING, embedDocument } from "./lib/voyage.js";
import { enforceLimit } from "./rateLimit.js";

/** 32 MB is Claude's request ceiling for a PDF; base64 inflates by 4/3. */
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;

const fileType = v.union(
  v.literal("pdf"),
  v.literal("md"),
  v.literal("docx"),
  v.literal("txt"),
);

const documentShape = v.object({
  _id: v.id("documents"),
  _creationTime: v.number(),
  collectionId: v.optional(v.id("collections")),
  title: v.string(),
  fileType,
  sizeBytes: v.number(),
  status: v.union(
    v.literal("pending"),
    v.literal("processing"),
    v.literal("ready"),
    v.literal("error"),
  ),
  error: v.optional(v.string()),
  chunkCount: v.optional(v.number()),
  indexBytes: v.optional(v.number()),
  embedTokens: v.optional(v.number()),
  extraction: v.optional(v.union(v.literal("text"), v.literal("vision"))),
  processedAt: v.optional(v.number()),
});

// ---------------------------------------------------------------- collections

export const listCollections = query({
  args: {},
  returns: v.array(
    v.object({ _id: v.id("collections"), _creationTime: v.number(), name: v.string() }),
  ),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("collections")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    return rows.map((c) => ({ _id: c._id, _creationTime: c._creationTime, name: c.name }));
  },
});

export const createCollection = mutation({
  args: { name: v.string() },
  returns: v.id("collections"),
  handler: async (ctx, { name }) => {
    const user = await requireUser(ctx);
    const trimmed = normalizeRomanian(name).trim().slice(0, 60);
    if (trimmed.length === 0) {
      throw new ConvexError({ code: "EMPTY_NAME", message: "Give the collection a name." });
    }
    return await ctx.db.insert("collections", { userId: user._id, name: trimmed });
  },
});

export const renameCollection = mutation({
  args: { collectionId: v.id("collections"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { collectionId, name }) => {
    const user = await requireUser(ctx);
    const collection = await ctx.db.get(collectionId);
    if (collection === null || collection.userId !== user._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Collection not found." });
    }
    const trimmed = normalizeRomanian(name).trim().slice(0, 60);
    if (trimmed.length === 0) {
      throw new ConvexError({ code: "EMPTY_NAME", message: "Give the collection a name." });
    }
    // Only the label changes: documents and chunks reference it by id, so
    // nothing else has to move.
    await ctx.db.patch(collectionId, { name: trimmed });
    return null;
  },
});

/**
 * Deleting a folder must not destroy what is filed in it — the documents are
 * detached instead, and stay searchable at the top level.
 */
export const removeCollection = mutation({
  args: { collectionId: v.id("collections") },
  returns: v.null(),
  handler: async (ctx, { collectionId }) => {
    const user = await requireUser(ctx);
    const collection = await ctx.db.get(collectionId);
    if (collection === null || collection.userId !== user._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Collection not found." });
    }
    const members = await ctx.db
      .query("documents")
      .withIndex("by_user_collection", (q) =>
        q.eq("userId", user._id).eq("collectionId", collectionId),
      )
      .collect();
    for (const doc of members) {
      await ctx.db.patch(doc._id, { collectionId: undefined });
      // Chunks carry a denormalised copy for the vector filter; keep it honest.
      const chunks = await ctx.db
        .query("chunks")
        .withIndex("by_document", (q) => q.eq("documentId", doc._id))
        .collect();
      for (const chunk of chunks) await ctx.db.patch(chunk._id, { collectionId: undefined });
    }
    await ctx.db.delete(collectionId);
    return null;
  },
});

// ------------------------------------------------------------------ documents

export const listDocuments = query({
  args: {},
  returns: v.array(documentShape),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const rows = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();
    return rows.map((d) => ({
      _id: d._id,
      _creationTime: d._creationTime,
      ...(d.collectionId === undefined ? {} : { collectionId: d.collectionId }),
      title: d.title,
      fileType: d.fileType,
      sizeBytes: d.sizeBytes,
      status: d.status,
      ...(d.error === undefined ? {} : { error: d.error }),
      ...(d.chunkCount === undefined ? {} : { chunkCount: d.chunkCount }),
      ...(d.indexBytes === undefined ? {} : { indexBytes: d.indexBytes }),
      ...(d.embedTokens === undefined ? {} : { embedTokens: d.embedTokens }),
      ...(d.extraction === undefined ? {} : { extraction: d.extraction }),
      ...(d.processedAt === undefined ? {} : { processedAt: d.processedAt }),
    }));
  },
});

/**
 * A document as it was actually indexed, chunk by chunk, plus a link to the
 * original file.
 *
 * The extracted text is the point rather than a nicety: it is what retrieval
 * searches, so it is the only place a bad extraction — a PDF read as images
 * that came back as nonsense — is visible before it quietly degrades answers.
 */
export const documentDetail = query({
  args: { documentId: v.id("documents") },
  returns: v.union(
    v.object({
      title: v.string(),
      fileType,
      extraction: v.optional(v.union(v.literal("text"), v.literal("vision"))),
      status: v.union(
        v.literal("pending"),
        v.literal("processing"),
        v.literal("ready"),
        v.literal("error"),
      ),
      originalUrl: v.union(v.string(), v.null()),
      chunks: v.array(v.object({ order: v.number(), text: v.string() })),
    }),
    v.null(),
  ),
  handler: async (ctx, { documentId }) => {
    const user = await requireUser(ctx);
    const doc = await ctx.db.get(documentId);
    if (doc === null || doc.userId !== user._id) return null;

    const chunks = await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();

    return {
      title: doc.title,
      fileType: doc.fileType,
      ...(doc.extraction === undefined ? {} : { extraction: doc.extraction }),
      status: doc.status,
      originalUrl: await ctx.storage.getUrl(doc.storageId),
      chunks: chunks
        .sort((a, b) => a.order - b.order)
        .map((c) => ({ order: c.order, text: c.text })),
    };
  },
});

/**
 * The blob is already in storage (the client used `files.generateUploadUrl`).
 * This records it and schedules ingestion, so the upload returns immediately
 * and the Knowledge view watches `status` change on its own.
 */
export const registerDocument = mutation({
  args: {
    storageId: v.id("_storage"),
    title: v.string(),
    fileType,
    sizeBytes: v.number(),
    collectionId: v.optional(v.id("collections")),
  },
  returns: v.id("documents"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (args.sizeBytes > MAX_DOCUMENT_BYTES) {
      // Drop the blob rather than leave an orphan nothing will ever reference.
      await ctx.storage.delete(args.storageId);
      throw new ConvexError({
        code: "TOO_LARGE",
        message: `That file is over ${Math.round(MAX_DOCUMENT_BYTES / 1024 / 1024)} MB.`,
      });
    }
    const documentId = await ctx.db.insert("documents", {
      userId: user._id,
      ...(args.collectionId === undefined ? {} : { collectionId: args.collectionId }),
      title: normalizeRomanian(args.title).trim().slice(0, 200),
      fileType: args.fileType,
      sizeBytes: args.sizeBytes,
      storageId: args.storageId,
      status: "pending",
    });
    await ctx.scheduler.runAfter(0, internal.knowledge.ingest, { documentId });
    return documentId;
  },
});

/**
 * File a document under a collection, or take it out with `null`.
 *
 * The chunks carry their own copy of `collectionId` because a vector filter can
 * only read fields on the indexed row, so moving a document has to rewrite
 * them. That is bounded by the document's chunk count — far below the 16k
 * writes a mutation allows — but it is the reason moving is a real operation
 * rather than a single patch.
 */
export const setDocumentCollection = mutation({
  args: {
    documentId: v.id("documents"),
    collectionId: v.union(v.id("collections"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { documentId, collectionId }) => {
    const user = await requireUser(ctx);
    const doc = await ctx.db.get(documentId);
    if (doc === null || doc.userId !== user._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Document not found." });
    }
    if (collectionId !== null) {
      const collection = await ctx.db.get(collectionId);
      if (collection === null || collection.userId !== user._id) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Collection not found." });
      }
    }

    await ctx.db.patch(documentId, { collectionId: collectionId ?? undefined });
    const chunks = await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    for (const chunk of chunks) {
      await ctx.db.patch(chunk._id, { collectionId: collectionId ?? undefined });
    }
    return null;
  },
});

export const removeDocument = mutation({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }) => {
    const user = await requireUser(ctx);
    const doc = await ctx.db.get(documentId);
    if (doc === null || doc.userId !== user._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Document not found." });
    }
    // Orphaned chunks would silently pollute every future search.
    const chunks = await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    for (const chunk of chunks) await ctx.db.delete(chunk._id);
    await ctx.storage.delete(doc.storageId);
    await ctx.db.delete(documentId);
    return null;
  },
});

// ------------------------------------------------------------------ ingestion

export const setStatus = internalMutation({
  args: {
    documentId: v.id("documents"),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("ready"),
      v.literal("error"),
    ),
    error: v.optional(v.string()),
    chunkCount: v.optional(v.number()),
    indexBytes: v.optional(v.number()),
    embedTokens: v.optional(v.number()),
    extraction: v.optional(v.union(v.literal("text"), v.literal("vision"))),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { documentId, status, error, chunkCount, indexBytes, embedTokens, extraction },
  ) => {
    await ctx.db.patch(documentId, {
      status,
      error,
      ...(chunkCount === undefined ? {} : { chunkCount }),
      ...(indexBytes === undefined ? {} : { indexBytes }),
      ...(embedTokens === undefined ? {} : { embedTokens }),
      ...(extraction === undefined ? {} : { extraction }),
      ...(status === "ready" ? { processedAt: Date.now() } : {}),
    });
    return null;
  },
});

export const forIngest = internalMutation({
  args: { documentId: v.id("documents") },
  returns: v.union(
    v.object({
      userId: v.id("users"),
      storageId: v.id("_storage"),
      fileType,
      collectionId: v.optional(v.id("collections")),
    }),
    v.null(),
  ),
  handler: async (ctx, { documentId }) => {
    const doc = await ctx.db.get(documentId);
    if (doc === null) return null;
    await ctx.db.patch(documentId, { status: "processing", error: undefined });
    return {
      userId: doc.userId,
      storageId: doc.storageId,
      fileType: doc.fileType,
      ...(doc.collectionId === undefined ? {} : { collectionId: doc.collectionId }),
    };
  },
});

export const insertChunks = internalMutation({
  args: {
    documentId: v.id("documents"),
    userId: v.id("users"),
    chunks: v.array(
      v.object({ text: v.string(), order: v.number(), embedding: v.array(v.float64()) }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { documentId, userId, chunks }) => {
    // Read the collection *now*, not from the value the action captured when
    // ingestion started. Filing a document into a collection while it is still
    // processing is the normal flow — upload, then assign — and that write
    // rewrites the chunks that exist, which is none of them yet. Trusting the
    // stale snapshot leaves every chunk unfiled and invisible to a scoped
    // search, with the document itself looking correctly filed.
    const doc = await ctx.db.get(documentId);
    const collectionId = doc?.collectionId;
    for (const chunk of chunks) {
      await ctx.db.insert("chunks", {
        userId,
        documentId,
        ...(collectionId === undefined ? {} : { collectionId }),
        order: chunk.order,
        text: chunk.text,
        embedding: chunk.embedding,
      });
    }
    return null;
  },
});

/**
 * Extract, chunk, embed, store. Every failure path ends as `status: "error"`
 * with a sentence a person can act on — an ingest that dies silently leaves a
 * document that looks fine and is invisible to search.
 */
export const ingest = internalAction({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }) => {
    const doc = await ctx.runMutation(internal.knowledge.forIngest, { documentId });
    if (doc === null) return null;

    try {
      const blob = await ctx.storage.get(doc.storageId);
      if (blob === null) throw new ConvexError({ code: "GONE", message: "The file is missing." });

      await enforceLimit(ctx, "embed", doc.userId);

      const extracted = await extractDocument(blob, doc.fileType);
      // A PDF transcription is markdown whatever the source was, so heading
      // structure is worth splitting on for every type but plain text.
      // Normalised before chunking, so a document written with cedillas is
      // embedded in the same encoding a correctly-typed query arrives in.
      const chunks = chunkDocument(
        normalizeRomanian(extracted.text),
        doc.fileType === "txt" ? "txt" : "md",
      );
      if (chunks.length === 0) {
        throw new ConvexError({
          code: "EMPTY",
          message:
            doc.fileType === "pdf"
              ? "No readable text in that PDF, even reading the pages as images."
              : "No readable text in that file.",
        });
      }

      const embedded = await embedDocument(chunks.map((c) => c.text));
      const embeddings = embedded.embeddings;

      // Written in batches: a mutation caps at 16k writes and 16 MB, and one
      // embedding is ~8 KB, so a large document would blow the transaction.
      const BATCH = 48;
      for (let i = 0; i < chunks.length; i += BATCH) {
        await ctx.runMutation(internal.knowledge.insertChunks, {
          documentId,
          userId: doc.userId,
          chunks: chunks.slice(i, i + BATCH).map((c, j) => ({
            text: c.text,
            order: c.order,
            embedding: embeddings[i + j] ?? [],
          })),
        });
      }

      await ctx.runMutation(internal.knowledge.setStatus, {
        documentId,
        status: "ready",
        chunkCount: chunks.length,
        indexBytes: chunks.length * BYTES_PER_EMBEDDING,
        embedTokens: embedded.tokens,
        extraction: extracted.method,
      });
    } catch (error) {
      const data = (error as { data?: { message?: string } }).data;
      await ctx.runMutation(internal.knowledge.setStatus, {
        documentId,
        status: "error",
        error: data?.message ?? "Could not process that file.",
      });
    }
    return null;
  },
});

/**
 * Re-run ingestion for a document that failed, after fixing whatever broke.
 *
 * The ownership check belongs here and cannot be skipped: this is a public
 * entry point that both deletes rows and spends money (embeddings, and a
 * Sonnet transcription for a PDF). Without it any signed-in caller could pass
 * someone else's document id.
 */
export const retryDocument = action({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }): Promise<null> => {
    await ctx.runMutation(internal.knowledge.clearChunks, { documentId, verifyOwner: true });
    await ctx.runAction(internal.knowledge.ingest, { documentId });
    return null;
  },
});

export const clearChunks = internalMutation({
  args: { documentId: v.id("documents"), verifyOwner: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { documentId, verifyOwner }) => {
    if (verifyOwner === true) {
      // `runMutation` from an action carries the caller's identity, so this is
      // the real user, not the system.
      const user = await requireUser(ctx);
      const doc = await ctx.db.get(documentId);
      if (doc === null || doc.userId !== user._id) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Document not found." });
      }
    }
    const existing = await ctx.db
      .query("chunks")
      .withIndex("by_document", (q) => q.eq("documentId", documentId))
      .collect();
    for (const chunk of existing) await ctx.db.delete(chunk._id);
    return null;
  },
});

// ------------------------------------------------------------------ retrieval

/**
 * Hydrate the rows a vector search matched.
 *
 * `ctx.vectorSearch` returns only `{_id, _score}` — the text lives in the row,
 * and the title lives one hop further on the document. Both are fetched here in
 * one query so the action makes a single round trip after the search.
 *
 * The ownership re-check is not redundant with the search filter: this is the
 * point where chunk text becomes prompt content, and a filter is easier to get
 * wrong at a call site than a guard is here.
 */
export const chunksByIds = internalQuery({
  args: {
    chunkIds: v.array(v.id("chunks")),
    userId: v.id("users"),
    // Convex vector filters allow equality and `or`, but not `and`, so
    // "this user AND these collections" cannot be one expression. The search
    // filters on userId — the half that must never be wrong — and the
    // collection scope is applied here instead.
    collectionIds: v.optional(v.array(v.id("collections"))),
  },
  returns: v.array(
    v.object({
      chunkId: v.id("chunks"),
      documentId: v.id("documents"),
      title: v.string(),
      text: v.string(),
    }),
  ),
  handler: async (ctx, { chunkIds, userId, collectionIds }) => {
    const scope = collectionIds === undefined || collectionIds.length === 0 ? null : new Set<string>(collectionIds);
    const titles = new Map<string, string>();
    const out = [];
    for (const chunkId of chunkIds) {
      const chunk = await ctx.db.get(chunkId);
      if (chunk === null || chunk.userId !== userId) continue;
      if (scope !== null && (chunk.collectionId === undefined || !scope.has(chunk.collectionId))) {
        continue;
      }
      let title = titles.get(chunk.documentId);
      if (title === undefined) {
        const doc = await ctx.db.get(chunk.documentId);
        if (doc === null) continue;
        title = doc.title;
        titles.set(chunk.documentId, title);
      }
      out.push({ chunkId: chunk._id, documentId: chunk.documentId, title, text: chunk.text });
    }
    return out;
  },
});

/**
 * The user's own vocabulary, for keyterm prompting.
 *
 * Document titles, collection names and skill names are exactly the proper
 * nouns a general speech model has never seen and reliably mangles — and the
 * app already knows all of them, so asking the user to retype them into a
 * settings box would be busywork.
 */
export const vocabulary = internalQuery({
  args: { userId: v.id("users") },
  returns: v.array(v.string()),
  handler: async (ctx, { userId }) => {
    const [documents, collections, skills] = await Promise.all([
      ctx.db
        .query("documents")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(200),
      ctx.db
        .query("collections")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(50),
      ctx.db
        .query("skills")
        .withIndex("by_user_enabled", (q) => q.eq("userId", userId).eq("enabled", true))
        .take(50),
    ]);
    return [
      ...skills.map((s) => s.name),
      ...collections.map((c) => c.name),
      // Titles come from filenames, so the separators are noise to a listener,
      // and the ones nobody would say out loud only waste a slot.
      ...documents.map((d) => d.title.replace(/[-_]+/g, " ").trim()).filter(isUsefulTitle),
    ];
  },
});

/**
 * Re-file chunks whose document has since moved, or was filed while it was
 * still ingesting.
 *
 * The insert path no longer produces these, but rows written before that fix
 * are unreachable by a scoped search while looking perfectly filed in the
 * Knowledge view — the worst kind of wrong, because nothing about it looks
 * broken. Idempotent, so it is safe to run whenever.
 */
export const resyncChunkCollections = internalMutation({
  args: {},
  returns: v.object({ checked: v.number(), fixed: v.number() }),
  handler: async (ctx) => {
    const docs = await ctx.db.query("documents").collect();
    let checked = 0;
    let fixed = 0;
    for (const doc of docs) {
      const chunks = await ctx.db
        .query("chunks")
        .withIndex("by_document", (q) => q.eq("documentId", doc._id))
        .collect();
      for (const chunk of chunks) {
        checked += 1;
        if (chunk.collectionId !== doc.collectionId) {
          await ctx.db.patch(chunk._id, { collectionId: doc.collectionId ?? undefined });
          fixed += 1;
        }
      }
    }
    return { checked, fixed };
  },
});

// -------------------------------------------------------------------- sweeping

/**
 * Chunks and blobs whose document is gone.
 *
 * `removeDocument` cascades, so in the normal path there is nothing to find.
 * This exists for the paths that cannot cascade: an ingest killed mid-write, a
 * row deleted from the dashboard, a bug. Orphaned chunks are worse than wasted
 * bytes — they stay in the vector index and can be cited by a search.
 */
export const purgeOrphans = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const chunks = await ctx.db.query("chunks").take(4000);
    const alive = new Map<string, boolean>();
    for (const chunk of chunks) {
      let ok = alive.get(chunk.documentId);
      if (ok === undefined) {
        ok = (await ctx.db.get(chunk.documentId)) !== null;
        alive.set(chunk.documentId, ok);
      }
      if (!ok) await ctx.db.delete(chunk._id);
    }
    return null;
  },
});

// ------------------------------------------------------------------- capacity

/**
 * What the knowledge base is consuming, against the ceilings that actually
 * bind. The PRD's "100,000 vectors" is not a documented Convex limit; bytes
 * are. Which ceiling is closest changes with the plan, so all three are
 * reported and the caller decides what to highlight.
 */
export const usage = query({
  args: {},
  returns: v.object({
    documents: v.number(),
    ready: v.number(),
    chunks: v.number(),
    fileBytes: v.number(),
    indexBytes: v.number(),
    /** Embedding plus stored text: what the document rows cost in the database. */
    databaseBytes: v.number(),
  }),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const docs: Doc<"documents">[] = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();

    let chunks = 0;
    let fileBytes = 0;
    let indexBytes = 0;
    let ready = 0;
    for (const doc of docs) {
      fileBytes += doc.sizeBytes;
      chunks += doc.chunkCount ?? 0;
      indexBytes += doc.indexBytes ?? 0;
      if (doc.status === "ready") ready += 1;
    }
    return {
      documents: docs.length,
      ready,
      chunks,
      fileBytes,
      indexBytes,
      // The chunk text is stored alongside its vector; counting only the vector
      // would under-report the database ceiling, which is the one that binds first
      // on the smaller plans.
      databaseBytes: indexBytes + fileBytes,
    };
  },
});

export type DocumentId = Id<"documents">;
