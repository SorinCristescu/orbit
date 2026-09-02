/**
 * Electron accelerator strings ↔ keyboard events ↔ display glyphs, plus the
 * two lists that make PLAN task 40 honest: chords the OS will never hand
 * over (rejected at save), and chords Orbit deliberately takes over from the
 * OS (allowed, warned).
 */

const IS_MAC = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

export const ACTION_LABELS: Record<string, string> = {
  quickAsk: "Quick Ask (tap) / push-to-talk (hold)",
  pushToTalk: "Push-to-talk (shares Quick Ask's key)",
  dictateAndSend: "Dictate and send",
  captureRegion: "Capture region",
  captureScreen: "Capture full screen",
  captureWindow: "Capture window",
  toggleWindow: "Show / hide Orbit",
  readAloud: "Read last answer aloud",
};

/** The OS owns these outright; registering them silently fails or breaks the desktop. */
export const RESERVED: ReadonlyArray<{ accelerator: string; reason: string }> = [
  { accelerator: "CommandOrControl+Space", reason: IS_MAC ? "Spotlight" : "used by the system" },
  { accelerator: "CommandOrControl+Tab", reason: "app switcher" },
  { accelerator: "CommandOrControl+Q", reason: "quit" },
  { accelerator: "CommandOrControl+H", reason: "hide" },
  { accelerator: "CommandOrControl+M", reason: "minimise" },
  { accelerator: "CommandOrControl+W", reason: "close window" },
  { accelerator: "Alt+Tab", reason: "app switcher" },
  { accelerator: "Control+Command+Q", reason: "lock screen" },
];

/** PRD §6.1: macOS screenshots. Orbit may take these over, but says so. */
export const TAKEOVER: ReadonlyArray<{ accelerator: string; reason: string }> = IS_MAC
  ? [
      { accelerator: "CommandOrControl+Shift+3", reason: "macOS full-screen screenshot" },
      { accelerator: "CommandOrControl+Shift+4", reason: "macOS area screenshot" },
      { accelerator: "CommandOrControl+Shift+5", reason: "macOS screenshot toolbar" },
    ]
  : [];

/** Alternatives offered on first run for users who want to keep the OS screenshots. */
export const CAPTURE_ALTERNATIVES: Record<string, string> = {
  captureRegion: "Control+Shift+2",
  captureScreen: "Control+Shift+3",
  captureWindow: "Control+Shift+4",
};

const MOD_ORDER = ["CommandOrControl", "Command", "Control", "Alt", "Shift"];

export function normalize(accelerator: string): string {
  const parts = accelerator.split("+").map((p) => p.trim()).filter(Boolean);
  const mods = parts.filter((p) => MOD_ORDER.includes(p)).sort((a, b) => MOD_ORDER.indexOf(a) - MOD_ORDER.indexOf(b));
  const keys = parts.filter((p) => !MOD_ORDER.includes(p)).map((k) => (k.length === 1 ? k.toUpperCase() : k));
  return [...mods, ...keys].join("+");
}

const KEY_NAMES: Record<string, string> = {
  " ": "Space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Escape: "Esc",
  Enter: "Return",
  Backspace: "Backspace",
  Delete: "Delete",
  Tab: "Tab",
};

/** Null when only modifiers are down (still recording) or the key is unusable. */
export function fromKeyboardEvent(e: KeyboardEvent): string | null {
  if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return null;
  const mods: string[] = [];
  if (e.metaKey && IS_MAC) mods.push("CommandOrControl");
  if (e.ctrlKey && !IS_MAC) mods.push("CommandOrControl");
  if (e.ctrlKey && IS_MAC) mods.push("Control");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  // A global hotkey without a modifier would eat plain typing everywhere.
  if (mods.length === 0 && !/^F\d{1,2}$/.test(e.key)) return null;
  let key = KEY_NAMES[e.key];
  if (key === undefined) {
    // e.code survives Shift/Alt remapping on macOS (⌥2 → "™"), e.key does not.
    const code = /^(Key|Digit)(.)$/.exec(e.code);
    key = code?.[2] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  }
  return normalize([...mods, key].join("+"));
}

const GLYPH: Record<string, string> = IS_MAC
  ? { CommandOrControl: "⌘", Command: "⌘", Control: "⌃", Alt: "⌥", Shift: "⇧", Space: "␣", Return: "↩", Esc: "⎋", Up: "↑", Down: "↓", Left: "←", Right: "→" }
  : { CommandOrControl: "Ctrl", Command: "Win", Control: "Ctrl", Alt: "Alt", Shift: "Shift" };

export function display(accelerator: string): string {
  return normalize(accelerator)
    .split("+")
    .map((p) => GLYPH[p] ?? p)
    .join(IS_MAC ? "" : "+");
}

export type Verdict = { ok: true; warning?: string } | { ok: false; reason: string };

/** What the settings page tells the user before it saves. */
export function verdict(action: string, accelerator: string, keymap: Readonly<Record<string, string>>): Verdict {
  const acc = normalize(accelerator);
  const reserved = RESERVED.find((r) => normalize(r.accelerator) === acc);
  if (reserved !== undefined) return { ok: false, reason: `${display(acc)} is the system's ${reserved.reason} shortcut.` };
  for (const [other, bound] of Object.entries(keymap)) {
    if (other === action || normalize(bound) !== acc) continue;
    if (new Set([other, action]).size === 2 && ["quickAsk", "pushToTalk"].includes(other) && ["quickAsk", "pushToTalk"].includes(action)) continue;
    return { ok: false, reason: `Already bound to “${ACTION_LABELS[other] ?? other}”.` };
  }
  const takeover = TAKEOVER.find((t) => normalize(t.accelerator) === acc);
  return takeover === undefined ? { ok: true } : { ok: true, warning: `Takes over the ${takeover.reason}.` };
}
