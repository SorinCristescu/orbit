import { createRequire } from "node:module";
import { systemPreferences } from "electron";
import { log } from "./dictationLog";

/**
 * Key-release events and synthetic keystrokes, from `uiohook-napi`.
 *
 * `globalShortcut` only reports presses, so it cannot tell a tap from a hold;
 * and pasting into another app needs a synthetic ⌘V. Both come from this
 * native hook. It is optional: without it every press toggles, and pasting
 * falls back to AppleScript.
 *
 * On macOS the hook needs Accessibility permission, the same one pasting
 * needs, and is only started once it is granted.
 */

interface UiohookEvent {
  readonly keycode: number;
}

interface Uiohook {
  readonly uIOhook: {
    on(event: "keyup", listener: (e: UiohookEvent) => void): void;
    start(): void;
    keyTap(key: number, modifiers?: number[]): void;
  };
  readonly UiohookKey: Readonly<Record<string, number>>;
}

let hook: Uiohook | null | undefined;
let started = false;
const releaseListeners = new Set<(keycode: number) => void>();

function load(): Uiohook | null {
  if (hook !== undefined) return hook;
  try {
    hook = createRequire(import.meta.url)("uiohook-napi") as Uiohook;
  } catch (error) {
    log("[keys] uiohook-napi did not load:", error);
    hook = null;
  }
  return hook;
}

export function accessibilityGranted(prompt = false): boolean {
  if (process.platform !== "darwin") return true;
  return systemPreferences.isTrustedAccessibilityClient(prompt);
}

/** Starts the hook if it is installed and allowed. Returns whether key-release events will arrive. */
export function startKeyHook(): boolean {
  if (started) return true;
  const h = load();
  log(`[keys] hook ${h === null ? "not installed" : "installed"}, accessibility ${accessibilityGranted() ? "granted" : "not granted"}`);
  if (h === null || !accessibilityGranted()) return false;
  try {
    h.uIOhook.on("keyup", (e) => {
      for (const listener of releaseListeners) listener(e.keycode);
    });
    h.uIOhook.start();
    started = true;
  } catch (error) {
    log("[keys] could not start the key hook:", error);
  }
  return started;
}

export function onKeyRelease(listener: (keycode: number) => void): () => void {
  releaseListeners.add(listener);
  return () => releaseListeners.delete(listener);
}

const MODIFIER_KEYS: Readonly<Record<string, readonly string[]>> = {
  alt: ["Alt", "AltRight"],
  option: ["Alt", "AltRight"],
  shift: ["Shift", "ShiftRight"],
  control: ["Ctrl", "CtrlRight"],
  ctrl: ["Ctrl", "CtrlRight"],
  command: ["Meta", "MetaRight"],
  cmd: ["Meta", "MetaRight"],
  super: ["Meta", "MetaRight"],
  meta: ["Meta", "MetaRight"],
  commandorcontrol: process.platform === "darwin" ? ["Meta", "MetaRight"] : ["Ctrl", "CtrlRight"],
  cmdorctrl: process.platform === "darwin" ? ["Meta", "MetaRight"] : ["Ctrl", "CtrlRight"],
};

/** Every keycode whose release ends a hold of this accelerator: any of its keys coming up. */
export function keycodesFor(accelerator: string): ReadonlySet<number> {
  const h = load();
  const codes = new Set<number>();
  if (h === null) return codes;
  for (const part of accelerator.split("+")) {
    const names = MODIFIER_KEYS[part.toLowerCase()] ?? [part.length === 1 ? part.toUpperCase() : part];
    for (const name of names) {
      const code = h.UiohookKey[name];
      if (code !== undefined) codes.add(code);
    }
  }
  return codes;
}

/** ⌘V (Ctrl+V elsewhere) through the hook. False when the hook is unavailable. */
export function tapPaste(): boolean {
  const h = load();
  if (h === null || !accessibilityGranted()) return false;
  const modifier = h.UiohookKey[process.platform === "darwin" ? "Meta" : "Ctrl"];
  const v = h.UiohookKey["V"];
  if (modifier === undefined || v === undefined) return false;
  try {
    h.uIOhook.keyTap(v, [modifier]);
    return true;
  } catch {
    return false;
  }
}
