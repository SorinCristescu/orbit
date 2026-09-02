import { globalShortcut } from "electron";
import { DEFAULT_HOTKEYS } from "@orbit/backend/defaults";
import type { HotkeyConflict } from "@shared/ipc";

/**
 * PLAN task 18b: config-driven from the first line. The keymap is
 * `users.preferences.hotkeys` merged over the §6.1 defaults; every apply is
 * atomic (unregisterAll → register), every `register()` return value is
 * checked, and a failed bind becomes a *named* conflict rather than a
 * silently dead key.
 */

export type HotkeyAction = keyof typeof DEFAULT_HOTKEYS;

const ACTIONS = Object.keys(DEFAULT_HOTKEYS) as HotkeyAction[];

let conflicts: HotkeyConflict[] = [];

export function currentConflicts(): readonly HotkeyConflict[] {
  return conflicts;
}

function register(
  keymap: Readonly<Record<string, string>>,
  onAction: (action: HotkeyAction) => void,
): { registered: number; conflicts: HotkeyConflict[] } {
  globalShortcut.unregisterAll();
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
      ok = globalShortcut.register(accelerator, () => onAction(action));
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
    registered += 1;
  }
  return { registered, conflicts: found };
}

function isDeliberateOverload(a: HotkeyAction, b: HotkeyAction): boolean {
  const pair = new Set<HotkeyAction>([a, b]);
  return pair.has("quickAsk") && pair.has("pushToTalk");
}

/**
 * Apply a keymap. If nothing at all binds (a keymap so broken it registers
 * zero keys) fall back to the defaults so the app is never hotkey-less.
 */
export function applyHotkeys(
  keymap: Readonly<Record<string, string>>,
  onAction: (action: HotkeyAction) => void,
): readonly HotkeyConflict[] {
  let result = register(keymap, onAction);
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
}
