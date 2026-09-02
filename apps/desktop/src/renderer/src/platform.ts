import type { PlatformCapabilities } from "@orbit/ui";

/**
 * What the desktop shell can do that a browser cannot. The mic HUD (P3)
 * plugs in here when it lands; until then it is honestly null so the UI
 * renders the web fallback.
 */
export const DESKTOP_PLATFORM: PlatformCapabilities = {
  kind: "desktop",
  capture: {
    region: () => window.orbit.capture.region(),
    fullScreen: () => window.orbit.capture.fullScreen(),
    window: () => window.orbit.capture.window(),
    onHotkeyCapture: (cb) =>
      window.orbit.capture.onResult(({ captureOnly, ...image }) => cb(image, { captureOnly })),
  },
  globalHotkeys: true,
  mic: null,
  openExternal: (url) => void window.orbit.shell.openExternal(url),
};
