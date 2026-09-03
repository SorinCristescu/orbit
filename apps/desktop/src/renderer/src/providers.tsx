import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { useCallback, useMemo, type ReactNode } from "react";
import { OrbitProvider, type OrbitConfig } from "@orbit/ui";
import { useDesktopAuth } from "./convex-auth";
import { DESKTOP_PLATFORM } from "./platform";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);

function Config({ children }: { children: ReactNode }) {
  const getAuthToken = useCallback(() => window.orbit.auth.token(false), []);
  const config = useMemo<OrbitConfig>(
    () => ({
      convexSiteUrl: import.meta.env.VITE_CONVEX_SITE_URL,
      getAuthToken,
      signOut: () => window.orbit.auth.signOut(),
      defaultModel: "claude-sonnet-5",
    }),
    [getAuthToken],
  );
  return (
    <OrbitProvider platform={DESKTOP_PLATFORM} config={config}>
      {children}
    </OrbitProvider>
  );
}

/** Shared by the main window and the Quick Ask overlay: same client, same auth. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConvexProviderWithAuth client={convex} useAuth={useDesktopAuth}>
      <Config>{children}</Config>
    </ConvexProviderWithAuth>
  );
}
