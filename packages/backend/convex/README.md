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

## What is not verified yet

- An end-to-end `ask` against the real Anthropic API. Needs a live
  `ANTHROPIC_API_KEY` and a Clerk-signed JWT; the DB half of the dual path is
  verified, the provider half is not.
- `transcribe`, `mintScribeToken`, and `speak` against real ElevenLabs endpoints.
- Rate limiter behaviour under load. The component is wired and typechecks;
  no runtime trip has been observed.
