"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OrbitConfig, PlatformCapabilities } from "./types";

const PlatformContext = createContext<PlatformCapabilities | null>(null);
const ConfigContext = createContext<OrbitConfig | null>(null);

export function OrbitProvider({
  platform,
  config,
  children,
}: {
  platform: PlatformCapabilities;
  config: OrbitConfig;
  children: ReactNode;
}) {
  return (
    <ConfigContext.Provider value={config}>
      <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>
    </ConfigContext.Provider>
  );
}

export function usePlatform(): PlatformCapabilities {
  const value = useContext(PlatformContext);
  if (value === null) throw new Error("usePlatform must be used inside <OrbitProvider>");
  return value;
}

export function useOrbitConfig(): OrbitConfig {
  const value = useContext(ConfigContext);
  if (value === null) throw new Error("useOrbitConfig must be used inside <OrbitProvider>");
  return value;
}

/** The web shell's capability set. Explicit nulls, not missing keys. */
export const WEB_PLATFORM: PlatformCapabilities = {
  kind: "web",
  hotkeys: null,
  capture: null,
  onGlobalHotkey: null,
  systemAudio: null,
  dictation: null,
  listen: null,
  openExternal: (url) => {
    window.open(url, "_blank", "noopener,noreferrer");
  },
};
