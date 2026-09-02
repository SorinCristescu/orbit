import * as Sentry from "@sentry/electron/renderer";
import posthog from "posthog-js";

/** PLAN task 43: Sentry + PostHog EU, both no-ops until their env vars exist. */
export function startTelemetry(): void {
  if (import.meta.env.VITE_SENTRY_DSN) {
    Sentry.init({ tracesSampleRate: 0 });
  }
  const project = import.meta.env.VITE_POSTHOG_PROJECT;
  if (project) {
    posthog.init(project, {
      api_host: "https://eu.i.posthog.com",
      person_profiles: "identified_only",
      capture_pageview: false,
      autocapture: false,
    });
  }
}
