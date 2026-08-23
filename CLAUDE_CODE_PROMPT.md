# Claude Code — Build Prompt for Orbit

> **How to use this:** put `PRD.md` at the repo root. Start Claude Code in an empty directory. Paste **Session 0** first and let it finish before moving on. Each subsequent session is a separate `claude` invocation (or a `/clear` between them) so context stays clean. Do not paste all sessions at once — the agent will produce shallow work across the whole surface instead of finished work on one slice.

---

## Session 0 — Bootstrap and contract

```
You are building "Orbit", a cross-platform AI personal assistant: an Electron desktop
app plus a Next.js web/mobile client, sharing one React UI package and one Convex
backend. The complete specification is in ./PRD.md at the repo root.

STEP 1 — Read ./PRD.md in full before writing any code. Then write ./PLAN.md
containing:
  - your understanding of the architecture in ≤ 20 bullets
  - the exact package/directory tree you will create
  - the build order, as a numbered checklist of atomic tasks mapped to the phases
    in PRD §9, each small enough to verify independently
  - every assumption you are making that the PRD does not settle
  - every question whose answer would change your design

STEP 2 — Stop. Show me PLAN.md and wait for my approval. Do not scaffold yet.

CONSTRAINTS THAT ARE NOT NEGOTIABLE (they appear in PRD §3.1, §6.2, §3.2):
1. No third-party API key (Anthropic, ElevenLabs) may ever appear in the Electron
   bundle, the renderer, the browser, or any env var prefixed NEXT_PUBLIC_ or
   VITE_. All provider calls originate in Convex actions.
2. Electron: contextIsolation true, nodeIntegration false, sandbox true. The
   preload exposes a narrow typed API on window.orbit — never a generic
   invoke(channel, args) passthrough. Every IPC payload is Zod-validated in main.
3. LLM streaming writes to the Convex DB in batches (250ms or 80 tokens,
   whichever first), never one mutation per token.
4. TypeScript strict. No `any`, no non-null assertions to silence the compiler,
   no `@ts-ignore`. If types fight you, fix the model, not the compiler.
5. Every user-facing async path has a loading state, an error state, and an empty
   state. A spinner that can hang forever is a bug.

HOUSE STYLE:
- Small modules, named exports, colocated types.
- Zod at every trust boundary: IPC, HTTP actions, skill frontmatter, LLM JSON.
- No comments restating the code. Comment only non-obvious *why*.
- Tailwind with semantic tokens from a theme file. No raw hex in components.
- Conventional commits. Commit after each completed checklist item.
```

---

## Session 1 — Convex backend

```
Implement the Convex backend per PRD §4 and §3.2. Nothing else this session — no
UI, no Electron.

Deliver:
1. convex/schema.ts — exactly the schema in PRD §4, including every index.
2. convex/users.ts — Clerk webhook handler (http action at /clerk-webhook, svix
   signature verified), getOrCreateUser, updatePreferences.
3. convex/threads.ts — create, list (paginated, reactive, grouped-ready), rename,
   pin, archive, delete-cascade, searchThreads.
4. convex/messages.ts — listByThread (reactive), appendUserMessage,
   createAssistantPlaceholder, patchAssistantDelta (append-only, batched),
   finalizeAssistant(usage, stopReason), markError.
5. convex/anthropic.ts —
   - `ask` http action: assembles the prompt per PRD §6.4 (cached system block for
     persona, cached block for active skills, uncached block for memories),
     streams Anthropic SSE back to the caller AND batch-patches the DB per the
     250ms/80-token rule. Supports text and image content blocks. Supports model
     override per message. Records token usage and computes cost.
   - `generateTitle` action using claude-haiku-4-5-20251001 after the first
     exchange.
   - Model IDs: claude-opus-5, claude-sonnet-5, claude-haiku-4-5-20251001.
6. convex/elevenlabs.ts —
   - `transcribe` action: takes a storageId of an audio blob, calls Scribe v2
     batch (model_id scribe_v2) with language_code from user prefs (omit for
     auto), no_verbatim enabled, and the user's keyterm list. Returns text +
     detected language + confidence.
   - `mintScribeToken` action: POST /v1/single-use-token/realtime_scribe, returns
     the token only. (Used later for realtime; build it now.)
   - `speak` http action: proxies the TTS streaming endpoint with
     eleven_flash_v2_5, streaming audio back to the client. Strips fenced code
     blocks from the input text before synthesis.
7. convex/files.ts — generateUploadUrl, getUrl, delete. A cron that purges
   screenshot blobs older than 180 days.
8. convex/rateLimit.ts — per-user limits on ask, transcribe and speak using the
   Convex rate limiter component.

Then write convex/README.md listing every env var the deployment needs.

Verify before you stop: `npx convex dev` compiles clean, and a scripted call to
`ask` with a two-turn conversation streams and persists correctly.
```

---

## Session 2 — Shared UI package + web app

```
Build packages/ui and apps/web per PRD §7 and F1, F2, F9, F12.

packages/ui contains every visual component and every Convex hook. It must import
nothing from Electron and nothing from next/*. Both shells consume it.

Components: AppShell, Sidebar (search, pinned, date-grouped threads, context
menu), ThreadList, MessageList (virtualised), UserMessage, AssistantMessage
(streaming-aware, markdown via react-markdown + Shiki, copy buttons),
Composer (auto-grow textarea, attachments, model pill, mic button, skill chips),
ModelPicker, CommandPalette (⌘K), EmptyState, SettingsDialog.

Design direction — this should read as a peer of Claude Desktop, not a clone and
not a generic chat template:
- Warm neutral surfaces, never #fff / #000. One accent, used sparingly.
- Assistant messages are full-width and unbubbled on the page background; user
  messages are right-aligned in a subtle filled bubble. This asymmetry is the
  single most important visual decision — get it right.
- 15px/1.65 body, generous vertical rhythm, ~48rem max content width.
- Motion 120–180ms, cubic-bezier(0.2, 0, 0, 1). Honour prefers-reduced-motion.
- Full keyboard operability: roving tabindex, visible focus rings, Esc unwinds
  every layer.

apps/web: Next.js 15 App Router, ClerkProvider wrapping ConvexProviderWithClerk,
responsive down to 375px (sidebar becomes a sheet, composer bottom-anchored with
safe-area insets), PWA manifest + service worker for installability. Also
implement the /desktop-auth route described in PRD §6.3 — it will be needed in
session 3, so build it now and leave a TODO for the code exchange.

Verify: two browser profiles signed into the same account see each other's
messages stream live.
```

---

## Session 3 — Electron shell and auth

```
Build apps/desktop per PRD §6.2, §6.3, F11.

Stack: Electron + electron-vite + electron-builder. Renderer imports packages/ui.

Main process modules, one file each:
- windows.ts — main window (frameless, hiddenInset on macOS, hide-on-close,
  restore bounds), quick-ask overlay window (frameless, transparent, always-on-
  top, vibrancy, opens on the display containing the cursor), capture overlay
  window (created on demand in session 4).
- tray.ts — tray icon, menu, state reflection (idle / recording / paused).
- shortcuts.ts — registry mapping action → accelerator, loaded from user prefs.
  unregisterAll + re-register atomically on change. Check every register() return
  value; report conflicts to the renderer rather than failing silently.
- auth.ts — the full PKCE + orbit:// deep-link flow in PRD §6.3. Handle macOS
  open-url, Windows/Linux second-instance argv, and single-instance lock. Store
  the refresh token via safeStorage into electron-store. Expose a token provider
  over IPC.
- ipc.ts — every channel declared in one typed registry, every payload Zod-parsed.
- updater.ts — electron-updater against GitHub Releases, check on launch and
  every 6h, notify-and-restart UX.
- device.ts — stable device UUID, name, heartbeat to the devices table every 60s.

Renderer: a ConvexProviderWithAuth implementation whose fetchAccessToken calls
main over IPC.

Also: launch at login (start hidden), app.dock.hide() behind a setting,
will-navigate and setWindowOpenHandler locked down, strict CSP.

Verify: sign in from a cold install, quit, relaunch — still signed in, hotkeys
live, no window shown, tray present.
```

---

## Session 4 — Screen capture

```
Implement F4 and F5 per PRD.

Three modes: full screen (display under cursor), window (keyboard-navigable list
from desktopCapturer.getSources({types:['window']}) with thumbnails), region
(transparent always-on-top overlay spanning all displays; drag to select, arrow
keys nudge by 1px / shift-arrow by 10px, Enter confirms, Esc cancels, live
dimension readout).

Pipeline: capture → correct for per-display scaleFactor (this must be
pixel-accurate on HiDPI and on mixed-DPI multi-monitor — test it) → downscale so
the long edge ≤ 1568px → encode WebP q82 → upload to Convex storage via
generateUploadUrl → create a user message with an image content block → dispatch
to Claude with the auto-answer system directive from PRD F5 verbatim.

Holding ⌥/Alt during capture inserts into the composer instead of sending.

macOS: detect Screen Recording permission via
systemPreferences.getMediaAccessStatus('screen'). If denied, show a dialog that
deep-links to the Privacy pane and explains the restart requirement — do not fail
silently or throw a raw error.

Never write the image to disk unencrypted. Buffer → upload → discard.

Verify: screenshot a maths exercise and a stack trace; both must come back solved,
not described.
```

---

## Session 5 — Voice

```
Implement F6 and F7 per PRD.

Push-to-talk: hold Alt+Space (≥400ms; a shorter tap opens the Quick Ask overlay
instead). On press, show a small always-on-top HUD near the menu bar with a live
waveform (AnalyserNode) and elapsed time, and switch the tray icon to its
recording state. Capture via getUserMedia + MediaRecorder (audio/webm;codecs=opus,
16kHz mono, echoCancellation + noiseSuppression on). On release: stop, upload the
blob, call convex transcribe, insert the result at the composer caret. Alt+Shift+
Space does the same but sends immediately without focusing the window.

Persist the audio blob and link it to the message so any transcript can be re-run
later.

Keyterms: build the list from the user's settings plus the slugs and names of
their skills, and pass it on every transcribe call.

TTS: ⌘⇧P / Ctrl+Shift+P streams the last assistant message through the Convex
speak action and plays it via MediaSource. Space pauses, Esc stops. Skip fenced
code blocks.

The mic-active indicator must be impossible to miss and must be driven by the
actual MediaStream track state, not by app state that can desync.

Verify: with the trackpad disabled, complete capture → answer → dictate follow-up
→ answer → read aloud, entirely from the keyboard, with the main window closed.
```

---

## Session 6 — Skills and memory

```
Implement F8 and F3 per PRD.

Skills: drag-drop or ⌘⇧U upload of .md files. Parse YAML frontmatter with
gray-matter and validate with Zod (name, slug, description required; model and
auto_activate optional). Reject invalid files with a specific, line-referenced
error. Store body + original file + checksum; bump version on re-upload of an
existing slug and retain the previous body for one version.

Manual activation: typing / in the composer opens a filtered skill menu; selection
adds a removable chip. Active skills concatenate into the cached system block.

Auto-activation: for skills flagged auto_activate, run a Haiku classification over
{user message, skill name+description} — descriptions only, never bodies. Only the
selected skill's full body enters the real request. Index descriptions with
@convex-dev/rag under namespace user:{userId}.

Memory: /remember writes a fact explicitly. Separately, after each exchange, a
Haiku pass may propose at most one memory; it renders as an inline proposal that
requires ⌥Enter to accept. Nothing is stored without that confirmation. Memories
are retrieved by vector search per message and injected uncached. Settings shows
all memories with per-item delete.

Context management: when a thread's estimated input exceeds 120k tokens, collapse
the oldest 50% into a Haiku-generated summary stored on the thread and send
summary + recent turns.

Verify: /review on a pasted diff produces materially different output from the
same diff with no skill active. A 200-message thread still answers in one turn.
```

---

## Session 7 — Ship

```
Finish and package.

- Quick Ask overlay (PRD F11): tap Alt+Space → frameless floating input on the
  active display, type or dictate, Enter sends, the answer renders in place,
  Esc dismisses. The main window is never needed.
- Settings: model defaults, STT language, TTS voice picker with a Romanian
  audition sample, rebindable hotkeys with live conflict detection, memory
  management, pause-assistant toggle, launch-at-login, theme.
- Sentry in main, renderer and Convex. PostHog EU for product analytics, with an
  opt-out.
- electron-builder: macOS universal DMG, signed and notarised; Windows NSIS;
  Linux AppImage + deb. Auto-update wired to GitHub Releases.
- Ship --enable-features=WebRTCPipeWireCapturer for Wayland best-effort.
- README with setup, env vars, and a permissions troubleshooting section.

Then run a full audit and report findings before fixing:
1. grep the built renderer and .asar for any provider key or secret. Must be zero
   hits.
2. Every IPC channel: confirm Zod validation exists on the main side.
3. Every async UI path: confirm loading, error and empty states exist.
4. Measure idle RSS in tray and RSS with the window open. Report both.
5. Measure: hotkey → transcript in composer (15s utterance); hotkey → screenshot
   uploaded (2560×1440); send → first assistant token. Report all three.
6. Confirm on two machines that a generation survives killing the originating
   process.
```

---

## Standing rules to paste into `CLAUDE.md` at the repo root

```markdown
# Orbit — working agreement

- The spec is ./PRD.md. If code and PRD disagree, the PRD wins unless you say
  explicitly why it's wrong and I agree.
- Never put a provider API key anywhere a client can read it. Convex env only.
- TypeScript strict. No `any`, no `@ts-ignore`, no non-null assertion used to
  silence the compiler.
- Zod at every trust boundary: IPC, HTTP actions, skill frontmatter, LLM JSON.
- Never write one Convex mutation per streamed token.
- packages/ui imports nothing from electron and nothing from next/*.
- Every async UI path needs loading, error and empty states.
- Before you claim something works, run it. "Should work" is not a status.
- When you hit a real ambiguity, stop and ask one specific question. Do not
  invent a requirement and build on it.
- Commit after each completed checklist item, conventional commits.
- Prefer deleting code to adding a flag.
```
