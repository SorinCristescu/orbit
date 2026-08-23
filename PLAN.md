# Orbit — Implementation Plan

Derived from `PRD.md` v1.0. Nothing here is scaffolded yet; this document is the
thing you approve before any code exists.

---

## 1. Architecture, as I understand it (20 bullets)

1. **Convex is the application.** The two shells are thin reactive views. Any state
   the client holds that the DB does not have is a bug (PRD §F10).
2. **One React codebase, two shells.** `packages/ui` owns ~95% of the surface;
   `apps/desktop` and `apps/web` own only what the platform forces them to own.
3. `packages/ui` is **shell-agnostic**: it never imports `electron`, never touches
   `window.orbit` directly. Platform powers arrive through a React context
   (`PlatformCapabilities`) that the web shell fills with `null`/no-op capabilities
   and the desktop shell fills with real ones. This is what keeps the Tauri escape
   hatch in §0.1 real rather than aspirational.
4. **Electron exists for exactly three things** the browser cannot do: global
   hotkeys while unfocused, tray/background residency, and arbitrary screen capture.
   Everything else it does is because it is already there.
5. **No provider key ever leaves Convex.** Anthropic and ElevenLabs are called only
   from Convex actions. Clients get data, or a short-lived scoped token, never a key.
   `.asar` is a zip; the renderer is untrusted; `NEXT_PUBLIC_*` is public by name.
6. **Streaming is dual-path.** The originating client reads an SSE proxy from a
   Convex HTTP action (`POST /stream`) for token-level smoothness. The *same* action
   batches deltas into the DB every **250 ms or 80 tokens, whichever first**.
7. Consequence of (6): every *other* device re-renders from `useQuery` at ~4 Hz and
   that is indistinguishable from streaming at reading speed. Per-token mutations are
   forbidden — they are the single most expensive mistake available here.
8. Consequence of (6) again: **the action owns the generation, not the client.**
   Close the lid mid-answer and the answer still completes. This is the strongest
   argument for server-side generation and it is free once the batching exists.
9. **Messages mirror the Anthropic wire format** (`text` / `image` / `thinking`
   blocks). The DB row is close to the request body, so assembling a turn is mapping,
   not translating. `thinking` is in the schema from day one specifically so extended
   thinking is not a migration later (§11 Q4).
10. **Message status is a state machine**: `pending → streaming → complete | error`.
    Nothing may be left permanently `streaming`; a stalled generation is reaped.
    This is the schema-level expression of Constraint 5.
11. **Auth is Clerk, browser-delegated on desktop**: PKCE + system browser + a
    `orbit://auth` deep link. Never Clerk's UI in a `BrowserWindow` — Google blocks
    embedded webviews and it is a credential-capture surface.
12. Desktop tokens live in `safeStorage.encryptString` → `electron-store`. The
    renderer gets a *fresh JWT on request over IPC*, never the refresh token.
13. **IPC is a narrow typed surface.** `window.orbit.capture.region()`, not
    `invoke(channel, args)`. Every payload is Zod-parsed in main before it is trusted.
14. **Screenshots are a pipeline, not a feature**: capture → downscale to ≤1568 px
    long edge → WebP q82 → upload to Convex storage → user message with an `image`
    block → immediate dispatch. Never touches disk.
15. **STT is push-to-talk first** (record locally → upload → Scribe v2 batch in an
    action). Realtime WebSocket dictation is P6 and needs only a server-minted
    single-use token, so it does not violate (5).
16. **Skills are markdown with validated frontmatter**, stored in Convex, therefore
    synced across machines for free. Bodies go into a `cache_control: ephemeral`
    system block so re-sending them each turn costs ~nothing.
17. **Prompt assembly has a fixed order** (§6.4): cached persona block, cached skills
    block, uncached memories block, then optional summary pair, then recent turns.
    Cache-stable content must never be interleaved with volatile content.
18. **Memory is two unrelated things**: in-thread summarisation above a token
    threshold, and cross-thread `memories` retrieved by vector search. Conflating them
    is how you get an assistant that forgets and hallucinates simultaneously.
19. **Cost control is architecture, not a setting**: prompt caching, Haiku for
    titles/classification, Sonnet default, image downscaling. All of it must exist by
    the time real traffic does.
20. **Every async surface ships three states.** Loading, error (with a retry that
    works), empty (with an action). A spinner with no timeout is a defect, not a
    placeholder.

---

## 2. Directory tree

Four packages.

`packages/ui` **is** the shared package: every shadcn/ui component, every layout, and
the theme live there and are consumed identically by both shells. There is exactly one
`components.json` at the repo root pointing the shadcn CLI at `packages/ui` — shadcn
copies source rather than shipping a dependency, so a second `components.json` is how a
monorepo ends up with two `Button`s that quietly drift apart.

Identical appearance needs more than shared components: the Tailwind preset and the CSS
custom properties must be shared too, or the same `<Button>` renders with different radii
per shell. Hence `theme/tokens.css` + `theme/tailwind-preset.ts` in `packages/ui`, and a
three-line `tailwind.config.ts` in each app that extends the preset and adds nothing.

What I am deliberately **not** creating is a separate `packages/shared` for the *IPC
contract*. That is non-UI code with one consumer boundary — `apps/desktop`'s
main/preload/renderer — so it stays at `apps/desktop/src/shared/ipc.ts`. The model-id
union likewise belongs next to the Convex validators that define it.

```
orbit/
├── package.json                    # pnpm workspace root, scripts delegate to turbo
├── components.json                 # shadcn CLI → packages/ui. The only one in the repo.
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json              # strict: true, noUncheckedIndexedAccess: true
├── .env.example                    # names only, never values
├── .gitignore
├── PRD.md
├── PLAN.md
│
├── packages/
│   ├── backend/                    # the Convex deployment, as a workspace package
│   │   ├── package.json            # exports ./convex/_generated/api
│   │   ├── convex/
│   │   │   ├── schema.ts
│   │   │   ├── auth.config.ts
│   │   │   ├── http.ts             # router: /clerk-webhook /stream /upload /tts
│   │   │   ├── users.ts            # queries + mutations
│   │   │   ├── threads.ts
│   │   │   ├── messages.ts
│   │   │   ├── skills.ts
│   │   │   ├── memories.ts
│   │   │   ├── devices.ts
│   │   │   ├── model/
│   │   │   │   ├── ids.ts          # modelId union + pricing table (single source)
│   │   │   │   ├── assemble.ts     # §6.4 prompt assembly, pure + unit-testable
│   │   │   │   └── cost.ts         # usage → USD
│   │   │   ├── actions/
│   │   │   │   ├── ask.ts          # Anthropic non-stream + orchestration
│   │   │   │   ├── stream.ts       # SSE proxy + 250ms/80tok batcher
│   │   │   │   ├── transcribe.ts   # Scribe v2 batch
│   │   │   │   ├── speak.ts        # Flash v2.5 stream proxy
│   │   │   │   ├── title.ts        # Haiku thread titling
│   │   │   │   ├── classify.ts     # Haiku skill auto-activation
│   │   │   │   └── summarize.ts    # thread collapse
│   │   │   ├── lib/
│   │   │   │   ├── batcher.ts      # the 250ms/80tok flush primitive
│   │   │   │   ├── anthropic.ts    # SDK client + typed SSE event parsing
│   │   │   │   ├── elevenlabs.ts
│   │   │   │   ├── frontmatter.ts  # gray-matter + Zod skill schema
│   │   │   │   └── identity.ts     # ctx.auth → users row, or throw
│   │   │   ├── crons.ts            # stale-stream reaper, blob lifecycle
│   │   │   └── _generated/
│   │   └── convex.json
│   │
│   └── ui/                         # shell-agnostic React
│       ├── package.json            # exports ./* — no barrel index
│       ├── src/
│       │   ├── components/ui/     # shadcn primitives — CLI writes here, both shells read
│       │   ├── theme/
│       │   │   ├── tokens.css      # CSS custom properties, light + dark
│       │   │   └── tailwind-preset.ts
│       │   ├── platform/
│       │   │   ├── context.tsx     # PlatformCapabilities provider
│       │   │   └── types.ts        # capture/hotkeys/tray/mic — all optional
│       │   ├── chat/
│       │   │   ├── thread-view.tsx
│       │   │   ├── message-list.tsx
│       │   │   ├── message.tsx
│       │   │   ├── markdown.tsx    # Shiki
│       │   │   ├── composer.tsx
│       │   │   ├── model-picker.tsx
│       │   │   └── skill-chips.tsx
│       │   ├── sidebar/
│       │   │   ├── sidebar.tsx
│       │   │   ├── thread-list.tsx  # Today / Yesterday / … grouping
│       │   │   └── search-field.tsx
│       │   ├── palette/command-palette.tsx
│       │   ├── settings/
│       │   ├── state/               # loading / error / empty primitives
│       │   │   ├── async-boundary.tsx
│       │   │   ├── empty.tsx
│       │   │   └── error-state.tsx
│       │   ├── hooks/
│       │   └── lib/
│       └── tailwind.config.ts
│
└── apps/
    ├── web/                        # Next.js 15 App Router → Vercel
    │   ├── app/
    │   │   ├── layout.tsx
    │   │   ├── providers.tsx       # ConvexProviderWithClerk
    │   │   ├── (chat)/page.tsx
    │   │   ├── (chat)/t/[threadId]/page.tsx
    │   │   ├── sign-in/[[...rest]]/page.tsx
    │   │   └── desktop-auth/page.tsx   # §6.3 step 3 — the PKCE hand-off
    │   ├── public/manifest.webmanifest
    │   └── next.config.ts
    │
    └── desktop/                    # electron-vite
        ├── electron.vite.config.ts
        ├── electron-builder.yml
        ├── src/
        │   ├── shared/
        │   │   └── ipc.ts          # Zod schemas + inferred types. ONE file.
        │   │                       # Imported by main AND preload AND renderer.
        │   ├── main/
        │   │   ├── index.ts
        │   │   ├── windows/{main,overlay,hud,quick-ask}.ts
        │   │   ├── hotkeys.ts      # register + verify return value + conflicts
        │   │   ├── capture/{full,window,region,downscale}.ts
        │   │   ├── auth/{pkce,deeplink,token-store}.ts
        │   │   ├── tray.ts
        │   │   ├── device.ts       # stable uuid + heartbeat
        │   │   ├── updater.ts
        │   │   └── ipc/            # one handler per channel, all Zod-guarded
        │   ├── preload/
        │   │   └── index.ts        # contextBridge.exposeInMainWorld('orbit', …)
        │   └── renderer/
        │       ├── index.html
        │       └── src/{main.tsx,app.tsx,platform.ts,convex-auth.ts}
        └── resources/
```

---

## 3. Build order

Numbered, atomic, each independently verifiable. One conventional commit per item.
`✓` lines are the verification — if it cannot be checked, the task is not finished.

### P0 — Skeleton (PRD §9 P0)

1. **Workspace root.** pnpm workspace, Turborepo, `tsconfig.base.json` with
   `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. ESLint flat
   config banning `any`, `!` non-null, `@ts-ignore`.
   ✓ `pnpm -w typecheck` and `pnpm -w lint` pass on an empty repo.
2. **`packages/backend` + Convex dev deployment.** `convex.json`, empty schema, one
   trivial query.
   ✓ `npx convex dev` connects; the trivial query runs from the dashboard.
3. **Full schema from §4** + `model/ids.ts` as the single source of the model union.
   ✓ Schema pushes with zero validator errors; dashboard shows all six tables.
4. **Clerk application + `auth.config.ts` + `/clerk-webhook` HTTP action** (Svix
   signature verified) upserting `users` with default preferences.
   ✓ A real sign-up in the Clerk dashboard creates exactly one `users` row.
5. **`apps/web` skeleton**: Next 15, Tailwind wired to `packages/ui` theme tokens,
   `ConvexProviderWithClerk`, sign-in route, protected chat route.
   ✓ Sign in in a browser; a `users` row is readable via an authed query.
6. **Threads + messages CRUD**: `createThread`, `listThreads`, `appendUserMessage`,
   `listMessages`, all identity-scoped through `lib/identity.ts`.
   ✓ Unauthenticated calls throw; cross-user id access throws.
7. **`packages/ui` first components**: theme tokens, `AsyncBoundary`, `EmptyState`,
   `ErrorState`, `MessageList`, `Composer`. Loading/error/empty exist *before* the
   happy path, so they cannot be "added later".
   ✓ Storybook-less visual check: force each of the three states via props.
8. **`lib/batcher.ts` — the 250 ms / 80-token flusher, pure and unit-tested.**
   Built standalone and first, because Constraint 3 is easiest to violate by accident
   under deadline pressure.
   ✓ Unit test: 500 synthetic tokens → assert flush count, boundary at exactly 80,
   assert a 250 ms idle tail flushes, assert final flush on stop.
9. **`POST /stream` HTTP action**: Anthropic SSE in, SSE out to caller, batcher →
   `patchAssistantMessage` in parallel. Terminal states write usage + cost + `complete`.
   ✓ Two browser tabs: one streams token-by-token, the other steps at ~4 Hz.
10. **Error + stop paths.** `Esc` aborts and persists partial text as `complete` with
    a truncation marker; a thrown provider error writes `status: "error"` with a
    human-readable reason and a working retry. Cron reaps rows `streaming` > 5 min.
    ✓ Kill the action mid-generation: the row lands `error`, never stuck `streaming`.
11. **Thread titling** via Haiku after message #1; **model picker** with per-thread
    default + per-message override.
    ✓ Switching model mid-thread replays full history (F2 AC1).
12. **Sidebar**: grouped thread list, search index on titles.
    ✓ Thread created in tab A appears in tab B's sidebar without a refresh (F9 AC2).

**P0 done when:** two browsers, two accounts of the same user, live sync visible.

### P1 — Desktop shell (§9 P1)

13. `apps/desktop` via electron-vite. `contextIsolation: true`,
    `nodeIntegration: false`, `sandbox: true`, strict CSP, `will-navigate` and
    `setWindowOpenHandler` denying everything off-origin.
    ✓ Renderer `require` is undefined; navigation to an external URL is blocked.
14. **`src/shared/ipc.ts`** — Zod schema per channel, types inferred from schemas.
    ✓ Adding a channel without a schema fails typecheck by construction.
15. **Preload**: explicit named methods on `window.orbit`. Main-side handlers parse
    with Zod and reject on failure.
    ✓ A hand-crafted malformed payload from devtools is rejected, main does not crash.
16. **PKCE deep-link auth** (§6.3 steps 1–6) + `/desktop-auth` route in `apps/web` +
    the code-exchange HTTP action. `safeStorage` token store.
    ✓ Sign in from a cold desktop app via the system browser; token survives restart;
    `electron-store` on disk contains no readable token.
17. **`ConvexProviderWithAuth`** whose `fetchAccessToken` round-trips to main.
    ✓ Desktop renders the same live thread list as the browser.
18. **Tray, launch-at-login, single-instance lock, hide-on-close.**
    ✓ Close window → process alive in tray; second launch focuses instead of forking.
18b. **Hotkey layer is config-driven from the first line.** `hotkeys.ts` resolves its
    keymap from `users.preferences.hotkeys` with the §6.1 defaults as fallback, and
    re-registers atomically (`unregisterAll` → register) whenever that query changes.
    Every `register()` return value is checked; a failed bind surfaces as a named
    conflict, never a silently dead key. Built now, with one call site, rather than
    retrofitted onto eight in P5.
    ✓ Edit `preferences.hotkeys` directly in the Convex dashboard → the new binding is
    live on the desktop app within one reactive tick, no restart.
    ✓ Bind two actions to the same accelerator → the second reports a conflict and the
    first keeps working.
    ✓ A keymap that fails to register entirely falls back to defaults rather than
    leaving the app with no working hotkeys.
19. **`packages/ui` extraction is complete** — nothing UI-side imports electron, and no
    app renders a styled primitive of its own.
    ✓ `grep -r "electron" packages/ui/src` returns nothing.
    ✓ Web and desktop screenshots of the same thread are pixel-identical at equal width.
20. **Device registration + 60 s heartbeat.**
    ✓ Both machines listed in `devices` with live `lastSeenAt`.

### P2 — Capture (§9 P2)

21. Full-screen capture of the display under the cursor (zero interaction).
22. Downscale (long edge ≤1568) + WebP q82 encode + upload, in memory only.
    ✓ Hotkey → uploaded ≤1.2 s for 2560×1440 (F4 AC2); nothing written to disk.
23. Region overlay: transparent, always-on-top, all displays, drag + arrow-nudge +
    `↵`/`Esc`.
    ✓ Pixel-accurate on Retina and on a mixed-DPI two-monitor setup (F4 AC1).
24. Window-picker overlay, keyboard-driven from `desktopCapturer.getSources`.
25. macOS permission onboarding: `systemPreferences.getMediaAccessStatus`, deep-link
    to the Screen Recording pane, explain the restart.
    ✓ Verified on a *fresh* macOS user account, not the dev account.
26. Image message + auto-answer system prompt (F5), `⌥`-held = capture-only.
    ✓ A photographed maths exercise returns a worked solution; a Romanian test
    question is answered in Romanian.

### P3 — Voice (§9 P3)

27. Push-to-talk hold detection (≥400 ms) with silent cancel below threshold.
28. Renderer capture → WebM/Opus → upload; always-on-top HUD with live waveform,
    elapsed time, and an unmissable mic-live indicator (§6.5).
29. `transcribe` action → Scribe v2 batch, `no_verbatim`, keyterm list, `auto`
    language. Store the raw clip so any transcript can be re-run later.
    ✓ ≤1.5 s for a 15 s utterance; RO+EN code-switch transcribes with diacritics.
30. Insert-at-caret vs dictate-and-send (`⌥⇧Space`), working with the app hidden.
31. TTS: `speak` HTTP action proxying Flash v2.5, streaming playback, code blocks
    skipped, keyboard transport. Audition 5 voices on Romanian, pin the winner.
    ✓ Audio starts <800 ms.

### P4 — Skills + memory (§9 P4)

32. Frontmatter Zod schema + `gray-matter` parse with **line-level** error reporting.
    ✓ An invalid file names the offending line, never fails silently (F8 AC1).
33. Upload/version/revert; `/slug` manual activation with removable chips.
34. Skills into a `cache_control: ephemeral` system block; verify `cacheReadTokens`
    is non-zero on turn 2 of a thread.
35. `@convex-dev/rag` over skill descriptions, namespaced `user:{userId}`; Haiku
    classifier sees descriptions only, request carries only the selected bodies.
36. Thread summarisation above 120k input tokens.
    ✓ A 200-message thread answers in one turn (F3 AC1).
37. `memories` + `/remember` + inline model proposals accepted only by explicit
    `⌥↵`; viewable and deletable in Settings.
    ✓ Nothing reaches long-term memory without a confirmation keystroke (F3 AC2).

### P5 — Polish + ship (§9 P5)

38. Quick Ask overlay (tap vs hold disambiguation on the same accelerator).
39. `⌘K` palette: fuzzy threads + commands.
40. **Settings → Hotkeys page.** Only the editing surface; the registration layer has
    been config-driven since 18b. Record-a-keystroke capture per action, live conflict
    warnings (against other Orbit actions and against known OS bindings), per-action
    "reset to default" and a global reset, plus the first-run offer to take over or
    remap `⌘⇧2/3/4`. Loading, error, and empty states like every other async surface.
    ✓ Rebind capture-region on Laptop 1; Laptop 2 picks up the new binding without a
    restart (keymap lives in Convex, so it syncs like skills do).
    ✓ Save an OS-reserved combination → rejected at save time with the reason, not
    accepted and then silently dead.
    ✓ "Reset all" restores §6.1 defaults and re-registers atomically.
41. Pause-assistant toggle + per-thread incognito.
42. Mobile PWA layout: sheet sidebar, safe-area composer, no breakage at 375 px.
43. Sentry (main + renderer + Convex) and PostHog EU.
44. Code signing, notarisation, `electron-updater`, GitHub Releases.
45. Memory pass: destroy the renderer after 5 min hidden; measure idle RSS.

---

## 4. Assumptions the PRD does not settle

1. **macOS-only for v1.** *(Decided 2026-08-23.)* Windows/Linux accelerators stay in
   the default keymap table as data, but no Windows/Linux capture path, packaging
   target, or permission flow is built or tested in v1. (§11 Q1 — answered.)
2. **Single-user, your API keys in Convex env.** No BYO-key path, no billing. The
   schema stays multi-tenant so this is reversible. (§11 Q3.)
3. **Extended thinking ships as a toggle in P1**, rendered collapsed. The `thinking`
   block is already in the schema; adding the toggle later is cheap, migrating the
   schema later is not. (§11 Q4 — I am defaulting to yes.)
4. **`memories` table is mine to design** — the PRD names it in §F3 but does not give
   a schema. I will add it in task 3 rather than migrate in P4.
5. **Convex lives in `packages/backend`**, not the repo root, so both shells import
   one generated, typed API.
5b. **Every visual component is in `packages/ui`, including shadcn primitives**, with a
   single root `components.json`. `apps/web` and `apps/desktop` contain layout shells and
   data containers only — if a component has a colour, a radius, or a spacing value in it,
   it does not live in an app.
6. **`packages/ui` never imports `convex/react` hooks directly** — it takes data and
   callbacks as props, with thin `apps/*` containers doing the `useQuery`. Keeps the
   UI testable and the shells honest.
7. **`POST /stream` is authenticated by the Clerk JWT in the `Authorization` header**,
   verified inside the HTTP action.
8. **Cost is computed server-side from a pricing table in `model/cost.ts`.** Prices
   change; the table is one file and one commit.
9. **Shiki runs in the renderer** with a fixed, small language set — not the full
   grammar bundle, which is megabytes.
10. **No test framework beyond Vitest**, and tests only where logic can silently be
    wrong: the batcher, prompt assembly, cost maths, frontmatter parsing. Not
    component snapshots.
11. **Region-capture overlay is one window spanning the union of all displays**, not
    one window per display — simpler focus and keyboard handling.
12. **Audio is WebM/Opus from `MediaRecorder`**; the `AudioWorklet` + 16 kHz PCM path
    is only built if P6 Realtime happens, since batch Scribe accepts WebM.

---

## 5. Questions whose answers change the design

1. **Windows/Linux in v1, or macOS-only?** Not a preference question — it decides
   whether the capture layer is written against one compositor or three, and whether
   P2 is one week or two. (§11 Q1)
2. **Ever a product?** If yes, per-user API keys and billing must land in P0's schema,
   not be retrofitted. The blast radius is the entire actions layer. (§11 Q2, Q3)
3. **[STILL OPEN — building to the PRD spec meanwhile] Is `⌥Space` tap-vs-hold
   acceptable?** Overloading one accelerator for two actions
   costs a 400 ms delay before Quick Ask can open. Two separate keys would be snappier.
   If you want zero perceptible delay, this needs deciding now — it shapes the hotkey
   module.
4. **Thread summarisation: lossy or reversible?** Do you want the collapsed messages
   still visible in the UI (kept in DB, just not sent), or actually gone? "Kept but
   not sent" is what I will build absent an answer, and it changes the message query.
5. **Do you want a local echo of the streaming text, or DB-only?** The dual path in
   §3.2 means the originating client can render either the SSE stream *or* the batched
   DB rows. Rendering both risks flicker. My default: SSE for the originator, DB for
   everyone else, with a documented handoff at `message_stop`. Confirm.
6. **Screenshot retention**: §10 says purge blobs >180 days. Is that acceptable, or do
   you want indefinite retention? Affects the cron and the storage bill only.
7. ~~Per-user or per-device keymap?~~ **Answered 2026-08-23: single shared keymap.**
   One `preferences.hotkeys` record; rebinding on either laptop rebinds both. No
   `devices.hotkeyOverrides` field.
8. **Which Convex plan/deployment topology** — one dev + one prod deployment, or a
   single deployment for a personal build? Affects env-var handling and CI.

---

## 6. What I am deliberately not building

- No abstraction over Anthropic/ElevenLabs. One provider each, hand-rolled, per §2.
- No state manager. Convex reactive queries are the store.
- No component library beyond shadcn/ui primitives copied in as needed.
- No `packages/shared` for the IPC contract. One consumer boundary is not a package.
  (Shared *components* are a package — that is `packages/ui`.)
- No offline cache. It would contradict §F10's invariant.

