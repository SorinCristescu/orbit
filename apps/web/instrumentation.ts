import * as Sentry from "@sentry/nextjs";

/** Server and edge runtimes. No DSN, no init. */
export function register(): void {
  if (!process.env.SENTRY_DSN) return;
  Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 0 });
}

export const onRequestError = Sentry.captureRequestError;
