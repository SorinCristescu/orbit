"use client";

import { ClerkProvider, useAuth, useClerk } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useCallback, useMemo, type ReactNode } from "react";
import { OrbitProvider, WEB_PLATFORM, type OrbitConfig } from "@orbit/ui";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL ?? "");

function OrbitConfigProvider({ children }: { children: ReactNode }) {
  const { getToken } = useAuth();
  const clerk = useClerk();

  /**
   * PRD §3.1: the browser gets a short-lived Clerk JWT, never a provider key.
   * The `convex` template name must match `applicationID` in auth.config.ts.
   */
  const getAuthToken = useCallback(async () => getToken({ template: "convex" }), [getToken]);
  const signOut = useCallback(() => clerk.signOut({ redirectUrl: "/sign-in" }), [clerk]);

  const config = useMemo<OrbitConfig>(
    () => ({
      convexSiteUrl: process.env.NEXT_PUBLIC_CONVEX_SITE_URL ?? "",
      getAuthToken,
      signOut,
      defaultModel: "claude-sonnet-5",
    }),
    [getAuthToken, signOut],
  );

  return (
    <OrbitProvider platform={WEB_PLATFORM} config={config}>
      {children}
    </OrbitProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider>
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        <OrbitConfigProvider>{children}</OrbitConfigProvider>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
