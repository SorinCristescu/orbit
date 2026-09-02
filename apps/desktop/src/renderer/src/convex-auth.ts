import { useCallback, useEffect, useState } from "react";
import type { AuthStatus } from "@shared/ipc";

/**
 * PRD §6.3 step 5: the `useAuth` shape ConvexProviderWithAuth expects, backed
 * by main over IPC. `fetchAccessToken` is referentially stable so Convex does
 * not tear down its socket on every render.
 */
export function useDesktopAuth() {
  const [status, setStatus] = useState<AuthStatus | null>(null);

  useEffect(() => {
    let alive = true;
    void window.orbit.auth.status().then((s) => {
      if (alive) setStatus(s);
    });
    const off = window.orbit.auth.onChange(setStatus);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const fetchAccessToken = useCallback(
    ({ forceRefreshToken }: { forceRefreshToken: boolean }) =>
      window.orbit.auth.token(forceRefreshToken),
    [],
  );

  return {
    isLoading: status === null,
    isAuthenticated: status?.state === "signedIn",
    fetchAccessToken,
    status,
  };
}
