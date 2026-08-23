"use client";

import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { useCallback, useMemo, type ReactNode } from "react";
import { OrbitProvider, WEB_PLATFORM, type OrbitConfig } from "@orbit/ui";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL ?? "");

function OrbitConfigProvider({ children }: { children: ReactNode }) {
  const { getToken } = useAuth();

  /**
   * PRD §3.1: the browser gets a short-lived Clerk JWT, never a provider key.
   * The `convex` template name must match `applicationID` in auth.config.ts.
   */
  const getAuthToken = useCallback(async () => getToken({ template: "convex" }), [getToken]);

  const config = useMemo<OrbitConfig>(
    () => ({
      convexSiteUrl: process.env.NEXT_PUBLIC_CONVEX_SITE_URL ?? "",
      getAuthToken,
      defaultModel: "claude-sonnet-5",
    }),
    [getAuthToken],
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
