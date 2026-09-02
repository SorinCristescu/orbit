import { app } from "electron";
import * as Sentry from "@sentry/electron/main";

/**
 * PLAN task 43. Opt-in by env: no DSN, no telemetry, no network. The renderer
 * side inits itself from @sentry/electron/renderer and forwards through IPC.
 */
export function startTelemetry(): void {
  const dsn = import.meta.env.MAIN_VITE_SENTRY_DSN;
  if (dsn === undefined || dsn === "") return;
  Sentry.init({
    dsn,
    release: `orbit-desktop@${app.getVersion()}`,
    environment: app.isPackaged ? "production" : "development",
    tracesSampleRate: 0,
  });
}
