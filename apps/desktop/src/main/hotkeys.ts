import { globalShortcut } from "electron";
import { DEFAULT_HOTKEYS, reconcileHotkeys } from "@orbit/backend/defaults";
import type { HotkeyConflict } from "@shared/ipc";

/**
 * PLAN task 18b: config-driven from the first line. The keymap is
 * `users.preferences.hotkeys` merged over the §6.1 defaults; every apply is
 * atomic (unregisterAll → register), every `register()` return value is
 * checked, and a failed bind becomes a *named* conflict rather than a
 * silently dead key.
 */

export type HotkeyAction = keyof typeof DEFAULT_HOTKEYS;
/** PRD §5 F5 AC4: the same chord with ⌥ held means "capture only, don't send". */
export type HotkeyHandler = (action: HotkeyAction, options: { captureOnly: boolean }) => void;

const ACTIONS = Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[];
const CAPTURE_ACTIONS = new Set<HotkeyAction>(["captureRegion", "captureScreen", "captureWindow"]);

let conflicts: HotkeyConflict[] = [];
let bound = new Map<HotkeyAction, string>();

export function currentConflicts(): readonly HotkeyConflict[] {
  return conflicts;
}

/** The accelerator an action is bound to right now, if any (dictation watches its release). */
export function boundAccelerator(action: HotkeyAction): string | undefined {
  return bound.get(action);
}

function register(
  keymap: Readonly<Record<string, string>>,
  onAction: HotkeyHandler,
): { registered: number; conflicts: HotkeyConflict[] } {
  globalShortcut.unregisterAll();
  bound = new Map();
  const found: HotkeyConflict[] = [];
  const owner = new Map<string, HotkeyAction>();
  let registered = 0;

  for (const action of ACTIONS) {
    const accelerator = keymap[action] ?? DEFAULT_HOTKEYS[action];
    if (accelerator === undefined || accelerator === "") continue;

    // Same accelerator inside our own keymap: quickAsk/pushToTalk share one
    // by design (tap vs hold, PRD §6.1); anything else is a user error.
    const holder = owner.get(accelerator);
    if (holder !== undefined) {
      if (isDeliberateOverload(holder, action)) continue;
      found.push({ action, accelerator, reason: `already bound to ${holder}` });
      continue;
    }

    let ok = false;
    try {
      ok = globalShortcut.register(accelerator, () => onAction(action, { captureOnly: false }));
      // Best effort: the ⌥ variant is a convenience, so its failure is logged
      // with the others but never blocks the primary binding.
      if (ok && CAPTURE_ACTIONS.has(action) && !accelerator.includes("Alt")) {
        const alt = `${accelerator}+Alt`;
        if (!globalShortcut.isRegistered(alt) && !globalShortcut.register(alt, () => onAction(action, { captureOnly: true }))) {
          found.push({ action: `${action} (capture only)`, accelerator: alt, reason: "taken by another application" });
        }
      }
    } catch (error) {
      // Electron throws on an accelerator it cannot parse at all.
      found.push({ action, accelerator, reason: error instanceof Error ? error.message : "invalid" });
      continue;
    }
    if (!ok) {
      found.push({ action, accelerator, reason: "taken by another application" });
      continue;
    }
    owner.set(accelerator, action);
    bound.set(action, accelerator);
    registered += 1;
  }
  return { registered, conflicts: found };
}

/**
 * Two actions sharing one accelerator used to be legitimate: ⌥Space was Quick
 * Ask on tap and push-to-talk on hold. Both captures now toggle, so nothing
 * shares a key and any collision is a real user error worth naming.
 */
function isDeliberateOverload(_a: HotkeyAction, _b: HotkeyAction): boolean {
  return false;
}

/**
 * Apply a keymap. If nothing at all binds (a keymap so broken it registers
 * zero keys) fall back to the defaults so the app is never hotkey-less.
 */
export function applyHotkeys(
  keymap: Readonly<Record<string, string>>,
  onAction: HotkeyHandler,
): readonly HotkeyConflict[] {
  // Reconciled first: a keymap saved before an action was renamed still carries
  // the old name and lacks the new one, and registering it as-is leaves a
  // feature with no key while Settings shows a binding that does nothing.
  let result = register(reconcileHotkeys(keymap), onAction);
  if (result.registered === 0 && keymap !== DEFAULT_HOTKEYS) {
    const fallback = register(DEFAULT_HOTKEYS, onAction);
    result = {
      registered: fallback.registered,
      conflicts: [
        { action: "*", accelerator: "*", reason: "custom keymap registered nothing; defaults restored" },
        ...fallback.conflicts,
      ],
    };
  }
  conflicts = result.conflicts;
  for (const c of conflicts) console.warn(`[hotkeys] ${c.action} (${c.accelerator}): ${c.reason}`);
  return conflicts;
}

export function releaseHotkeys(): void {
  globalShortcut.unregisterAll();
  bound = new Map();
}
