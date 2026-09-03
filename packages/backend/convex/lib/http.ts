import { httpAction, env, type ActionCtx } from "../_generated/server.js";

export function sseHeaders(): HeadersInit {
  return {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    // Proxies that buffer would defeat the whole point of streaming.
    "X-Accel-Buffering": "no",
  };
}

export function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ code, message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Browsers (the Next app, the Electron renderer) call these routes cross-origin
 * with an Authorization header, so every one needs a preflight answer and the
 * allow headers on its real response. Convex adds none of this by itself.
 * Origins come from ALLOWED_ORIGINS (comma-separated) plus the dev defaults.
 */
export function allowedOrigins(env: string | undefined): ReadonlySet<string> {
  const defaults = ["http://localhost:3000", "http://localhost:5173"];
  const extra = (env ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  return new Set([...defaults, ...extra]);
}

export function corsHeaders(origin: string | null, allowed: ReadonlySet<string>): Record<string, string> {
  if (origin === null || !allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/** An httpAction that answers with CORS headers for allowed browser origins. */
export function browserAction(fn: (ctx: ActionCtx, request: Request) => Promise<Response>) {
  const origins = allowedOrigins(env.ALLOWED_ORIGINS);
  return httpAction(async (ctx, request) =>
    withCors(await fn(ctx, request), corsHeaders(request.headers.get("Origin"), origins)),
  );
}

/** The OPTIONS half of a browser-facing route. */
export const preflight = httpAction(async (_ctx, request) => {
  const headers = corsHeaders(request.headers.get("Origin"), allowedOrigins(env.ALLOWED_ORIGINS));
  return new Response(null, { status: Object.keys(headers).length > 0 ? 204 : 403, headers });
});

export function withCors(response: Response, headers: Record<string, string>): Response {
  if (Object.keys(headers).length === 0) return response;
  const merged = new Headers(response.headers);
  for (const [k, v] of Object.entries(headers)) merged.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}
