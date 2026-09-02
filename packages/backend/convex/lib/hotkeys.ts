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
  pushToTalk: "Alt+Space",
  dictateAndSend: "Alt+Shift+Space",
  captureRegion: "CommandOrControl+Shift+2",
  captureScreen: "CommandOrControl+Shift+3",
  captureWindow: "CommandOrControl+Shift+4",
  toggleWindow: "CommandOrControl+Shift+O",
  readAloud: "CommandOrControl+Shift+P",
};
