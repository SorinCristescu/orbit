# Deploying Orbit

Three things ship, in this order, because each one needs the URL of the one
before it: **Convex → web app → desktop app.**

Doing them out of order is the most common way to waste an hour here: the
desktop build inlines its URLs at compile time, so a desktop app built before
the web app exists points at nothing and cannot be fixed without rebuilding.

---

## 1. Convex (production)

A production deployment already exists alongside the development one. It needs
its own secrets — environment variables are per-deployment and nothing is
copied from dev.

```sh
cd packages/backend
npx convex deploy                       # pushes schema + functions to prod
```

Then set each secret **against prod**, one at a time:

```sh
npx convex env set --prod ANTHROPIC_API_KEY        <key>
npx convex env set --prod ELEVENLABS_API_KEY       <key>
npx convex env set --prod VOYAGE_API_KEY           <key>
npx convex env set --prod CLERK_SECRET_KEY         <key>
npx convex env set --prod CLERK_WEBHOOK_SECRET     <key>
npx convex env set --prod CLERK_JWT_ISSUER_DOMAIN  https://<your-clerk-domain>
npx convex env set --prod ELEVENLABS_DEFAULT_VOICE_ID <voice id>
```

`ALLOWED_ORIGINS` comes later, once the web app has a domain — it is what lets
the browser call Convex directly for streaming, text-to-speech and uploads.
Without it every one of those fails on CORS while everything else looks fine.

`npx convex deploy` prints the deployment URL. The **site** URL is the same host
with `.convex.site` instead of `.convex.cloud`; both are needed below.

## 2. Clerk

The keys in use today are `sk_test_` / `pk_test_`, a development instance. It
works, and it labels itself as development in the sign-in UI.

For a real deployment, create a **production instance** in the Clerk dashboard,
point it at the web app's domain, and take three values from it: the
publishable key, the secret key, and the JWT issuer domain. A Convex JWT
template must exist on that instance — the same one the dev instance uses.

## 3. Web app

Any Next.js host works; Vercel needs no configuration file for this app.

```sh
# from the repo root, once
npx vercel link
npx vercel --prod
```

Set these in the host's environment settings, not in a file:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | from step 1 (`.convex.cloud`) |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | same host, `.convex.site` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | from step 2 |
| `CLERK_SECRET_KEY` | from step 2 |

Then close the loop, or the browser cannot reach Convex:

```sh
npx convex env set --prod ALLOWED_ORIGINS https://<your-web-domain>
```

Sign in on the deployed site before going further. If that works, the desktop
app's login will too — it borrows the same flow.

## 4. Desktop app, unsigned

Fill `apps/desktop/.env.local` from `.env.example` **before building**: Vite
inlines these at compile time, so they cannot be changed afterwards.

```
VITE_CONVEX_URL=https://….convex.cloud
VITE_CONVEX_SITE_URL=https://….convex.site
MAIN_VITE_CONVEX_URL=https://….convex.cloud
MAIN_VITE_CONVEX_SITE_URL=https://….convex.site
MAIN_VITE_WEB_URL=https://<your-web-domain>
```

`MAIN_VITE_WEB_URL` is where sign-in opens. Left at `http://localhost:3000` the
app will send a laptop to an address that only exists on the machine that built
it.

```sh
cd apps/desktop
pnpm dist:local
```

The DMG lands in `apps/desktop/dist`, both architectures. `dist:local` disables
signing and notarisation for this build only — the committed config still
describes a signed build, so switching later is a matter of supplying
credentials, not editing anything back.

## 5. Installing on a laptop

Copy the DMG across and drag Orbit to Applications. macOS will refuse to open
it, because it is unsigned:

- **Right-click the app → Open**, then confirm. Once per install.
- Or: `xattr -dr com.apple.quarantine /Applications/Orbit.app`

Then grant, on each laptop:

- **Microphone** — prompted on first dictation.
- **Screen Recording** — cannot be prompted for. Orbit opens the right pane and
  asks for a relaunch; macOS only applies this permission on next launch, so
  the first attempt after granting will still fail. That is expected.

### What unsigned costs

macOS ties permissions to the app's **signature**, and an unsigned build gets an
ad-hoc one that changes with every rebuild. So each new version you install asks
for Microphone and Screen Recording again.

For a few personal laptops that is an annoyance. If you reinstall often, a
Developer ID certificate pays for itself on that alone, before Gatekeeper is
even considered.

---

## Later: signed, notarised, self-updating

The config is already written for it. `publish: github` and `updater.ts` are in
place, so with an Apple Developer account:

```sh
export CSC_LINK=…  CSC_KEY_PASSWORD=…
export APPLE_ID=…  APPLE_APP_SPECIFIC_PASSWORD=…  APPLE_TEAM_ID=…
export GH_TOKEN=…
pnpm --filter @orbit/desktop exec electron-builder --mac --publish always
```

Laptops then update themselves and stop asking for permissions on every build.
