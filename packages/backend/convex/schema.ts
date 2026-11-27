import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { modelId } from "./model/ids.js";
import { effortLevel, thinkingMode } from "./model/reasoning.js";
import { answerLanguage } from "./model/languages.js";
import { retrievalMode } from "./model/retrieval.js";
import { toolId } from "./model/tools.js";
import { captureState } from "./model/capture.js";

/**
 * PRD §4 verbatim, with three additions the PRD's prose requires but its code
 * block omits. Each is called out where it appears:
 *   - `threads.summary`      — PRD §5 F3(a) says the collapse summary is
 *                              "stored on the thread as `summary`".
 *   - `messages.stopReason`  — PRD §5 F1 AC2 requires a truncation marker on a
 *                              stopped generation.
 *   - `memories`             — PRD §5 F3(b) specifies "a `memories` collection"
 *                              and §6.4 places it in the prompt. Adding it now
 *                              rather than in P4 avoids a later migration.
 */
export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    // Which device, if any, is currently capturing audio. Server state rather
    // than local because the indicator must appear on every device — and this
    // rides on the user document, which every client already subscribes to.
    capture: v.optional(captureState),
    // The composer's contents before a thread exists. Per-thread drafts live on
    // the thread; this is the one that has nowhere else to go, and without it a
    // dictation started on the desktop is invisible everywhere else until the
    // first message creates a thread.
    pendingDraft: v.optional(v.string()),
    preferences: v.object({
      defaultModel: modelId,
      sttLanguage: v.union(v.literal("auto"), v.literal("ro-en"), v.literal("ro"), v.literal("en")),
      ttsVoiceId: v.string(),
      ttsAutoplay: v.boolean(),
      theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
      hotkeys: v.record(v.string(), v.string()),
      // PRD §5 F6: highest-leverage STT accuracy tweak available.
      sttKeyterms: v.optional(v.array(v.string())),
      // PRD §6.5: pause unregisters every hotkey and greys the tray (screen-sharing, calls).
      paused: v.optional(v.boolean()),
      // PLAN task 40: the first-run ⌘⇧2/3/4 takeover offer has been answered.
      hotkeysAcknowledgedAt: v.optional(v.number()),
    }),
  }).index("by_clerk", ["clerkId"]),

  threads: defineTable({
    userId: v.id("users"),
    title: v.string(),
    model: modelId,
    activeSkillIds: v.array(v.id("skills")),
    pinned: v.boolean(),
    archived: v.boolean(),
    lastMessageAt: v.number(),
    tokenTotals: v.object({
      input: v.number(),
      output: v.number(),
      cacheRead: v.number(),
    }),
    summary: v.optional(v.string()),
    summarizedThroughMs: v.optional(v.number()),
    // PRD §5 F1 AC1 vs answer quality is a user call, not a hardcoded default.
    // Unset means "use the per-model default" (see model/reasoning.ts).
    thinking: v.optional(thinkingMode),
    effort: v.optional(effortLevel),
    // The language answers come back in. Unset means "mirror the user".
    answerLanguage: v.optional(answerLanguage),
    // PRD §6.5: per-thread flag that skips memory extraction.
    incognito: v.optional(v.boolean()),
    // Whether a turn may search the knowledge base. Unset means "auto": a cheap
    // router decides per message. See model/retrieval.ts.
    retrieval: v.optional(retrievalMode),
    // Tools this thread may use. Unset means "whatever the active skills ask
    // for"; an empty array is the user turning them all off, which is why this
    // is optional rather than defaulting to [].
    tools: v.optional(v.array(toolId)),
    // Unsent composer text, synced so a draft started on one device can be
    // finished on another. Debounced client-side; never per keystroke.
    draft: v.optional(v.string()),
  })
    .index("by_user_recent", ["userId", "archived", "lastMessageAt"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["userId"] }),

  messages: defineTable({
    threadId: v.id("threads"),
    userId: v.id("users"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.array(
      v.union(
        v.object({ type: v.literal("text"), text: v.string() }),
        v.object({
          type: v.literal("image"),
          storageId: v.id("_storage"),
          mimeType: v.string(),
          width: v.number(),
          height: v.number(),
        }),
        v.object({ type: v.literal("thinking"), thinking: v.string() }),
      ),
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("streaming"),
      v.literal("complete"),
      v.literal("error"),
    ),
    error: v.optional(v.string()),
    model: v.optional(modelId),
    source: v.union(
      v.literal("keyboard"),
      v.literal("voice"),
      v.literal("screenshot"),
      v.literal("mobile"),
      // Heard in a conversation by the listening assistant, not typed or dictated.
      v.literal("overheard"),
    ),
    // The stretch of conversation an overheard question was asked in.
    conversationExcerpt: v.optional(v.string()),
    originDeviceId: v.optional(v.string()),
    audioStorageId: v.optional(v.id("_storage")),
    transcriptConfidence: v.optional(v.number()),
    detectedLanguage: v.optional(v.string()),
    stopReason: v.optional(v.string()),
    // PRD §5 F3 AC2: a fact the model suggested keeping; inert until ⌥↵.
    proposedMemory: v.optional(v.string()),
    // Documents this answer was grounded in. The title is denormalised so a
    // citation still reads correctly after the document is deleted.
    sources: v.optional(
      v.array(v.object({ documentId: v.id("documents"), title: v.string() })),
    ),
    // Pages the answer cited through web search or fetch. The docs require
    // sources be shown to the reader, so these are stored, not just streamed.
    webSources: v.optional(v.array(v.object({ url: v.string(), title: v.string() }))),
    usage: v.optional(
      v.object({
        inputTokens: v.number(),
        outputTokens: v.number(),
        cacheCreationTokens: v.number(),
        cacheReadTokens: v.number(),
        costUsd: v.number(),
      }),
    ),
  })
    .index("by_thread", ["threadId"])
    .index("by_thread_status", ["threadId", "status"]),

  skills: defineTable({
    userId: v.id("users"),
    slug: v.string(),
    name: v.string(),
    description: v.string(),
    body: v.string(),
    storageId: v.id("_storage"),
    version: v.number(),
    enabled: v.boolean(),
    autoActivate: v.boolean(),
    preferredModel: v.optional(modelId),
    checksum: v.string(),
    // PRD §5 F8: previous body retained for one version so a revert is possible.
    previousBody: v.optional(v.string()),
    // Set ⇒ this skill shows as a button on the empty state, with this label.
    // One field rather than a boolean plus a label, which could disagree.
    buttonLabel: v.optional(v.string()),
    // Knowledge this skill leans on. Retrieval in a thread using the skill is
    // scoped to this collection instead of the whole library.
    collectionId: v.optional(v.id("collections")),
    // Tools this skill needs, declared in its own frontmatter the same way
    // `knowledge:` declares its collection.
    tools: v.optional(v.array(toolId)),
  })
    .index("by_user_slug", ["userId", "slug"])
    .index("by_user_enabled", ["userId", "enabled"]),

  devices: defineTable({
    userId: v.id("users"),
    deviceId: v.string(),
    name: v.string(),
    platform: v.string(),
    appVersion: v.string(),
    lastSeenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_device", ["userId", "deviceId"]),

  /**
   * PRD §6.3 steps 3–5. `desktopCodes` are single-use, PKCE-bound, and expire
   * in minutes; `desktopSessions` map an opaque refresh token (stored hashed)
   * to a Clerk session minted for that desktop install.
   */
  desktopCodes: defineTable({
    codeHash: v.string(),
    challenge: v.string(),
    userId: v.id("users"),
    clerkId: v.string(),
    expiresAt: v.number(),
  }).index("by_hash", ["codeHash"]),

  desktopSessions: defineTable({
    tokenHash: v.string(),
    userId: v.id("users"),
    clerkSessionId: v.string(),
    lastUsedAt: v.number(),
  })
    .index("by_hash", ["tokenHash"])
    .index("by_user", ["userId"]),

  /** A folder for documents. A skill may point at one to scope its retrieval. */
  collections: defineTable({
    userId: v.id("users"),
    name: v.string(),
  }).index("by_user", ["userId"]),

  documents: defineTable({
    userId: v.id("users"),
    collectionId: v.optional(v.id("collections")),
    title: v.string(),
    fileType: v.union(
      v.literal("pdf"),
      v.literal("md"),
      v.literal("docx"),
      v.literal("txt"),
    ),
    sizeBytes: v.number(),
    storageId: v.id("_storage"),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("ready"),
      v.literal("error"),
    ),
    // A readable reason, never a stack trace — this reaches the Knowledge view.
    error: v.optional(v.string()),
    chunkCount: v.optional(v.number()),
    // Bytes of embedding this document occupies, so the capacity gauge can be
    // computed without reading every chunk row back.
    indexBytes: v.optional(v.number()),
    // Voyage tokens spent embedding this document, so the Knowledge view can
    // show what an ingest actually cost rather than guessing from byte size.
    embedTokens: v.optional(v.number()),
    // How the text was obtained. A PDF read as images is worth knowing about
    // when its chunks turn out to be garbage months from now.
    extraction: v.optional(v.union(v.literal("text"), v.literal("vision"))),
    processedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_collection", ["userId", "collectionId"]),

  chunks: defineTable({
    userId: v.id("users"),
    documentId: v.id("documents"),
    // Denormalised: a vector filter can only read fields on the indexed row.
    // The cost is that moving a document between collections rewrites chunks.
    collectionId: v.optional(v.id("collections")),
    order: v.number(),
    text: v.string(),
    embedding: v.array(v.float64()),
  })
    .index("by_document", ["documentId"])
    // 1024 dims is voyage-context-4. Unrelated to the memories index below,
    // which is 1536 and OpenAI-shaped: dimensions are per index, not per
    // deployment, so nobody should read one as implying the other.
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1024,
      // userId is required for correctness, not speed: vector search must
      // never cross accounts.
      filterFields: ["userId", "collectionId"],
    }),

  memories: defineTable({
    userId: v.id("users"),
    text: v.string(),
    // PRD §5 F3 AC2: nothing is stored without an explicit confirmation.
    confirmedAt: v.number(),
    sourceThreadId: v.optional(v.id("threads")),
    embedding: v.optional(v.array(v.float64())),
  })
    .index("by_user", ["userId"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1536,
      filterFields: ["userId"],
    }),
});
