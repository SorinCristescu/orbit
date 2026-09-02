import { app, BrowserWindow, screen } from "electron";
import { join } from "node:path";

/**
 * PRD §5 F11 Quick Ask: 600×72 growing to 600×420 with the answer, on the
 * display under the cursor, above everything. Toggle from the ⌥Space tap.
 */

const DEV_URL = process.env["ELECTRON_RENDERER_URL"];
const WIDTH = 600;
const MIN_HEIGHT = 72;
const MAX_HEIGHT = 420;

let win: BrowserWindow | null = null;

export function isOpen(): boolean {
  return win !== null && !win.isDestroyed() && win.isVisible();
}

export function close(): void {
  win?.close();
  win = null;
}

export function resize(height: number): void {
  if (win === null || win.isDestroyed()) return;
  const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(height)));
  const [, current] = win.getSize();
  if (current !== h) win.setSize(WIDTH, h, true);
}

export function toggle(): void {
  if (isOpen()) return close();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const x = Math.round(display.workArea.x + (display.workArea.width - WIDTH) / 2);
  const y = Math.round(display.workArea.y + display.workArea.height * 0.18);

  win = new BrowserWindow({
    x,
    y,
    width: WIDTH,
    height: MIN_HEIGHT,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: false,
    movable: true,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    vibrancy: "hud",
    visualEffectState: "active",
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.once("ready-to-show", () => {
    app.focus({ steal: true });
    win?.show();
    win?.focus();
  });
  // Spotlight semantics: clicking elsewhere dismisses it — but only once it
  // actually held focus, or a slow activation would dismiss it on arrival.
  let focused = false;
  win.on("focus", () => {
    focused = true;
  });
  win.on("blur", () => {
    if (focused) close();
  });
  win.on("closed", () => {
    win = null;
  });
  if (DEV_URL !== undefined && !app.isPackaged) void win.loadURL(`${DEV_URL}/quickask.html`);
  else void win.loadFile(join(__dirname, "../renderer/quickask.html"));
}
