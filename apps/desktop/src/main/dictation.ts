import { app, BrowserWindow, screen, systemPreferences } from "electron";
import { join } from "node:path";
import type { DictationMode, HudInfo, HudResult } from "@shared/ipc";
import { setTrayRecording } from "./tray";

/**
 * PRD §5 F6 push-to-talk. The hotkey fires on key-down; Electron never
 * reports key-up, so the HUD takes keyboard focus and watches for the
 * release itself. Under 400 ms is a tap (F6 AC4: silent cancel; Quick Ask in
 * P5), longer is a hold that records until release.
 *
 * ponytail: if the HUD cannot grab focus fast enough on some setup the
 * release is missed and the HUD's 60 s cap / Esc is the backstop. The real
 * fix is a global key monitor (uiohook-napi); not worth a native dep yet.
 */

const DEV_URL = process.env["ELECTRON_RENDERER_URL"];
const HUD_SIZE = { width: 300, height: 76 };

let hud: BrowserWindow | null = null;
let pending: { info: HudInfo; resolve: (r: HudResult) => void } | null = null;

export function hudInfo(): HudInfo | null {
  return pending?.info ?? null;
}

export function hudDone(result: HudResult): void {
  const p = pending;
  pending = null;
  setTrayRecording(false);
  hud?.close();
  hud = null;
  p?.resolve(result);
}

async function ensureMicPermission(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  if (systemPreferences.getMediaAccessStatus("microphone") === "granted") return true;
  return await systemPreferences.askForMediaAccess("microphone");
}

export async function startDictation(mode: DictationMode): Promise<HudResult> {
  if (pending !== null) return { kind: "cancel", reason: "silent" };
  if (!(await ensureMicPermission())) return { kind: "cancel", reason: "denied" };

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const x = Math.round(display.workArea.x + (display.workArea.width - HUD_SIZE.width) / 2);
  const y = display.workArea.y + 12;

  return new Promise((resolve) => {
    pending = { info: { mode, startedAt: Date.now() }, resolve };
    setTrayRecording(true);
    hud = new BrowserWindow({
      ...HUD_SIZE,
      x,
      y,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      movable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    hud.setAlwaysOnTop(true, "screen-saver");
    hud.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    hud.once("ready-to-show", () => {
      // The key is still held in another app; only an *activated* Orbit
      // receives its release, so steal focus rather than politely request it.
      app.focus({ steal: true });
      hud?.show();
      hud?.focus();
    });
    hud.on("closed", () => {
      hud = null;
      if (pending !== null) hudDone({ kind: "cancel", reason: "escape" });
    });
    if (DEV_URL !== undefined && !app.isPackaged) void hud.loadURL(`${DEV_URL}/hud.html`);
    else void hud.loadFile(join(__dirname, "../renderer/hud.html"));
  });
}
