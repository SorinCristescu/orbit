/**
 * PRD §6.1 default keymap. macOS is the v1 target; the Windows/Linux column of
 * the PRD table is carried as data for later shells but nothing registers it yet.
 *
 * Import-free on purpose: packages/ui and the Electron main process both
 * consume it, and Next's webpack cannot follow the `.js` specifiers the
 * Convex modules use between themselves.
 */
export const DEFAULT_HOTKEYS: Record<string, string> = {
  quickAsk: "Alt+Space",
  // Both captures toggle: press to start, press again to stop. Hold-to-talk
  // needed a focused window to see the key release, which is why the HUD
  // existed; without it ⌥Space is unambiguously Quick Ask.
  dictate: "Alt+Shift+Space",
  systemAudio: "Alt+Shift+A",
  captureRegion: "CommandOrControl+Shift+2",
  captureScreen: "CommandOrControl+Shift+3",
  captureWindow: "CommandOrControl+Shift+4",
  toggleWindow: "CommandOrControl+Shift+O",
  readAloud: "CommandOrControl+Shift+P",
};
