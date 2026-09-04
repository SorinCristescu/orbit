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

/**
 * A stored keymap, reconciled against the actions that currently exist.
 *
 * Renaming an action leaves the old name in every user's saved preferences
 * forever: `pushToTalk` and `dictateAndSend` outlived hold-to-talk, and the new
 * `dictate` and `systemAudio` had no rows at all. Registration tolerated that
 * by falling back to defaults, so the keys worked while Settings still listed
 * bindings that did nothing — which is the confusing half of a rename.
 *
 * Dropping unknown actions and filling missing ones makes the next rename
 * self-healing instead of a migration.
 */
export function reconcileHotkeys(
  stored: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const action of Object.keys(DEFAULT_HOTKEYS)) {
    const bound = stored?.[action];
    out[action] = bound !== undefined && bound !== "" ? bound : (DEFAULT_HOTKEYS[action] ?? "");
  }
  return out;
}
