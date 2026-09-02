import type { PlatformCapabilities } from "@orbit/ui";

/**
 * What the desktop shell can do that a browser cannot. Capture (P2), the mic
 * HUD (P3) and global hotkeys (task 18b) plug in here as they land; until
 * then they are honestly null/false so the UI renders the web fallback.
 */
export const DESKTOP_PLATFORM: PlatformCapabilities = {
  kind: "desktop",
  capture: null,
  globalHotkeys: false,
  mic: null,
  openExternal: (url) => void window.orbit.shell.openExternal(url),
};
