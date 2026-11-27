import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, shell, systemPreferences, type Tray } from "electron";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as auth from "./auth";
import * as capture from "./capture";
import { press as pressDictation, startDictation } from "./dictation";
import * as quickAsk from "./quickask";
import { enableLoopbackFeatures, ensurePermission, installLoopbackHandler } from "./systemAudio";
import { currentConflicts, releaseHotkeys, type HotkeyAction } from "./hotkeys";
import { handle, markReady, send } from "./ipc";
import { startSync } from "./sync";
import { startTelemetry } from "./telemetry";
import { startUpdater } from "./updater";
import { createTray, show } from "./tray";
import { createMainWindow, installSecurityPolicy } from "./window";

const PROTOCOL = "orbit";

// PRD §6.3 step 1. In dev the binary is Electron itself, so the registration
// must name this script or the OS would launch a bare Electron.
if (process.defaultApp && process.argv[1] !== undefined) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [join(process.cwd(), process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

// PRD §5 F11: single instance; a second launch focuses the first. Deep links
// on Windows/Linux arrive through `second-instance` argv.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
// Held so the tray is never garbage-collected out of the menu bar.
let tray: Tray | null = null;

/** PLAN task 45: a window hidden this long is torn down; a hotkey recreates it in ~1 s. */
const IDLE_DESTROY_MS = 5 * 60_000;
let idleTimer: NodeJS.Timeout | null = null;
/** Set while the listening assistant runs in the main window: tearing it down would end the session. */
let listenHold = false;

function watchIdle(win: BrowserWindow): void {
  const arm = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (listenHold) arm();
      else if (!win.isDestroyed() && !win.isVisible()) win.destroy();
    }, IDLE_DESTROY_MS);
  };
  win.on("hide", arm);
  win.on("show", () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
  });
}

/** `hidden`: recreate a torn-down window without showing it, for background work. */
function window({ hidden = false }: { hidden?: boolean } = {}): BrowserWindow {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow(hidden);
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
    watchIdle(mainWindow);
    if (hidden) mainWindow.emit("hide");
  }
  return mainWindow;
}

function handleDeepLink(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return;
  }
  if (url.protocol !== `${PROTOCOL}:`) return;
  if (url.host === "auth") void auth.handleCallback(url);
  show(window());
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});
app.on("second-instance", (_event, argv) => {
  const link = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (link !== undefined) handleDeepLink(link);
  else show(window());
});

/** A stable per-install id for the `devices` table (task 20). */
async function deviceId(): Promise<string> {
  const file = join(app.getPath("userData"), "device-id");
  try {
    return (await readFile(file, "utf8")).trim();
  } catch {
    const id = randomUUID();
    await writeFile(file, id);
    return id;
  }
}

function platform(): "darwin" | "win32" | "linux" {
  return process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux";
}

const CAPTURE: Partial<Record<HotkeyAction, () => Promise<capture.Result>>> = {
  captureRegion: capture.captureRegion,
  captureScreen: capture.captureFullScreen,
  captureWindow: capture.captureWindow,
};

function onHotkey(action: HotkeyAction, { captureOnly }: { captureOnly: boolean }): void {
  if (action === "toggleWindow") {
    const win = window();
    if (win.isVisible() && win.isFocused()) win.hide();
    else show(win);
    return;
  }
  const grab = CAPTURE[action];
  if (grab !== undefined) {
    // PRD §5 F4/F5: the renderer owns encode → upload → send, so a capture
    // from a hidden window still lands in the thread. The window is
    // deliberately not shown: capturing from another app must not pull focus
    // away from it.
    void grab().then((image) => {
      if (image === null) return;
      send(window({ hidden: true }), "capture:result", { ...image, captureOnly });
    });
    return;
  }
  if (action === "quickAsk") {
    // ⌥Space is now unambiguously Quick Ask. It used to be tap-vs-hold against
    // dictation, which needed a focused HUD window to see the key release;
    // with both captures toggling, neither the HUD nor the 400 ms guess is
    // needed.
    quickAsk.toggle();
    return;
  }
  if (action === "dictate") {
    // The hidden capture window owns dictation (main/dictation.ts): it is
    // always loaded, so the press never waits for this window to boot.
    pressDictation();
    return;
  }
  // systemAudio, readAloud: the renderer owns them. The window is
  // deliberately not shown — the capture indicator syncs to every device, so
  // starting a capture from another app does not have to interrupt it.
  send(window({ hidden: true }), "hotkey", { action });
}

function registerIpc(id: string): void {
  handle("auth:status", async () => auth.getStatus());
  handle("auth:signIn", () => auth.signIn());
  handle("auth:signOut", () => auth.signOut());
  handle("auth:token", ({ forceRefresh }) => auth.getToken(forceRefresh));
  handle("shell:openExternal", async (url) => {
    if (url.startsWith("https://")) await shell.openExternal(url);
  });
  handle("app:info", async () => ({ version: app.getVersion(), platform: platform(), deviceId: id }));
  ipcMain.handle("app:ready", (event) => markReady(event.sender));
  handle("hotkeys:conflicts", async () => [...currentConflicts()]);
  handle("capture:region", capture.captureRegion);
  handle("capture:fullScreen", capture.captureFullScreen);
  handle("capture:window", capture.captureWindow);
  handle("systemAudio:ensurePermission", ensurePermission);
  handle("listen:hold", async (on) => {
    listenHold = on;
  });
  handle("listen:ensureMicrophone", async () => {
    if (process.platform !== "darwin") return true;
    const status = systemPreferences.getMediaAccessStatus("microphone");
    if (status === "granted") return true;
    if (status === "not-determined") return await systemPreferences.askForMediaAccess("microphone");
    return false;
  });
  handle("overlay:info", async () => {
    const info = capture.overlayInfo();
    if (info === null) throw new Error("no capture in progress");
    return info;
  });
  handle("overlay:done", async (result) => capture.overlayDone(result));
  handle("quickAsk:resize", async (height) => quickAsk.resize(height));
  handle("quickAsk:close", async () => quickAsk.close());
  handle("quickAsk:openThread", async (threadId) => {
    quickAsk.close();
    const win = window();
    show(win);
    send(win, "navigate", { threadId });
  });
  auth.onStatusChange((status) => {
    if (mainWindow !== null) send(mainWindow, "auth:changed", status);
  });
}

startTelemetry();

// Before ready, or Chromium has already parsed its switches.
enableLoopbackFeatures();

void app.whenReady().then(async () => {
  installSecurityPolicy();
  installLoopbackHandler();
  startUpdater();
  await auth.load();
  const id = await deviceId();
  registerIpc(id);

  // PRD §5 F11 AC1: launched at login → resident in the tray, no window shown.
  const startHidden = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAsHidden;
  mainWindow = createMainWindow(startHidden);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  watchIdle(mainWindow);
  if (startHidden) mainWindow.emit("hide");
  tray = createTray(() => mainWindow, auth.signOut);
  startSync(id, onHotkey);
  startDictation(() => mainWindow);

  app.on("activate", () => show(window()));

  // Dev only: lets `electron --inspect` sessions poke at window/hotkey state
  // (ESM main has no `require` for the inspector to reach electron through).
  if (!app.isPackaged) Object.assign(globalThis, {
      __orbit: { BrowserWindow, globalShortcut, capture, quickAsk, desktopCapturer, screen, systemPreferences },
    });
});

app.on("will-quit", () => {
  releaseHotkeys();
  tray?.destroy();
});
// Tray residency: closing every window does not quit on any platform.
app.on("window-all-closed", () => undefined);
