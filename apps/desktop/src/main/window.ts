import { BrowserWindow, app, session, shell } from "electron";
import { send } from "./ipc";
import { join } from "node:path";

const DEV_URL = process.env["ELECTRON_RENDERER_URL"];
const CONVEX_URL = import.meta.env.MAIN_VITE_CONVEX_URL;
const CONVEX_SITE_URL = import.meta.env.MAIN_VITE_CONVEX_SITE_URL;

/** The only origin the renderer may show. Dev is the Vite server; packaged is file://. */
function appOrigin(): string {
  return DEV_URL !== undefined ? new URL(DEV_URL).origin : "file://";
}

function csp(): string {
  const connect = [
    "'self'",
    CONVEX_URL,
    CONVEX_URL.replace(/^https/, "wss"),
    CONVEX_SITE_URL,
    "https://*.ingest.sentry.io",
    "https://*.ingest.de.sentry.io",
    "https://eu.i.posthog.com",
    // Live dictation is the one call that does not go through Convex: the
    // realtime socket is opened straight from the renderer with a short-lived
    // single-use token, so its origin has to be named here. TTS and batch
    // transcription both proxy through the backend, which is why this was the
    // first ElevenLabs origin the policy ever needed.
    "wss://api.elevenlabs.io",
    ...(DEV_URL !== undefined ? ["ws://localhost:*", "http://localhost:*"] : []),
  ].join(" ");
  // Vite's React refresh preamble is an inline script in dev; never in a build.
  const script = DEV_URL !== undefined ? "'self' 'unsafe-inline'" : "'self'";
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connect}`,
    "img-src 'self' data: blob: https:",
    // Read-aloud plays TTS audio through a blob: URL (both the MediaSource and
    // plain-<audio> paths); without this it falls back to default-src 'self',
    // which silently blocks the blob and surfaces as "no supported source".
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");
}

export function installSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [csp()] },
    });
  });
}

let quitting = false;
app.on("before-quit", () => {
  quitting = true;
});

export function createMainWindow(startHidden: boolean): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 480,
    minHeight: 400,
    show: false,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      // A capture started by hotkey keeps running with the window hidden, and
      // Chromium throttles timers in hidden windows hard enough to starve the
      // audio graph.
      backgroundThrottling: false,
      // PRD §6.2, verbatim.
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  if (!startHidden) win.once("ready-to-show", () => win.show());

  win.on("enter-full-screen", () => send(win, "window:fullscreen", { fullscreen: true }));
  win.on("leave-full-screen", () => send(win, "window:fullscreen", { fullscreen: false }));

  // PRD §5 F11: closing hides; quitting is explicit (tray or ⌘Q).
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  // PRD §6.2: nothing navigates away, nothing opens a child window. External
  // links go to the system browser after an https allowlist.
  win.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(appOrigin())) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });

  if (DEV_URL !== undefined && !app.isPackaged) {
    void win.loadURL(DEV_URL);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }
  return win;
}
