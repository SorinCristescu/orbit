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
    void window.orbit.app.ready();
    return window.orbit.app.onNavigate(({ threadId: id }) => setThreadId(id as Id<"threads">));
  }, []);

  return (
    <>
      <div className="titlebar-drag fixed inset-x-0 top-0 z-50 h-7" />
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
      </Authenticated>
    </>
  );
}

export function App() {
  return (
    <Providers>
      <Shell />
    </Providers>
  );
}
