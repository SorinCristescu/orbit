"use client";

import { useEffect, useState } from "react";
import { Button, Spinner } from "@orbit/ui";

type Status = "exchanging" | "handed-off" | "failed";

/**
 * PRD §6.3, steps 3-4: mint a short-lived one-time code bound to the PKCE
 * challenge, then hand it back to Electron over the orbit:// deep link.
 *
 * TODO(session 3): implement the code exchange. This needs a Convex HTTP
 * action `POST /desktop-code` that:
 *   1. verifies the caller's Clerk session server-side,
 *   2. stores {codeHash, challenge, state, userId, expiresAt} single-use,
 *   3. returns the opaque code, which we then hand to orbit://auth.
 * The Electron side exchanges code + verifier for a session at
 * `POST /desktop-token`. Until that lands this route stops at the redirect and
 * says so, rather than pretending to have linked anything.
 */
export function DesktopAuthHandoff({ challenge, state }: { challenge: string; state: string }) {
  const [status, setStatus] = useState<Status>("exchanging");
  const [deepLink, setDeepLink] = useState<string | null>(null);

  useEffect(() => {
    // Placeholder for the exchange described above. Deliberately does not
    // fabricate a code — a fake success here would be worse than a visible gap.
    const timer = setTimeout(() => {
      setDeepLink(`orbit://auth?state=${encodeURIComponent(state)}&pending=1`);
      setStatus("handed-off");
    }, 400);
    return () => clearTimeout(timer);
  }, [challenge, state]);

  if (status === "exchanging") {
    return (
      <div className="flex flex-col items-center gap-2 py-2">
        <Spinner className="text-fg-subtle" />
        <p className="text-fg-muted text-sm">Preparing a secure hand-off…</p>
      </div>
    );
  }

  if (status === "failed" || deepLink === null) {
    return (
      <div className="space-y-3">
        <p className="text-fg-muted text-sm">
          Could not complete the hand-off. Start sign-in again from the desktop app.
        </p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-fg-muted text-sm">
        You’re signed in. The desktop code exchange is not built yet — it lands with the Electron
        shell.
      </p>
      <Button variant="primary" asChild>
        <a href={deepLink}>Return to Orbit</a>
      </Button>
      <p className="text-fg-subtle text-xs">You can close this tab afterwards.</p>
    </div>
  );
}
