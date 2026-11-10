import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  screen,
  shell,
  systemPreferences,
  type Display,
  type NativeImage,
  type Rectangle,
} from "electron";
import { join } from "node:path";
import type { CapturedImage, OverlayInfo, OverlayResult } from "@shared/ipc";

/**
 * PRD §5 F4. capture → downscale (long edge ≤ 1568) → PNG bytes. Encoding to
 * WebP and uploading happen in the renderer (packages/ui), which has a canvas
 * encoder for free. Nothing here touches disk (F4 AC4).
 */

export type Result = CapturedImage | null;

const MAX_LONG_EDGE = 1568;
const DEV_URL = process.env["ELECTRON_RENDERER_URL"];
const SCREEN_RECORDING_PANE =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

/** F4 AC3: explain the permission and deep-link to the pane; never a silent black image. */
export async function ensureScreenPermission(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  if (systemPreferences.getMediaAccessStatus("screen") === "granted") return true;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "Screen Recording permission needed",
    message: "Orbit needs Screen Recording permission to capture your screen.",
    detail:
      "Enable Orbit under System Settings → Privacy & Security → Screen Recording, then quit and reopen Orbit. macOS only applies this permission on the next launch.",
    buttons: ["Open System Settings", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await shell.openExternal(SCREEN_RECORDING_PANE);
  return false;
}

function physical(display: Display): { width: number; height: number } {
  return {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
  };
}

/** Full-resolution pixels of one display. `display_id` is how the two APIs agree on identity. */
async function grabDisplay(display: Display): Promise<NativeImage | null> {
  const sources = await getSources({ types: ["screen"], thumbnailSize: physical(display) });
  const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  return source?.thumbnail ?? null;
}

/** macOS rejects the call outright while permission is denied; that is a null capture, not a crash. */
async function getSources(options: Electron.SourcesOptions): Promise<Electron.DesktopCapturerSource[]> {
  try {
    return await desktopCapturer.getSources(options);
  } catch (error) {
    console.warn("[capture] getSources failed:", error instanceof Error ? error.message : error);
    return [];
  }
}

function finish(image: NativeImage): CapturedImage | null {
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(width, height));
  const out = scale < 1 ? image.resize({ width: Math.round(width * scale), quality: "best" }) : image;
  const size = out.getSize();
  return { bytes: new Uint8Array(out.toPNG()), mimeType: "image/png", width: size.width, height: size.height };
}

export async function captureFullScreen(): Promise<CapturedImage | null> {
  if (!(await ensureScreenPermission())) return null;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const image = await grabDisplay(display);
  return image === null ? null : finish(image);
}

// ---------------------------------------------------------------------------
// Overlay: one transparent window over the union of all displays (PLAN §4.11).

let overlay: BrowserWindow | null = null;
let pending: { info: OverlayInfo; resolve: (r: OverlayResult) => void; fromOtherApp: boolean } | null = null;

function union(displays: readonly Display[]): Rectangle {
  const xs = displays.map((d) => d.bounds.x);
  const ys = displays.map((d) => d.bounds.y);
  const rights = displays.map((d) => d.bounds.x + d.bounds.width);
  const bottoms = displays.map((d) => d.bounds.y + d.bounds.height);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...rights) - x, height: Math.max(...bottoms) - y };
}

export function overlayInfo(): OverlayInfo | null {
  return pending?.info ?? null;
}

export function overlayDone(result: OverlayResult): void {
  const p = pending;
  pending = null;
  overlay?.close();
  overlay = null;
  // Focusing the overlay made Orbit the active app. Hiding it hands focus back
  // to the app the user was capturing from (macOS reactivates the previous one).
  if (p?.fromOtherApp === true && process.platform === "darwin") app.hide();
  p?.resolve(result);
}

export function openOverlay(info: OverlayInfo, bounds: Rectangle): Promise<OverlayResult> {
  if (pending !== null) return Promise.resolve({ kind: "cancel" });
  return new Promise((resolve) => {
    pending = { info, resolve, fromOtherApp: BrowserWindow.getFocusedWindow() === null };
    overlay = new BrowserWindow({
      ...bounds,
      // macOS: a non-activating panel takes keys without bringing Orbit forward.
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    // Above full-screen apps and on every Space, or the overlay is invisible
    // exactly when the user is in the app they want to capture.
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.once("ready-to-show", () => {
      overlay?.show();
      overlay?.focus();
    });
    overlay.on("closed", () => {
      overlay = null;
      if (pending !== null) overlayDone({ kind: "cancel" });
    });
    if (DEV_URL !== undefined && !app.isPackaged) void overlay.loadURL(`${DEV_URL}/overlay.html`);
    else void overlay.loadFile(join(__dirname, "../renderer/overlay.html"));
  });
}

function displayInfo(): Pick<OverlayInfo, "displays" | "origin"> & { bounds: Rectangle } {
  const displays = screen.getAllDisplays();
  const bounds = union(displays);
  return {
    bounds,
    origin: { x: bounds.x, y: bounds.y },
    displays: displays.map((d) => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor })),
  };
}

/** F4 AC1: crop in the display's own physical pixels, so mixed-DPI stays exact. */
export async function captureRegion(): Promise<CapturedImage | null> {
  if (!(await ensureScreenPermission())) return null;
  const { bounds, ...info } = displayInfo();
  const result = await openOverlay({ mode: "region", sources: [], ...info }, bounds);
  if (result.kind !== "region") return null;

  const display = screen.getAllDisplays().find((d) => d.id === result.displayId);
  if (display === undefined) return null;
  const image = await grabDisplay(display);
  if (image === null) return null;
  const k = display.scaleFactor;
  const crop = image.crop({
    x: Math.round(result.rect.x * k),
    y: Math.round(result.rect.y * k),
    width: Math.round(result.rect.width * k),
    height: Math.round(result.rect.height * k),
  });
  return finish(crop);
}

export async function captureWindow(): Promise<CapturedImage | null> {
  if (!(await ensureScreenPermission())) return null;
  const { bounds, ...info } = displayInfo();
  const list = await getSources({ types: ["window"], thumbnailSize: { width: 320, height: 200 } });
  const sources = list
    .filter((s) => !s.thumbnail.isEmpty() && s.name.length > 0)
    .map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }));
  if (sources.length === 0) return null;

  const result = await openOverlay({ mode: "window", sources, ...info }, bounds);
  if (result.kind !== "window") return null;

  // Thumbnails are scaled to fit; asking for the largest display's physical
  // size yields the window at native resolution.
  const largest = screen.getAllDisplays().map(physical).reduce((a, b) => (a.width * a.height >= b.width * b.height ? a : b));
  const full = await getSources({ types: ["window"], thumbnailSize: largest });
  const source = full.find((s) => s.id === result.sourceId);
  return source === undefined ? null : finish(source.thumbnail);
}
