# PRD: Predefined Skill Buttons & Second Brain (RAG)

**Product:** Personal AI Assistant (Next.js + Electron, Convex backend, Clerk auth)
**Author:** Sorin Cristescu
**Status:** Draft
**Last updated:** 2026-09-03

---

## 1. Summary

Two features for the personal AI assistant app:

1. **Predefined Skill Buttons** — four quick-launch buttons that open a new thread pre-configured with a specific skill (defined from an uploaded `.md` file).
2. **Second Brain (RAG)** — upload arbitrary documents (PDF, Markdown, Word) and get answers grounded in their content during chat.

Both features share the same underlying primitive: injecting external, curated context (a skill definition or a retrieved document chunk) into a Claude conversation, backed by Convex for storage and real-time state.

---

## 2. Goals

- Let the user activate a specific working mode (skill) with one click when starting a new thread.
- Let the user build a personal knowledge base from documents and have the assistant answer questions using that knowledge, with source attribution.
- Keep both features consistent with the app's real-time, multi-device nature (Convex reactivity).

### Non-goals

- Manual note-linking / graph view (Zettelkasten-style second brain). This PRD covers retrieval over uploaded documents only, not a note-taking or bi-directional-linking system.
- Multi-user / shared knowledge bases (out of scope for v1 — single-user personal knowledge base).
- Fine-tuning or training custom models.

---

## 3. Feature 1 — Predefined Skill Buttons

### 3.1 Problem

The user wants to define reusable "skills" (system-prompt-like instructions, sourced from `.md` files they upload) and quickly start a new thread already configured with one of them, without re-typing instructions or navigating menus.

### 3.2 User Stories

- As a user, I can upload a `.md` file and save it as a named skill.
- As a user, I can pin up to 4 skills to quick-access buttons.
- As a user, I click a button and a new thread opens, already scoped to that skill.
- As a user, I can tell which skill a thread is using at any point in the conversation.
- As a user, I can edit or unpin a skill without breaking threads that already used it.

### 3.3 Data Model (Convex)

```ts
skills: defineTable({
  name: v.string(),
  icon: v.string(),                  // emoji or icon key
  description: v.optional(v.string()),
  systemPrompt: v.string(),          // parsed/derived instruction text
  markdownSource: v.string(),        // original uploaded .md, kept for editing/reference
  color: v.optional(v.string()),
  pinned: v.boolean(),               // true = shown as quick-access button
  pinnedOrder: v.optional(v.number()),// sort order among pinned skills (0-3)
  createdAt: v.number(),
  updatedAt: v.number(),
}).index("by_pinned", ["pinned", "pinnedOrder"]),

threads: defineTable({
  // ...existing fields
  skillId: v.optional(v.id("skills")),
  skillSnapshot: v.optional(v.object({   // frozen copy at thread-creation time
    name: v.string(),
    systemPrompt: v.string(),
  })),
}),
```

**Why `skillSnapshot`:** if the user later edits or deletes the skill, existing threads should keep behaving the way they did when created. Freeze the prompt into the thread at creation time; only use the live `skills` table for new threads.

### 3.4 Functional Requirements

| ID | Requirement |
|----|-------------|
| F1.1 | User can upload a `.md` file and create a skill from it (name, icon, description auto-suggested or manual). |
| F1.2 | User can pin/unpin a skill; max 4 pinned at once (enforce in mutation, not just UI). |
| F1.3 | Four pinned skills render as buttons in the new-thread / empty-state screen. |
| F1.4 | Clicking a button creates a new thread with `skillId` + `skillSnapshot` set, and navigates to it. |
| F1.5 | The thread view shows a small badge/label indicating the active skill. |
| F1.6 | Every message sent in a skill-scoped thread includes `skillSnapshot.systemPrompt` as part of the system prompt sent to Claude. |
| F1.7 | User can start a thread with no skill (default assistant behavior) — this remains the default entry point, buttons are an accelerator, not the only path. |

### 3.5 Best Practices / Implementation Notes

- **Prompt caching:** if skill markdown files are long (multi-thousand tokens), mark the skill's system-prompt block as a cache breakpoint in the Anthropic API call. Without this, every message in a long-running thread re-bills and re-processes the full skill text.
- **Separate "app system prompt" from "skill system prompt":** concatenate as two distinct blocks (app-level behavior rules first, skill instructions second) rather than merging into one string. Makes future skills easier to reason about and keeps caching boundaries clean.
- **Validate `.md` size at upload time** (e.g. cap at ~15–20k tokens) and warn the user if a skill file is large enough to noticeably affect latency/cost — don't silently accept arbitrarily large files.
- **Pinned-skill limit enforcement belongs in the mutation**, not just disabled UI buttons — otherwise concurrent edits (multi-device, real-time) can produce 5+ pinned skills.
- Keep skill creation and skill *pinning* as separate actions: a user should be able to have many saved skills and only 4 pinned at a time.

---

## 4. Feature 2 — Second Brain (RAG)

### 4.1 Problem

The user wants to upload documents (PDF, Markdown, Word) into the app and get chat answers that are grounded in that content, with the ability to see which document(s) an answer came from.

### 4.2 User Stories

- As a user, I can upload PDF, `.md`, `.docx`, and `.txt` files.
- As a user, I can see upload/processing status in real time (queued → processing → ready → error).
- As a user, I can ask a question in chat and get an answer that cites which document(s) it came from.
- As a user, I can see and delete documents from my knowledge base.
- As a user, I get a clear error if a document fails to process (e.g. unreadable scan, corrupt file).

### 4.3 Data Model (Convex)

```ts
documents: defineTable({
  storageId: v.id("_storage"),
  title: v.string(),
  fileType: v.union(v.literal("pdf"), v.literal("md"), v.literal("docx"), v.literal("txt")),
  sizeBytes: v.number(),
  status: v.union(
    v.literal("pending"),
    v.literal("processing"),
    v.literal("ready"),
    v.literal("error")
  ),
  errorMessage: v.optional(v.string()),
  chunkCount: v.optional(v.number()),
  uploadedAt: v.number(),
  processedAt: v.optional(v.number()),
}).index("by_status", ["status"]),

chunks: defineTable({
  documentId: v.id("documents"),
  text: v.string(),
  embedding: v.array(v.float64()),
  order: v.number(),
  tokenCount: v.optional(v.number()),
}).vectorIndex("by_embedding", {
  vectorField: "embedding",
  dimensions: 1536,               // must match embedding model output; not changeable without full reindex
  filterFields: ["documentId"],
}),
```

### 4.4 Ingestion Pipeline

Runs as a Convex **action** with the Node runtime (`"use node"`), triggered after upload:

1. File lands in Convex file storage; `documents.status = "pending"`.
2. Action picks it up, sets `status = "processing"`.
3. **Text extraction**, by type:
   - `.md` / `.txt` — read directly, no extraction needed.
   - `.docx` — extract via `mammoth`.
   - `.pdf` — extract via a text-layer parser (e.g. `unpdf`/`pdf-parse`) for standard text PDFs. For scanned or complex-layout PDFs (multi-column, tables), fall back to either OCR or page-image rendering + vision-based extraction (sending rendered pages to Claude with vision) — text parsers silently produce garbage on these, so detect low-quality extraction (e.g. near-zero extractable characters) and route to the fallback automatically rather than surfacing bad chunks.
4. **Chunking:**
   - Markdown: chunk by heading sections where possible (semantic boundaries) rather than fixed character counts.
   - Other formats: recursive/character-based splitter, ~500–800 tokens per chunk, 10–15% overlap.
5. **Embedding:** call an external embedding API (e.g. Voyage AI or OpenAI `text-embedding-3-*`) per chunk. Batch requests where the API allows it.
6. **Persist:** insert `chunks` rows with embeddings; update `documents.chunkCount`, `status = "ready"`, `processedAt`.
7. On any failure at steps 3–6: `status = "error"`, `errorMessage` set with a user-readable reason (not a raw stack trace).

### 4.5 Query Pipeline

Runs as a Convex **action** (external embedding call required):

1. Embed the user's query with the same model/dimensions used at ingestion time.
2. `ctx.vectorSearch("chunks", "by_embedding", { vector, limit: 8 })` — returns `{_id, _score}` pairs only.
3. Fetch full chunk documents for the returned IDs.
4. Optionally re-rank top results with a cross-encoder or a second LLM pass if retrieval quality needs improvement beyond raw vector similarity.
5. Inject top-k chunk text into the prompt as context, each tagged with its source `documentId` → `title`.
6. Stream the response; render cited source titles alongside the answer (Convex reactivity makes this trivial to update live).

### 4.6 Non-Functional Requirements / Constraints

| Constraint | Detail |
|---|---|
| **Convex vector index limits** | Max 100,000 indexed documents per vector index; max 4 vector indexes per table. A 20-page PDF is roughly 40–60 chunks, so 100k chunks ≈ ~1,700–2,500 real documents. For a personal knowledge base this is likely sufficient, but plan for it explicitly (see 4.7). |
| **Embedding model lock-in** | The embedding model/dimension choice is effectively permanent for existing data. Switching models requires re-embedding and re-inserting all chunks; mixed-model chunks in one vector index silently degrade retrieval quality (no error is thrown). |
| **PDF extraction fragility** | Scanned/complex-layout PDFs are the primary failure mode. Must be handled explicitly (OCR or vision fallback), not treated as an edge case. |
| **Cost** | Embedding cost is incurred per chunk at ingest and per query at retrieval time. Track and surface usage; don't let it grow unbounded silently. |
| **Latency** | Ingestion (extraction + embedding) should be async and non-blocking — the UI should show processing status, not block on it. |

### 4.7 Scaling Plan (if approaching Convex vector index limits)

- Shard chunks across multiple tables (e.g. by document category or date range) once approaching ~80k chunks in a single vector index, or
- Move to a dedicated vector store (Pinecone, Qdrant, or `pgvector`) called from a Convex action, keeping Convex as the source of truth for `documents` metadata and everything else.
- Decide this before it becomes urgent — migrating a live vector index under load is more disruptive than provisioning ahead of the limit.

### 4.8 Best Practices / Implementation Notes

- **Extraction and embedding run server-side (Convex actions), not in the Electron main process.** Keeps a single source of truth for parsing logic and avoids duplicating it between desktop and web clients.
- **Detect bad extractions automatically** (e.g. extracted text length far below expected for the file size) rather than silently indexing near-empty or garbled chunks.
- **Always store and surface the source document per chunk** — answers without visible provenance undermine trust in a knowledge-base feature.
- **Don't chunk on fixed character counts alone for Markdown** — heading-based chunking preserves semantic coherence and improves retrieval precision.
- **Make deletion cascade correctly:** deleting a `documents` row must delete its associated `chunks` and remove the file from storage — orphaned chunks silently pollute future search results.
- **Rate/size-limit uploads** at the API layer, not just the UI, to avoid a single large or malicious file blocking the ingestion queue.

---

## 5. Open Questions

- Which embedding provider (Voyage vs. OpenAI) — affects cost, dimension count, and retrieval quality; should be decided before any documents are ingested, given the lock-in noted in 4.6.
- Should skill `.md` files themselves be retrievable via the second-brain search, or kept as a fully separate system (recommendation: keep separate — skills are behavioral instructions, not knowledge to retrieve and quote).
- Per-document or global chunk-count/size limits for the knowledge base, to keep the app usable before hitting Convex's vector index ceiling.

---

## 6. Milestones (suggested)

1. **M1 — Skill buttons:** schema, upload/save skill flow, pin/unpin, thread creation with snapshot, system-prompt injection.
2. **M2 — Ingestion pipeline (text-only):** `.md`/`.txt` upload → chunk → embed → vector index, with status UI.
3. **M3 — Ingestion pipeline (PDF/DOCX):** add `mammoth` + PDF text-layer extraction, error handling, bad-extraction detection.
4. **M4 — Query + retrieval in chat:** vector search, context injection, source citation UI.
5. **M5 — Hardening:** OCR/vision fallback for scanned PDFs, cascade deletes, scaling plan trigger, cost monitoring.
