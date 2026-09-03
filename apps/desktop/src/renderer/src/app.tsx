import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { useEffect, useState } from "react";
import type { Id } from "@orbit/backend/dataModel";
import { AppShell, Button, Spinner } from "@orbit/ui";
import { useDesktopAuth } from "./convex-auth";
import { Providers } from "./providers";

function Shell() {
  const { status } = useDesktopAuth();
  const [threadId, setThreadId] = useState<Id<"threads"> | null>(null);

  // Tell main the event listeners exist; queued hotkey results flush now.
  useEffect(() => {
    const offNavigate = window.orbit.app.onNavigate(({ threadId: id }) => setThreadId(id as Id<"threads">));
    const offFullscreen = window.orbit.app.onFullscreen(({ fullscreen }) => {
      document.documentElement.toggleAttribute("data-fullscreen", fullscreen);
    });
    return () => {
      offNavigate();
      offFullscreen();
    };
  }, []);

  return (
    <>
      <AuthLoading>
        <div className="bg-canvas flex h-dvh items-center justify-center">
          <Spinner className="text-fg-subtle" />
        </div>
      </AuthLoading>

      <Unauthenticated>
        <div className="bg-canvas flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
          <h1 className="text-fg text-2xl font-semibold tracking-tight">Orbit</h1>
          <p className="text-fg-muted max-w-sm text-sm">
            Sign in continues in your browser, then hands back to this window.
          </p>
          <Button
            variant="primary"
            disabled={status?.state === "signingIn"}
            onClick={() => void window.orbit.auth.signIn()}
          >
            {status?.state === "signingIn" ? "Waiting for browser…" : "Sign in"}
          </Button>
          {status?.error !== null && status?.error !== undefined ? (
            <p className="text-danger text-sm">{status.error}</p>
          ) : null}
        </div>
      </Unauthenticated>

      <Authenticated>
        <AppShell threadId={threadId} onNavigate={setThreadId} />
        <Ready />
      </Authenticated>
    </>
  );
}

/**
 * Rendered *after* AppShell inside <Authenticated>, so its effect runs once
 * AppShell's hotkey/dictation/capture listeners exist. Main queues results
 * until this fires; signalling any earlier drops the first hotkey after a
 * cold start or the idle teardown.
 */
function Ready() {
  useEffect(() => {
    void window.orbit.app.ready();
  }, []);
  return null;
}

export function App() {
  return (
    <Providers>
      <Shell />
    </Providers>
  );
}
