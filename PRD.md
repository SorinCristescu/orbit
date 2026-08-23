# Orbit — AI Personal Assistant (Desktop + Web)

**Version:** 1.0
**Date:** 2026-08-23
**Owner:** Sorin Cristescu
**Codename:** `Orbit` (rename freely — used as the app id / protocol scheme throughout)

---

## 0. Executive summary and the two decisions you asked for

### Decision 1 — Electron or Next.js web app?

**Both. Not either/or. One React codebase, two shells.**

Three of your hard requirements are physically impossible in a browser tab, on any browser, forever:

| Requirement | Browser | Desktop shell |
|---|---|---|
| Global hotkey while the app is unfocused / minimised | **Impossible.** `keydown` only fires on a focused document. | `globalShortcut.register()` |
| Run in background / tray with no window open | **Impossible.** A Service Worker cannot open a mic, capture a screen, or hold a WebSocket indefinitely. | Tray process, `app.dock.hide()` |
| Capture full screen / window / arbitrary region of the OS | **Impossible.** `getDisplayMedia()` requires a fresh user gesture and a browser-rendered picker every single time. No region select, no silent capture. | `desktopCapturer` + transparent overlay window |

So the desktop app is mandatory. But the *sync* requirement (two laptops, plus your phone) is solved by the **backend**, not the shell. Convex is the single source of truth; every client is a thin reactive view over it.

```
packages/ui  ← 95% of the React code (chat, sidebar, composer, model picker, skills)
     │
     ├── apps/desktop  (Electron)   → hotkeys, screenshots, tray, mic, background
     └── apps/web      (Next.js)    → responsive, mobile-first, read + type + view
                    │
                    └──────── Convex (reactive DB, actions, storage, auth)
```

Mobile gets everything except capture and hotkeys — which is exactly right, because you don't screenshot your laptop from your phone.

**Electron over Tauri**, deliberately, for this specific product:

- **Audio.** You need `getUserMedia` + `AudioWorklet` + 16 kHz PCM resampling, identical on macOS/Windows/Linux. Electron ships one Chromium. Tauri gives you WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux — three media stacks, three sets of bugs. This is the single biggest reason.
- **Screen capture.** `desktopCapturer` is a decade-mature API with ScreenCaptureKit backing on modern macOS. Tauri needs a third-party crate + hand-written permission handling per OS.
- **Distribution.** `electron-builder` + `electron-updater` + signed/notarised artefacts is a solved, boring problem.
- **Your stack.** You are a TypeScript engineer. The Rust tax buys you ~200 MB of RAM and ~90 MB of installer. That is not the constraint here.

The cost is honest: expect **~250–400 MB RSS** with the window open, ~150–200 MB idle in tray. Mitigate by destroying the renderer when the window hides and keeping the main process lean. If in 12 months idle memory genuinely bothers you, the `packages/ui` split means a Tauri shell is a contained rewrite of `apps/desktop` only.

### Decision 2 — Which speech technology for Romanian + English?

**ElevenLabs, for both STT and TTS. Not Wispr Flow. Not Deepgram. Not self-hosted Whisper.**

**Wispr Flow is disqualified on architecture, not quality.** It is a finished end-user dictation product that types into whatever field has focus. There is no self-serve developer API — only an enterprise API behind sales. <cite index="44-1">Its enterprise API was announced alongside its platform expansion</cite>, but you cannot build on it today. It is also a *competitor* to the dictation half of what you're building. Use it as a benchmark for UX, not as a dependency.

**Romanian evidence:**

| Provider / model | Romanian status | Notes |
|---|---|---|
| **ElevenLabs Scribe v2** | <cite index="61-1">Listed in the "Excellent (≤ 5% WER)" tier</cite>. <cite index="6-1">ElevenLabs publishes 3.1% WER on FLEURS and 5.5% on Common Voice for Romanian</cite>. | Best published RO accuracy. $0.22/hr. |
| **ElevenLabs Scribe v2 Realtime** | <cite index="159-1">Under 150 ms, 90 languages, automatic language detection with mid-conversation language switching</cite>. | $0.39/hr. Single-use client tokens. |
| **Deepgram Nova-3** | Romanian added late 2025; <cite index="22-1">Romanian showed one of the largest relative WER reductions, exceeding 20% in several cases</cite>. | **Decisive flaw for you:** <cite index="25-1">the code-switching multilingual model covers only English, Spanish, French, German, Hindi, Russian, Portuguese, Japanese, Italian and Dutch</cite> — Romanian is not in it. You'd have to pin `language=ro` and lose EN/RO mixing. |
| **Whisper large-v3** | Materially worse on RO than Scribe per ElevenLabs' own FLEURS/Common Voice comparisons. | Only justified if you require fully offline/local transcription. |

You are a Romanian developer who says things like *"hai să facem un refactor la componenta asta cu useEffect"*. Mid-sentence RO↔EN code-switching is your normal speech, not an edge case. **Scribe v2 Realtime's automatic language detection with mid-conversation switching is the feature that decides this**, and Nova-3's multilingual model can't do it for Romanian.

**Two STT paths, both ElevenLabs:**
- **Push-to-talk (default, Phase 1):** hold hotkey → record locally → release → one HTTPS call to **Scribe v2 batch**. Highest accuracy, cheapest, ~600–1200 ms for a 10 s clip, trivially simple. Key stays server-side.
- **Live dictation overlay (Phase 3):** **Scribe v2 Realtime** over WebSocket for partial transcripts as you speak. <cite index="146-1">Authenticate from the client with a single-use token generated server-side, which expires after 15 minutes and is consumed on use</cite> — never ship the `xi-api-key` in the Electron bundle.

**TTS:** <cite index="62-1">Romanian is in the supported set for Flash v2.5 (32 languages) and Multilingual v2 (29 languages)</cite>; <cite index="71-1">Eleven v3 and v3 Conversational cover 70+ languages, Flash v2.5 and Turbo v2.5 cover 32, Multilingual v2 covers 29</cite>. Use **`eleven_flash_v2_5`** for read-aloud: <cite index="69-1">~75 ms latency</cite> and <cite index="80-1">$0.05 per 1,000 characters versus $0.10 for v2/v3</cite>. Caveat to test before committing: ElevenLabs' premade voices are English-native, so Romanian diacritics and prosody vary by voice — audition 4–5 voices on Romanian text and pin the winner.

---

## 1. Product definition

### 1.1 One-line

A always-resident AI assistant that you drive entirely from the keyboard: hold a key to talk, press a key to capture any part of your screen, and get a Claude answer that appears instantly on every machine you own.

### 1.2 Primary user

You. Single-user-first, multi-tenant-capable. A Romanian/English bilingual senior engineer running two laptops, who wants zero mouse and zero window-switching between a thought and an answer.

### 1.3 Core loops

**Loop A — Voice.** `⌥Space` (hold) → speak → release → transcript lands in composer → `⌘↵` sends → answer streams. Or `⌥⇧Space` for talk-and-send-immediately.

**Loop B — Screen.** `⌘⇧2` → crosshair overlay → drag region → capture uploads → Claude sees it. If the image contains an exercise, a question, an error, or code, Claude answers it without further prompting.

**Loop C — Sync.** Anything that happens in Loop A or B on Laptop 1 is on Laptop 2 and your phone within ~200 ms, including the streaming answer as it is being generated.

### 1.4 Non-goals (v1)

- Offline / local model inference.
- Team collaboration, shared threads, permissions.
- Agentic computer control (clicking, typing into other apps). Read-only screen access.
- Custom Anthropic fine-tuning.
- Linux Wayland as a *supported* target (best-effort only; see §10).

---

## 2. Technology stack and justification

| Layer | Choice | Why this and not the alternative |
|---|---|---|
| Desktop shell | **Electron 3x** + `electron-vite` | Consistent Chromium media stack; mature `desktopCapturer` and `globalShortcut`; `electron-builder` signing/notarisation. Tauri costs you three webview engines for audio — unacceptable here. |
| Web/mobile shell | **Next.js 15 (App Router)** | Responsive read/write client. Also hosts the Clerk sign-in page that the desktop OAuth flow redirects through, and the Clerk webhook target. Deployed on Vercel. |
| Shared UI | **React 19 + Tailwind + shadcn/ui + Radix** | `packages/ui` consumed by both shells. Claude-desktop-like surface (see §7). |
| State/data/backend | **Convex** | Reactive queries *are* the sync layer. A subscription on `messages` means multi-device live updates cost you zero lines of code. Also gives you actions (server-side API calls), file storage, cron, and vector search in one deployment. |
| Auth | **Clerk** | Required by you. Desktop uses the system-browser + deep-link flow (§6.3). `ConvexProviderWithClerk` on both shells. <cite index="82-1">Convex ships a dedicated provider component for Clerk, and the Clerk dashboard has a Convex integration that exposes the Frontend API URL for `auth.config.ts`</cite>. |
| LLM | **Anthropic API** — `claude-opus-5`, `claude-sonnet-5`, `claude-haiku-4-5-20251001` | Per-thread and per-message model selection. Vision for screenshots. Prompt caching on the system block + active skills. |
| STT | **ElevenLabs Scribe v2** (batch) → **Scribe v2 Realtime** (phase 3) | See §0.2. |
| TTS | **ElevenLabs `eleven_flash_v2_5`** | 75 ms, RO supported, half the per-character price of v2/v3. |
| Agent/thread plumbing | Hand-rolled Convex actions + `@anthropic-ai/sdk` | Deliberate: `@convex-dev/agent` is excellent but abstracts the provider behind the AI SDK. You want raw access to prompt caching, extended thinking, and image blocks. Use **`@convex-dev/rag`** for skill retrieval only. |
| Monorepo | **pnpm workspaces + Turborepo** | |
| Errors / analytics | **Sentry** (main + renderer + Convex) , **PostHog EU** | |
| Updates | **electron-updater** + GitHub Releases (private repo, or S3/R2) | |

---

## 3. System architecture

```
┌─────────────────────────── Laptop 1 (Electron) ───────────────────────────┐
│  MAIN PROCESS (Node)                        RENDERER (Chromium)           │
│  ├─ globalShortcut  ⌥Space ⌘⇧2 ⌘⇧3 ⌘⇧4 …    ├─ React app (packages/ui)   │
│  ├─ Tray + launch-at-login                  ├─ ConvexReactClient (WS)     │
│  ├─ desktopCapturer + overlay window        ├─ MediaRecorder / Worklet    │
│  ├─ safeStorage (Clerk refresh token)       └─ useQuery → live re-render  │
│  ├─ deep link  orbit://auth                                               │
│  └─ IPC bridge (contextIsolation: true)                                   │
└────────────────────────────────┬──────────────────────────────────────────┘
                                 │ WSS (Convex sync protocol) + HTTPS upload
                                 ▼
┌──────────────────────────── CONVEX DEPLOYMENT ────────────────────────────┐
│  Queries (reactive)   listThreads, listMessages, listSkills               │
│  Mutations            createThread, appendUserMessage, patchAssistant     │
│  Actions (Node)       askClaude, transcribeAudio, mintScribeToken, speak  │
│  HTTP Actions         /clerk-webhook  /upload  /stream                    │
│  Storage              screenshots (webp), audio (webm), skill md          │
│  Vector index         skill_chunks.embedding (1536)                       │
│  ENV                  ANTHROPIC_API_KEY, ELEVENLABS_API_KEY, CLERK_*      │
└───────┬──────────────────────────────┬────────────────────────────────────┘
        │                              │
        ▼                              ▼
   Anthropic API                 ElevenLabs API
        │
        └── deltas written to DB every ~250 ms
                     │
        ┌────────────┴─────────────┬──────────────────┐
        ▼                          ▼                  ▼
   Laptop 1 renderer        Laptop 2 (Electron)   Phone (Next.js PWA)
```

### 3.1 The critical invariant

> **No third-party API key ever exists in the Electron bundle, the renderer, or the browser.**

Everything — Anthropic, ElevenLabs — is called from a Convex action. Clients receive either data or a short-lived scoped token. An Electron `.asar` is a zip file; treat anything inside it as public.

### 3.2 The streaming/sync design (the part most people get wrong)

You want two things that pull in opposite directions: buttery token-by-token streaming on the machine you're typing on, *and* live visibility of that same answer on the other laptop.

Solve it with a dual path:

1. The originating client calls a **Convex HTTP action** (`POST /stream`) which proxies the Anthropic SSE stream straight back to it. Smooth, ~zero added latency, token-level.
2. The same action, server-side, **batches deltas into the DB every 250 ms or 80 tokens**, whichever first, via `ctx.runMutation(patchAssistantMessage)`.
3. Every *other* device is subscribed via `useQuery(api.messages.list)` and re-renders on each batched patch — so Laptop 2 sees the answer grow in ~4 chunks/second. Indistinguishable from streaming at reading speed.
4. On `message_stop`, one final mutation writes the complete text, `stopReason`, token usage, and cost.

Do **not** write one mutation per token. That is thousands of writes per answer and will wreck your Convex bandwidth bill and rate limits.

**Resilience:** the action owns the generation. If the originating laptop's lid closes mid-answer, the Convex action keeps running and keeps patching. Re-open on either machine and the answer is complete. This is the single strongest reason to run generation server-side rather than from the Electron main process.

---

## 4. Data model (Convex schema)

```ts
// convex/schema.ts
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const modelId = v.union(
  v.literal("claude-opus-5"),
  v.literal("claude-sonnet-5"),
  v.literal("claude-haiku-4-5-20251001"),
);

export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    preferences: v.object({
      defaultModel: modelId,
      sttLanguage: v.union(v.literal("auto"), v.literal("ro"), v.literal("en")),
      ttsVoiceId: v.string(),
      ttsAutoplay: v.boolean(),
      theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
      hotkeys: v.record(v.string(), v.string()), // action -> accelerator
    }),
  }).index("by_clerk", ["clerkId"]),

  threads: defineTable({
    userId: v.id("users"),
    title: v.string(),              // auto-generated by Haiku after msg #1
    model: modelId,                 // thread default; overridable per message
    activeSkillIds: v.array(v.id("skills")),
    pinned: v.boolean(),
    archived: v.boolean(),
    lastMessageAt: v.number(),
    tokenTotals: v.object({ input: v.number(), output: v.number(), cacheRead: v.number() }),
  })
    .index("by_user_recent", ["userId", "archived", "lastMessageAt"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["userId"] }),

  messages: defineTable({
    threadId: v.id("threads"),
    userId: v.id("users"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    // content blocks mirror the Anthropic wire format
    content: v.array(v.union(
      v.object({ type: v.literal("text"), text: v.string() }),
      v.object({ type: v.literal("image"), storageId: v.id("_storage"), mimeType: v.string(), width: v.number(), height: v.number() }),
      v.object({ type: v.literal("thinking"), thinking: v.string() }),
    )),
    status: v.union(v.literal("pending"), v.literal("streaming"), v.literal("complete"), v.literal("error")),
    error: v.optional(v.string()),
    model: v.optional(modelId),
    // provenance — how did this message get created?
    source: v.union(v.literal("keyboard"), v.literal("voice"), v.literal("screenshot"), v.literal("mobile")),
    originDeviceId: v.optional(v.string()),
    audioStorageId: v.optional(v.id("_storage")),   // the raw dictation clip
    transcriptConfidence: v.optional(v.number()),
    detectedLanguage: v.optional(v.string()),
    usage: v.optional(v.object({
      inputTokens: v.number(), outputTokens: v.number(),
      cacheCreationTokens: v.number(), cacheReadTokens: v.number(),
      costUsd: v.number(),
    })),
  })
    .index("by_thread", ["threadId"])
    .index("by_thread_status", ["threadId", "status"]),

  skills: defineTable({
    userId: v.id("users"),
    slug: v.string(),                 // /refactor
    name: v.string(),
    description: v.string(),          // used for auto-activation matching
    body: v.string(),                 // the markdown, minus frontmatter
    storageId: v.id("_storage"),      // original .md
    version: v.number(),
    enabled: v.boolean(),
    autoActivate: v.boolean(),        // match on description vs user message
    preferredModel: v.optional(modelId),
    checksum: v.string(),
  })
    .index("by_user_slug", ["userId", "slug"])
    .index("by_user_enabled", ["userId", "enabled"]),

  devices: defineTable({
    userId: v.id("users"),
    deviceId: v.string(),             // stable uuid in electron-store
    name: v.string(),                 // "MacBook Pro 14 — Sorin"
    platform: v.string(),
    appVersion: v.string(),
    lastSeenAt: v.number(),
  }).index("by_user", ["userId"]),
});
```

Skill chunks/embeddings live in the `@convex-dev/rag` component namespace, keyed `user:{userId}` for isolation.

---

## 5. Feature specifications

Each feature has an ID, behaviour, and acceptance criteria. `AC` items are what "done" means.

### F1 — Chat (text)

Threaded chat, markdown rendering with syntax highlighting (Shiki), streaming assistant output, stop generation, edit-and-resend of the last user message, copy message / copy code block, regenerate with a different model.

- **AC1** Assistant text begins appearing < 1.5 s after send on Sonnet.
- **AC2** Stopping generation persists the partial answer with `status: "complete"` and a truncation marker.
- **AC3** A failed generation writes `status: "error"` with a human-readable reason and offers retry; it never leaves a permanently "streaming" row.
- **AC4** Code blocks render with language detection and a copy button; `⌘⇧C` copies the last code block in the thread.

### F2 — Model selection

Dropdown in the composer, plus `⌘1/⌘2/⌘3`. Persists per thread; a per-message override is possible without changing the thread default.

- Opus 5 — hard reasoning, architecture, long code review.
- Sonnet 5 — default. Everything.
- Haiku 4.5 — thread titles, skill auto-selection, cheap classification, fast dictation clean-up.

- **AC1** Switching model mid-thread does not truncate history; the whole thread is replayed to the new model.
- **AC2** The model used is recorded per assistant message and shown on hover.

### F3 — Memory sessions

Two distinct things, don't conflate them:

**(a) Thread context.** Full history is sent while it fits. Above a configurable threshold (default 120k input tokens), collapse the oldest 50% into a running summary produced by Haiku, stored on the thread as `summary`, and send `summary + recent N messages`.

**(b) Cross-thread memory.** A `memories` collection (facts you've told the assistant: your stack, preferences, project names). Written explicitly via `/remember` or proposed by the model and confirmed by you. Retrieved by vector search per message and injected into the system prompt.

- **AC1** A 200-message thread still answers in one turn without a context-length error.
- **AC2** Nothing is written to long-term memory without explicit confirmation (a one-key `⌥↵` accept on an inline proposal).
- **AC3** Memories are viewable and deletable in Settings.

### F4 — Screenshots

Three capture modes, all keyboard-initiated, all mouse-optional except region:

| Mode | Hotkey | Behaviour |
|---|---|---|
| Full screen | `⌘⇧3` | Captures the display containing the cursor. Zero interaction. |
| Region | `⌘⇧2` | Transparent, always-on-top, click-through-disabled overlay across all displays. Drag to select; arrow keys nudge; `↵` confirms; `Esc` cancels. |
| Window | `⌘⇧4` | Overlay lists open windows from `desktopCapturer.getSources({types:['window']})`; `↑/↓` + `↵` selects. Fully keyboard-driven. |

Pipeline: capture → downscale so the long edge ≤ 1568 px (Anthropic's vision sweet spot; larger is pure cost) → encode WebP q=82 → upload to Convex storage → create user message with an `image` block → immediately dispatch to Claude.

- **AC1** Region capture is pixel-accurate on Retina/HiDPI and on mixed-DPI multi-monitor setups.
- **AC2** From hotkey to "capture uploaded" ≤ 1.2 s for a 2560×1440 region.
- **AC3** macOS: if Screen Recording permission is missing, show a native dialog that deep-links to `x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture` and explains the required restart.
- **AC4** Screenshots never touch disk unencrypted; buffer in memory → upload → discard.

### F5 — Auto-answer on captured content

The screenshot message carries an implicit instruction:

> Analyse the attached screenshot. If it contains a question, an exercise, a quiz, a coding problem, an error message, a stack trace, or a failing test — **solve it directly and completely**, showing the reasoning that matters and the final answer clearly. If it is a UI, a document, or a diagram with no explicit question — describe what it is and state the single most useful next action. Answer in the language of the content. Never say "I see a screenshot".

- **AC1** A photographed maths exercise returns a worked solution, not a description.
- **AC2** A screenshot of a Romanian-language test question is answered in Romanian.
- **AC3** A stack trace returns the probable cause and a fix, not a transcription.
- **AC4** Optional per-message toggle `⌥` held during capture = "capture only, don't send" (drop into composer for you to add context).

### F6 — Speech to text

**Push-to-talk.** Hold `⌥Space`. A small always-on-top HUD appears near the menu bar with a live waveform and elapsed time. Release → recording stops → WebM/Opus blob uploads → Convex action calls Scribe v2 → transcript inserted at the composer caret. Hold `⌥⇧Space` instead to transcribe **and send** in one motion, no window focus needed.

- Language: `auto` by default (Scribe detects); overridable to `ro`/`en` in settings.
- Post-processing: optional Haiku pass to strip filler and fix punctuation. Off by default — Scribe's `no_verbatim` mode already <cite index="61-1">removes filler words, false starts and disfluencies</cite>, so use that first and only add the LLM pass if quality demands it.
- Keyterm prompting: feed your recurring vocabulary (Convex, Inngest, Supabase, NeuralMed, Studika, cabinet, pacient…) as keyterms. <cite index="61-1">Batch supports up to 1000 keyterms of 50 characters each</cite>. This is the highest-leverage accuracy tweak available and costs <cite index="80-1">$0.05 per hour</cite>.
- The raw audio clip is stored, so any transcript can be re-run on a better model later.

- **AC1** End of speech → transcript in composer ≤ 1.5 s for a 15 s utterance.
- **AC2** Works with the app hidden, another app focused, on either laptop.
- **AC3** A Romanian sentence containing English technical terms transcribes both correctly with diacritics.
- **AC4** Releasing the key within 400 ms cancels silently (accidental press).

### F7 — Text to speech

`⌘⇧P` reads the last assistant message. Streaming playback via the ElevenLabs streaming endpoint proxied by a Convex HTTP action. Play/pause/skip from the keyboard. Optional autoplay-on-complete per thread.

- **AC1** Audio starts < 800 ms after keypress.
- **AC2** Romanian text is pronounced with correct diacritics on the chosen voice (audition and pin a voice during build).
- **AC3** Code blocks are skipped, not read character-by-character.

### F8 — Skills (markdown)

A skill is a `.md` file with YAML frontmatter:

```markdown
---
name: Code Review
slug: review
description: Use when the user shares a diff, a PR, or a file and wants critique. Focuses on correctness, edge cases, and production-readiness.
model: claude-opus-5
auto_activate: true
---

You are reviewing code written by a senior engineer. Skip praise.

Rules:
1. Lead with the highest-severity issue.
2. Every criticism must include a concrete replacement, not a direction.
3. Flag: unhandled errors, race conditions, N+1 queries, missing indexes,
   unvalidated input crossing a trust boundary, and anything that will
   page someone at 3am.
4. If the code is fine, say so in one line and stop.
```

Behaviour:
- Upload via drag-drop or `⌘⇧U`; parse frontmatter (`gray-matter`); validate; store body + original file; chunk and embed the description for retrieval.
- **Manual activation:** type `/review` in the composer → chip appears above the input → skill body is prepended to the system prompt for that thread.
- **Auto activation:** for skills with `auto_activate: true`, run a cheap Haiku classification over `{user message, skill descriptions}` and activate matches. Progressive disclosure: only descriptions go in the classifier prompt; only the *selected* skill's full body enters the real request.
- Multiple skills can be active; they concatenate in activation order under `# Active Skills`.
- Versioning: re-uploading a slug bumps `version`; the previous body is retained for one version so you can revert.
- Since skills are files in Convex storage and the DB is shared, **skills sync across laptops automatically**. Upload on Laptop 1, `/review` works on Laptop 2 immediately.

- **AC1** An invalid frontmatter file is rejected with a specific line-level error, not silently ignored.
- **AC2** Active skills are visible as removable chips; `Esc` clears them.
- **AC3** The active skill block is placed in a `cache_control: ephemeral` system block so repeated turns hit the prompt cache.

### F9 — Thread navigation (Claude-desktop-like)

Left sidebar: search field, pinned section, then reverse-chronological threads grouped Today / Yesterday / Previous 7 days / Previous 30 days / by month. Collapsible with `⌘\`. Hover reveals a `⋯` menu (rename, pin, duplicate, export .md, archive, delete).

`⌘K` opens a command palette: fuzzy thread search (Convex `searchIndex` on titles + full-text over message content), plus commands (new thread, switch model, toggle skill, open settings, capture region…). Everything reachable from `⌘K`.

- **AC1** `⌘K` → type 3 characters → arrow to a thread → `↵` opens it. No mouse.
- **AC2** Sidebar order updates live when the *other* laptop creates a thread.

### F10 — Multi-device sync

Free, if you follow the invariant: **the client never holds state the DB doesn't have.** No local message cache, no optimistic-only writes that aren't mutations.

- Every device registers in `devices` with a stable UUID and heartbeats `lastSeenAt` every 60 s.
- Messages record `originDeviceId` and `source`, so the UI can badge "sent from MacBook Air · voice".
- Convex handles offline reconnection and replay; the reactive query resubscribes and reconciles.

- **AC1** Voice message dictated on Laptop 1 with its window closed appears on Laptop 2 within 500 ms.
- **AC2** The streaming answer to it is visible growing on Laptop 2 (batched, ~4 updates/s).
- **AC3** Killing Laptop 1's process mid-generation does not stop or corrupt the answer.

### F11 — Background operation, tray, zero-mouse

- Launch at login (`app.setLoginItemSettings`), start hidden.
- Single-instance lock; second launch focuses the existing window.
- Tray icon with menu; on macOS optionally `app.dock.hide()` for a pure menu-bar app.
- Closing the window hides it (`event.preventDefault()`); quit only via tray or `⌘Q` explicitly.
- **Quick Ask overlay:** `⌥Space` tap (vs hold) opens a Spotlight-style floating input — frameless, transparent, vibrancy, always-on-top, on the active display. Type or dictate, `↵` sends, answer renders in the same overlay, `Esc` dismisses. The main window need never open.
- Full keyboard navigation inside the app: `Tab`/`⇧Tab` roving focus, `j/k` message navigation in vim mode, `↵` to activate, `Esc` to escape any layer.

- **AC1** Cold boot → login → app resident in tray with hotkeys live, no window shown.
- **AC2** Complete an entire capture → answer → read-aloud cycle with the trackpad physically disabled.

### F12 — Web / mobile client

Next.js App Router, deployed on Vercel, installable PWA. Same `packages/ui` components with a mobile layout: sidebar becomes a sheet, composer is bottom-anchored and safe-area aware, model picker in a sheet. Mic uses the browser's `getUserMedia` (foreground only — a deliberate limitation). Image *upload* from camera roll works; *screen capture* does not exist on mobile.

- **AC1** Reading a thread on the phone shows the live-streaming answer from a laptop.
- **AC2** Installable to home screen, works over 4G, no layout breakage at 375 px.

---

## 6. Cross-cutting design

### 6.1 Default keymap

| Action | macOS | Windows/Linux |
|---|---|---|
| Quick Ask overlay | `⌥Space` (tap) | `Alt+Space` |
| Push-to-talk (hold) | `⌥Space` (hold ≥ 400 ms) | `Alt+Space` (hold) |
| Dictate **and send** | `⌥⇧Space` (hold) | `Alt+Shift+Space` |
| Capture region | `⌘⇧2` | `Ctrl+Shift+2` |
| Capture full screen | `⌘⇧3` | `Ctrl+Shift+3` |
| Capture window | `⌘⇧4` | `Ctrl+Shift+4` |
| Show/hide main window | `⌘⇧O` | `Ctrl+Shift+O` |
| Send message | `⌘↵` | `Ctrl+Enter` |
| New thread | `⌘N` | `Ctrl+N` |
| Command palette | `⌘K` | `Ctrl+K` |
| Model 1/2/3 | `⌘1/2/3` | `Ctrl+1/2/3` |
| Read aloud last answer | `⌘⇧P` | `Ctrl+Shift+P` |
| Toggle sidebar | `⌘\` | `Ctrl+\` |
| Stop generation | `Esc` | `Esc` |

All rebindable in Settings, persisted in `users.preferences.hotkeys`, re-registered atomically (`unregisterAll` then register; verify each `register()` return value and warn on conflicts — `⌘⇧2/3/4` collide with macOS's built-in screenshot shortcuts, so **offer to take them over or pick alternatives on first run**).

### 6.2 Electron process/security posture

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, `webSecurity: true`.
- Preload exposes a narrow, typed `window.orbit` surface via `contextBridge` — capture, hotkey config, auth, device info. Nothing generic like `invoke(channel, args)`.
- Validate every IPC payload with Zod in the main process. Treat the renderer as untrusted.
- `will-navigate` and `setWindowOpenHandler` block all navigation away from the app origin; external links go to `shell.openExternal` after protocol allowlisting.
- Tokens in `safeStorage.encryptString` → `electron-store`. Never plain JSON.

### 6.3 Clerk in Electron (the flow that actually works)

Clerk has no first-class desktop SDK. Use the browser-delegated flow:

1. Main process registers `orbit://` via `app.setAsDefaultProtocolClient` (plus `protocol` handling for macOS `open-url` and Windows/Linux `second-instance` argv).
2. Main generates PKCE `code_verifier`/`challenge` + `state`, opens the system browser at `https://app.yourdomain.com/desktop-auth?challenge=…&state=…`.
3. That Next.js route is behind Clerk. After sign-in it calls a Convex HTTP action that mints a short-lived one-time code bound to the challenge, then `303`s to `orbit://auth?code=…&state=…`.
4. Electron receives the deep link, verifies `state`, exchanges `code + verifier` at the Convex HTTP action for a Clerk session token + refresh token.
5. Store the refresh token in `safeStorage`. Provide a `ConvexProviderWithAuth` implementation whose `fetchAccessToken` asks the main process (over IPC) for a fresh JWT, refreshing via Clerk when expired.
6. Sign-out clears `safeStorage`, revokes the session, and closes the Convex socket.

Why not embed Clerk's web UI in a `BrowserWindow`? Because OAuth providers (Google) block embedded webviews, and you'd be shipping a credential-capturing surface. Use the system browser.

### 6.4 Prompt assembly order

```
system:
  [block 1, cache_control: ephemeral]  base persona + capabilities + date + user profile
  [block 2, cache_control: ephemeral]  active skills, concatenated
  [block 3]                            retrieved memories (volatile, uncached)
messages:
  [thread summary as a synthetic first user/assistant pair, if collapsed]
  [recent N turns, with image blocks inline]
  [current user turn]
```

Cache the two stable blocks; you will re-send the same skill bodies on every turn of a thread and prompt caching turns that from a cost into a rounding error.

### 6.5 Privacy

- Screenshots and audio are your data in your Convex deployment. Show a persistent, unmissable indicator while the mic is live (HUD + tray icon state change).
- `enable_logging: false` on ElevenLabs requests where you want zero retention (enterprise-gated — check your plan).
- Global "pause assistant" toggle that unregisters all hotkeys and greys the tray icon, for screen-sharing and client calls.
- A per-thread "incognito" flag that skips memory extraction.

---

## 7. UI specification (Claude-desktop-like)

- **Shell:** frameless window, custom traffic-light inset on macOS (`titleBarStyle: 'hiddenInset'`), `backgroundMaterial`/vibrancy where supported.
- **Layout:** 260 px sidebar (collapsible) + main column, max content width ~48 rem, generously padded.
- **Typography:** one humanist sans for UI/body (Inter or similar), one mono for code (JetBrains Mono / Berkeley Mono). Body 15px/1.65. Serif is a legitimate option for assistant prose if you want the Claude feel more literally.
- **Colour:** warm neutral background (not pure white/black), single accent used sparingly, semantic tokens only — never raw hex in components.
- **Messages:** user messages right-aligned in a subtle filled bubble; assistant messages full-width, unbubbled, on the page background — this is what makes it read like Claude rather than like Slack.
- **Composer:** auto-growing textarea, attachment/screenshot buttons, model pill, mic button (click = toggle recording, for when you *do* have a mouse), skill chips row above.
- **Streaming:** blinking caret block at the tail; no layout shift; smooth-scroll-to-bottom that yields the moment the user scrolls up.
- **Empty state:** greeting + 4 suggestion cards + visible hotkey legend.
- **Quick Ask overlay:** 600×~72 px growing to 600×420 with the answer; heavy blur, 16 px radius, no chrome.

Motion: 120–180 ms, `cubic-bezier(0.2, 0, 0, 1)`. Respect `prefers-reduced-motion`.

---

## 8. Cost model

Assume heavy personal use: 60 messages/day, ~8k input / 800 output tokens each with caching, 15 min dictation/day, 20 screenshots/day, occasional read-aloud.

| Item | Monthly |
|---|---|
| Anthropic — Sonnet 5 majority, Opus for ~10%, with prompt caching | $45 – $110 |
| ElevenLabs STT — 7.5 h/mo @ $0.22/h + keyterms $0.05/h | ~$2 |
| ElevenLabs TTS — ~200k chars @ $0.05/1k (Flash v2.5) | ~$10 |
| Convex — Pro | $25 |
| Clerk — free tier is ample for single-user | $0 |
| Vercel — hobby/pro | $0 – $20 |
| Sentry + PostHog | $0 – $30 |
| Apple Developer Program | $99/yr (~$8/mo) |
| **Total** | **≈ $90 – $205 / month** |

The LLM is ~70% of it. Levers, in order of impact: prompt caching on system+skills, thread summarisation, defaulting to Sonnet and reserving Opus for an explicit `⌘1`, downscaling screenshots to ≤1568 px, and Haiku for titles/classification.

---

## 9. Phasing

| Phase | Scope | Signal it's done |
|---|---|---|
| **P0 — Skeleton** (wk 1) | Monorepo, Convex schema, Clerk web auth, Next.js chat with Sonnet streaming, thread list. | You can chat from the browser on two devices and see sync. |
| **P1 — Desktop shell** (wk 2) | Electron + `electron-vite`, `packages/ui` extraction, deep-link Clerk auth, tray, launch-at-login, main window, global show/hide. | Desktop app you'd actually use instead of the browser. |
| **P2 — Capture** (wk 3) | Full/window/region capture, overlay, downscale+upload pipeline, vision messages, auto-answer prompt. | `⌘⇧2` on a maths exercise returns the solution. |
| **P3 — Voice** (wk 4) | Push-to-talk HUD, Scribe v2 batch, dictate-and-send, TTS read-aloud, mic indicator. | Full loop with the trackpad disabled. |
| **P4 — Skills + memory** (wk 5) | Markdown upload/parse/version, `/slug` activation, RAG auto-activation, memory extraction with confirmation, thread summarisation. | `/review` on a pasted diff behaves differently from a bare ask. |
| **P5 — Polish + ship** (wk 6) | Quick Ask overlay, `⌘K` palette, settings, rebindable hotkeys, code signing + notarisation, auto-update, mobile PWA layout, Sentry. | Installed on both laptops, auto-updating, phone works. |
| **P6 — Optional** | Scribe v2 Realtime live dictation, local Whisper fallback, MCP tool use, web search tool. | |

---

## 10. Risks and mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| macOS Screen Recording + Microphone + Accessibility permissions are a first-run cliff; some require app restart | High | Dedicated onboarding screen that requests each, detects state via `systemPreferences.getMediaAccessStatus`, deep-links to the right pane, and offers a restart button. Test on a fresh user account. |
| Hotkey collisions (`⌘⇧2/3/4` are macOS screenshot defaults) | High | Check `globalShortcut.register()` return value; on first run offer to remap either yours or the system's; ship non-colliding fallbacks. |
| Code signing + notarisation (Apple $99/yr; Windows SmartScreen without an EV cert) | Medium | Budget for Apple Developer from day one. On Windows, accept SmartScreen warnings initially or buy an OV/EV cert; reputation accrues. |
| Linux Wayland screen capture requires the PipeWire portal | Medium | Ship `--enable-features=WebRTCPipeWireCapturer`; document X11 as the supported path; declare Wayland best-effort. |
| Convex bandwidth from screenshots | Medium | WebP q82 at ≤1568 px long edge (~120–250 KB). Lifecycle rule: purge screenshot blobs older than 180 days, keep the model's text response. |
| Per-token DB writes wrecking cost/rate limits | High | Enforced 250 ms / 80-token batching. Add a Convex rate limiter on `askClaude`. |
| ElevenLabs voice quality on Romanian is voice-dependent | Medium | Audition 5 voices on RO text in P3; pin the winner as default; expose the picker. |
| Anthropic API key exfiltration | Critical | Never client-side. Convex env only. Rotate on any suspicion. |
| Electron memory footprint | Low | Destroy the renderer on hide after 5 min idle; keep main lean; measure in P5. |
| Single point of failure on Convex | Low | Accept for v1. Export-to-markdown gives you data portability. |

---

## 11. Open questions for you

1. **Windows or Linux as a second target, or macOS-only for v1?** Halves the permission/packaging work if macOS-only.
2. **Is this ever a product, or strictly personal?** If product: multi-tenancy is already in the schema, but billing, onboarding, and a support surface are not in scope above.
3. **BYO API key or your key?** Personal use → your key in Convex env. Product → per-user encrypted keys, and the cost model changes entirely.
4. **Do you want extended thinking exposed** as a toggle (Opus thinking blocks rendered collapsed)? Cheap to add in P1, awkward to retrofit into the message schema later — the schema above already has a `thinking` block type for this reason.
