import { app, safeStorage, shell } from "electron";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import type { AuthStatus } from "@shared/ipc";

/**
 * PRD §6.3, steps 1–6. Main owns the whole flow; the renderer only ever sees
 * an `AuthStatus` and short-lived JWTs (task 16/17). The refresh token is
 * written to disk exclusively through `safeStorage`, so the file on disk is
 * an opaque blob bound to this OS user's keychain.
 */

const SITE_URL = import.meta.env.MAIN_VITE_CONVEX_SITE_URL;
const WEB_URL = import.meta.env.MAIN_VITE_WEB_URL;
const TOKEN_FILE = join(app.getPath("userData"), "auth.bin");
/** Refresh this long before the JWT's `exp` so a request never races expiry. */
const JWT_SKEW_MS = 30_000;

type Pending = { readonly verifier: string; readonly state: string };
type Jwt = { readonly value: string; readonly expiresAt: number };

let status: AuthStatus = { state: "signedOut", error: null };
let refreshToken: string | null = null;
let jwt: Jwt | null = null;
let pending: Pending | null = null;
let inflight: Promise<string | null> | null = null;
const listeners = new Set<(s: AuthStatus) => void>();

function setStatus(next: AuthStatus): void {
  status = next;
  for (const cb of listeners) cb(next);
}

export function getStatus(): AuthStatus {
  return status;
}

export function onStatusChange(cb: (s: AuthStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const b64url = (buf: Buffer): string => buf.toString("base64url");
const sha256 = (s: string): Buffer => createHash("sha256").update(s).digest();

async function post<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const res = await fetch(`${SITE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, data: (await res.json()) as T };
}

async function persist(token: string | null): Promise<void> {
  refreshToken = token;
  if (token === null) {
    await rm(TOKEN_FILE, { force: true });
    return;
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("OS keychain encryption unavailable; refusing to store the session in plain text.");
  }
  await mkdir(app.getPath("userData"), { recursive: true });
  await writeFile(TOKEN_FILE, safeStorage.encryptString(token));
}

/** Called once at startup: an existing session survives restarts (task 16 ✓). */
export async function load(): Promise<void> {
  try {
    const blob = await readFile(TOKEN_FILE);
    refreshToken = safeStorage.decryptString(blob);
    setStatus({ state: "signedIn", error: null });
  } catch {
    refreshToken = null;
  }
}

/**
 * Dev only: the Electron dev binary does not own the orbit:// scheme on macOS,
 * so the web hand-off posts the code to a loopback listener instead — the
 * RFC 8252 §7.3 pattern. A packaged build never starts this.
 */
function devLoopback(): Promise<string | null> {
  if (app.isPackaged) return Promise.resolve(null);
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "text/plain");
      if (url.pathname !== "/auth") {
        res.writeHead(404).end();
        return;
      }
      res.end("Signed in. You can close this tab and return to Orbit.");
      void handleCallback(url);
      server.close();
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(typeof addr === "object" && addr !== null ? `http://127.0.0.1:${addr.port}/auth` : null);
    });
  });
}

export async function signIn(): Promise<void> {
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(16));
  pending = { verifier, state };
  setStatus({ state: "signingIn", error: null });

  const url = new URL("/desktop-auth", WEB_URL);
  url.searchParams.set("challenge", b64url(sha256(verifier)));
  url.searchParams.set("state", state);
  const redirect = await devLoopback();
  if (redirect !== null) url.searchParams.set("redirect", redirect);
  await shell.openExternal(url.toString());
}

/** Step 4: `orbit://auth?code=…&state=…` (or the dev loopback equivalent). */
export async function handleCallback(url: URL): Promise<void> {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (pending === null || code === null || state !== pending.state) {
    setStatus({ state: "signedOut", error: "Sign-in link did not match this app session." });
    return;
  }
  const { verifier } = pending;
  pending = null;

  const result = await post<{ refreshToken: string; jwt: string }>("/desktop-token", { code, verifier });
  if (!result.ok) {
    setStatus({ state: "signedOut", error: `Token exchange failed (${result.status}).` });
    return;
  }
  await persist(result.data.refreshToken);
  jwt = { value: result.data.jwt, expiresAt: jwtExpiry(result.data.jwt) };
  setStatus({ state: "signedIn", error: null });
}

function jwtExpiry(token: string): number {
  const payload = token.split(".")[1];
  if (payload === undefined) return 0;
  const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
  const exp = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "exp") : undefined;
  return typeof exp === "number" ? exp * 1000 : 0;
}

/** Step 5: a fresh JWT for Convex. Coalesces concurrent callers into one refresh. */
export function getToken(forceRefresh: boolean): Promise<string | null> {
  if (refreshToken === null) return Promise.resolve(null);
  if (!forceRefresh && jwt !== null && jwt.expiresAt - JWT_SKEW_MS > Date.now()) {
    return Promise.resolve(jwt.value);
  }
  inflight ??= (async () => {
    try {
      const result = await post<{ jwt: string }>("/desktop-refresh", { refreshToken });
      if (!result.ok) {
        if (result.status === 401) {
          // The session was revoked elsewhere; do not keep a dead token around.
          await persist(null);
          jwt = null;
          setStatus({ state: "signedOut", error: "Your session ended. Sign in again." });
        }
        return null;
      }
      jwt = { value: result.data.jwt, expiresAt: jwtExpiry(result.data.jwt) };
      return jwt.value;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Step 6. Best-effort server revoke; local state is cleared regardless. */
export async function signOut(): Promise<void> {
  const token = refreshToken;
  jwt = null;
  await persist(null);
  setStatus({ state: "signedOut", error: null });
  if (token !== null) await post("/desktop-signout", { refreshToken: token }).catch(() => undefined);
}
