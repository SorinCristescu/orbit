import { Authenticated, Unauthenticated } from "convex/react";
import { StrictMode, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { QuickAsk } from "@orbit/ui";
import { Providers } from "./providers";
import "./globals.css";
import { bootTheme } from "@orbit/ui";

// Before the first paint, and bundled so the production CSP (script-src
// 'self') allows it where an inline <script> would be blocked.
bootTheme();

function Overlay() {
  const onResize = useCallback((height: number) => void window.orbit.quickAsk.resize(height), []);
  const onClose = useCallback(() => void window.orbit.quickAsk.close(), []);
  return (
    <div className="quickask-panel">
      <Authenticated>
        <QuickAsk
          onResize={onResize}
          onClose={onClose}
          onOpenThread={(threadId) => void window.orbit.quickAsk.openThread(threadId)}
        />
      </Authenticated>
      <Unauthenticated>
        <div className="text-fg-muted flex h-[72px] w-[600px] items-center px-5 text-sm">
          Sign in from the Orbit window first.
        </div>
      </Unauthenticated>
    </div>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <Providers>
      <Overlay />
    </Providers>
  </StrictMode>,
);
