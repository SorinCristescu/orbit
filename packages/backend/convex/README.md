# Orbit Convex backend

The whole backend. Both shells (`apps/web`, `apps/desktop`) are thin reactive
views over this deployment; nothing here has a client-side counterpart.

## Environment variables

Every one of these is a **server-only secret** and lives exclusively in the
Convex deployment (PRD §3.1). None may appear in an Electron bundle, a renderer,
a browser, or any `NEXT_PUBLIC_*` / `VITE_*` variable. They are declared in
`convex.config.ts`, so a missing one fails at **push time** rather than inside an
action at 3am.

Set them with `npx convex env set NAME value`, never by committing a file.

| Variable | Required | Used by | What it is |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | `lib/anthropic.ts` | Anthropic API key. The only place it exists. Rotate on any suspicion. |
| `ELEVENLABS_API_KEY` | yes | `elevenlabs.ts` | ElevenLabs key, for Scribe v2 (STT) and Flash v2.5 (TTS). Never sent to a client; the realtime path gets a minted single-use token instead. |
| `CLERK_WEBHOOK_SECRET` | yes | `http.ts` | Svix signing secret from the Clerk dashboard's webhook endpoint. Without verification, anyone could POST a user row into existence. |
| `CLERK_JWT_ISSUER_DOMAIN` | yes | `auth.config.ts` | Clerk Frontend API URL, e.g. `https://your-app.clerk.accounts.dev`. Copy it from the Clerk dashboard's Convex integration. |
| `ELEVENLABS_DEFAULT_VOICE_ID` | no | `lib/defaults.ts` | Voice assigned to new users. Falls back to a premade voice; PRD §5 F7 AC2 says audition five on Romanian and pin the winner here. |

## HTTP routes

| Route | Auth | Purpose |
|---|---|---|
| `POST /stream` | Clerk JWT | `anthropic.ask` — the dual path of PRD §3.2. SSE to the caller, batched writes to the DB. |
| `POST /tts` | Clerk JWT | `elevenlabs.speak` — proxies ElevenLabs audio, code blocks stripped first. |
| `POST /clerk-webhook` | Svix signature | User provisioning. The only write path into `users`. |

## The streaming contract (PRD §3.2)

`POST /stream` does two things with one generation:

1. Emits SSE frames to the caller — `start`, `delta`, `thinking`, `done`, `error` —
   so the machine being typed on renders token by token.
2. Batches the same deltas into `messages.content` every **250 ms or 80 tokens,
   whichever first** (`lib/batcher.ts`), so every other device re-renders from
   its reactive `useQuery` at ~4 Hz.

There is deliberately **no per-token mutation**. That would be thousands of
writes per answer and is called out in PRD §10 as a high-severity risk. The rule
is enforced by `DeltaBatcher` being the only thing that calls
`patchAssistantDelta`, and is covered by `lib/__tests__/batcher.test.ts`.

**Known ceiling:** a client disconnect can cancel the HTTP request. The action's
`catch`/`finally` finalizes the row and the `reap stalled generations` cron is
the backstop, so nothing is ever left permanently `streaming`. Full lid-close
resilience as described in PRD §3.2 needs the generation moved into a scheduled
internal action with the HTTP response tailing the DB — worth doing if
disconnects during long Opus answers prove to matter in practice.

## Why `fetch` and not `@anthropic-ai/sdk`

Convex's V8 runtime cannot bundle the SDK: its credential resolver statically
imports `node:fs`, and an HTTP action cannot opt into the Node runtime. So
transport is hand-rolled `fetch` in `lib/anthropic.ts`, while the SDK's **types**
are still authoritative (`import type` is erased at compile time). This also
matches PRD §2's stated reason for rejecting `@convex-dev/agent`: raw access to
`cache_control`, thinking, and image blocks.

## Model ids

`model/ids.ts` separates two things that look identical and are not:

- `ModelId` — the storage literal, exactly as pinned in PRD §4. It lives in
  every `threads.model` and `messages.model` row and is effectively permanent.
- `wireModel(id)` — what actually goes on the request.

They differ today: PRD §4 pins `claude-haiku-4-5-20251001`, but the API rejects
date-suffixed ids, so it maps to `claude-haiku-4-5`. Keeping the mapping in one
table means a vendor rename costs one line instead of a migration across every
stored row.

## Schema notes

`schema.ts` is PRD §4 verbatim plus three additions the PRD's prose requires but
its code block omits — each annotated in the file:

- `threads.summary` — PRD §5 F3(a) stores the collapse summary on the thread.
- `messages.stopReason` — PRD §5 F1 AC2 needs a truncation marker.
- `memories` — PRD §5 F3(b) and §6.4. Added now to avoid a P4 migration.

## Local development

```sh
pnpm --filter @orbit/backend dev        # npx convex dev
CONVEX_AGENT_MODE=anonymous npx convex dev   # headless / no Convex account
pnpm --filter @orbit/backend test       # pure-logic tests, no deployment needed
```

`seed.ts` holds development seeding and read-back helpers. Every export is
`internal`, so none of it is reachable from a client — only from the CLI or
dashboard, both of which already require deploy credentials.

## Verified against the real Anthropic API

| Check | Result |
|---|---|
| `claude-haiku-4-5-20251001` -> `claude-haiku-4-5` wire mapping | correct; a wrong id would 400 |
| Romanian in -> Romanian title out | `Debounce pentru input in React fara librarie` |
| Prompt cache, turn 1 | `cache_creation: 8459`, `cache_read: 0` |
| Prompt cache, turn 2 | `cache_creation: 0`, `cache_read: 8459` -> §6.4 ordering works |
| Cost effect of the cache | $0.0354 -> $0.0043, ~8x cheaper per turn |
| Cache across *different* threads | hits; the key is prefix content, not thread |
| Batching on a 1401-token answer | 32 writes, not 1401 -> 44x reduction |

Two things the live run corrected that no unit test could have:

1. **Deltas are not tokens.** A single `text_delta` carried ~140 characters
   (~35 tokens), so counting deltas made the 80-token rule fire at ~2800 tokens
   and never bind. `DeltaBatcher` now estimates tokens from characters.
2. **Effort is a cost lever, not a quality dial.** `effort: "high"` on Sonnet
   produced 1401 output tokens against the ~800 PRD §8 budgets while buying
   ~66ms of first-token latency. Effort now follows PRD §5 F2's taxonomy —
   `high` for Opus (the deliberate choice), `medium` for Sonnet (the default).

Measured first-token latency on Sonnet, relevant to PRD §5 F1 AC1 (<1.5s):
adaptive+high 1674ms, adaptive+low 1608ms, thinking disabled 1495ms. Most of
that is network RTT, so adaptive thinking stays on.

## Verified against the real ElevenLabs API

Full round trip through Orbit's own code paths, on the cloud deployment:
TTS (Flash v2.5) -> Convex storage -> STT (Scribe v2).

| Check | Result |
|---|---|
| Romanian + English code-switch, both directions | `Hai sa facem un refactor ... cu useEffect ... fisa pacientului in NeuralMed` |
| Diacritics preserved (PRD §5 F6 AC3) | `sa`, `verificam`, `fisa` all intact |
| Detected language | `ron` @ 0.956 confidence |
| Time to audio (PRD §5 F7 AC1 <800ms) | **370ms** |
| Transcript latency (PRD §5 F6 AC1 <1.5s) | **1258ms** |
| Fenced code stripped (PRD §5 F7 AC3) | `(code block skipped)`, not read out |
| Realtime single-use token | mints; only the token crosses the boundary |

**Bug this found.** `keyterms` must be sent as repeated form fields, not a JSON
array — the array form is read literally and rejected for its brackets. Since
PRD §5 F6 calls keyterms "the highest-leverage accuracy tweak available", the
original code would have failed every dictation, silently, for exactly the
users who had configured it. Probing the live endpoint established the rules
now encoded and tested in `lib/keyterms.ts`:

- one repeated `keyterms` field per term (a JSON array 400s)
- `[` or `]` anywhere in a term => 400 "Some keyword contains invalid characters"
- an empty term => 400 "Keyword cannot be empty" — and one bad term fails the
  *whole* transcription, not just that term
- spaces, commas, quotes and Romanian diacritics are all accepted

## Reasoning controls (thinking / effort)

PRD §5 F1 AC1 (<1.5s to first text) trades directly against answer quality, so
the choice is exposed to the user rather than hardcoded — the same shape as
Claude desktop's extended-thinking control.

- **Per thread**: `threads:setReasoning({ threadId, thinking?, effort? })`
- **Read for the UI**: `threads:reasoningFor({ threadId })` resolves unset
  fields to the per-model default, so the control is never blank
- **Per message**: `POST /stream` accepts `thinking` / `effort`, which override
  the thread setting for that turn only
- **Defaults** (`model/reasoning.ts`) follow PRD §5 F2's taxonomy: Opus is the
  deliberate ⌘1 "think hard" choice (`adaptive` / `high`); Sonnet is the
  everyday default and stays fast (`off` / `medium`)

`reconcile()` clamps one illegal combination the UI can otherwise express:
Anthropic rejects `thinking: disabled` at effort `xhigh` or `max` with a 400,
so that pairing is lowered to `high` instead of failing mid-answer.

Verified live: an Opus thread produced `start -> thinking -> delta -> done`
with 295 characters of thinking persisted, and the clamped combination
returned 200 rather than 400.

**On the latency numbers:** an early three-run sample suggested thinking-off
was consistently ~800ms faster on Sonnet. Later runs were far noisier and at
times inverted that ordering, so treat the gap as real but small relative to
run-to-run variance, and the absolute figures as indicative only. Making this
a user control rather than a fixed default is what actually resolves the
tension; the measurements only informed which way the default should lean.

## What is not verified yet

- `POST /stream` end to end through the HTTP layer. The generation core it
  wraps is verified above (via a temporary probe, since removed); what remains
  unproven is the auth check, SSE framing to the caller, and rate limiting.
  Needs a Clerk-signed JWT.
- Rate limiter behaviour under load. Wired and typechecking; never tripped.
- `POST /tts` with a real Clerk JWT. The unauthenticated rejection is verified
  and the ElevenLabs round trip is verified through the action's own code, but
  the authenticated HTTP path has not been exercised.

## Verified: `POST /stream` with a real Clerk JWT

Driven through `ConvexHttpClient` with a genuine Clerk session token minted by
`scripts/mint-test-jwt.mjs` — the same path `apps/web` will use.

| Check | Result |
|---|---|
| `users:current` with JWT | returns the user; Clerk -> Convex auth works |
| `threads:create`, `messages:appendUserMessage` | authenticated mutations succeed |
| `POST /stream` | 200, `text/event-stream` |
| SSE frame order | `start -> delta -> done` (and `thinking` when adaptive) |
| Usage recorded | `{inputTokens, outputTokens, cache*, costUsd}` on the row |
| Latency split | ~450ms backend setup, remainder is Anthropic TTFT |

The `start` frame arrives at ~450ms, so the UI can render the assistant bubble
and caret well before the first token — the perceived wait is the model's.

## Clerk webhook — verified on the cloud deployment

`POST https://<deployment>.convex.site/clerk-webhook`

| Case | Result |
|---|---|
| Valid svix signature, `user.created` | 200, user row created with defaults |
| Tampered signature | 400, **no row created** |
| `user.updated` | 200, name updated, still exactly 1 row |
| Unmodelled event type (`session.created`) | 204 ack, no write |

`upsertFromClerk` deliberately patches only `email`, `name` and `imageUrl`. It
never rewrites `preferences` — Clerk fires `user.updated` for something as
minor as an avatar change, and a full-document upsert would silently reset the
user's hotkeys, model default, theme and TTS voice.
