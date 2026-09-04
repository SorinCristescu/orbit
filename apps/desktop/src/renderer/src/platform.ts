import type { PlatformCapabilities } from "@orbit/ui";

/**
 * What the desktop shell can do that a browser cannot: capture, global
 * hotkeys, and push-to-talk that works with the window hidden.
 */
export const DESKTOP_PLATFORM: PlatformCapabilities = {
  kind: "desktop",
  hotkeys: { conflicts: () => window.orbit.hotkeys.conflicts() },
  capture: {
    region: () => window.orbit.capture.region(),
    fullScreen: () => window.orbit.capture.fullScreen(),
    window: () => window.orbit.capture.window(),
    onHotkeyCapture: (cb) =>
      window.orbit.capture.onResult(({ captureOnly, ...image }) => cb(image, { captureOnly })),
  },
  onGlobalHotkey: (cb) => window.orbit.hotkeys.onAction(({ action }) => cb(action)),
  systemAudio: {
    workletUrl: "/pcm-tap.js",
    ensurePermission: () => window.orbit.systemAudio.ensurePermission(),
  },
  openExternal: (url) => void window.orbit.shell.openExternal(url),
};
