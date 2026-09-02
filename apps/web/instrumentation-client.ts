import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";

/** PLAN task 43: browser-side Sentry + PostHog EU; both inert without env. */
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  Sentry.init({ dsn: process.env.NEXT_PUBLIC_SENTRY_DSN, tracesSampleRate: 0 });
}
if (process.env.NEXT_PUBLIC_POSTHOG_PROJECT) {
  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_PROJECT, {
    api_host: "https://eu.i.posthog.com",
    person_profiles: "identified_only",
    capture_pageview: "history_change",
    autocapture: false,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
