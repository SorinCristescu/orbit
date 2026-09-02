import { app, BrowserWindow, shell } from "electron";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as auth from "./auth";
import { handle, send } from "./ipc";
import { createMainWindow, installSecurityPolicy } from "./window";

const PROTOCOL = "orbit";

// PRD §6.3 step 1. In dev the binary is Electron itself, so the registration
// must name this script or the OS would launch a bare Electron.
if (process.defaultApp && process.argv[1] !== undefined) {
  app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [join(process.cwd(), process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(PROTOCOL);
}

// Task 18 proper (tray, hide-on-close) comes later; the lock lands now because
// deep links on Windows/Linux arrive via `second-instance` and need it.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;

function focusMain(): void {
  if (mainWindow === null) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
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
  focusMain();
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});
app.on("second-instance", (_event, argv) => {
  const link = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (link !== undefined) handleDeepLink(link);
  focusMain();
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

function registerIpc(): void {
  handle("auth:status", async () => auth.getStatus());
  handle("auth:signIn", () => auth.signIn());
  handle("auth:signOut", () => auth.signOut());
  handle("auth:token", ({ forceRefresh }) => auth.getToken(forceRefresh));
  handle("shell:openExternal", async (url) => {
    if (url.startsWith("https://")) await shell.openExternal(url);
  });
  handle("app:info", async () => ({
    version: app.getVersion(),
    platform: platform(),
    deviceId: await deviceId(),
  }));
  auth.onStatusChange((status) => {
    if (mainWindow !== null) send(mainWindow, "auth:changed", status);
  });
}

void app.whenReady().then(async () => {
  installSecurityPolicy();
  await auth.load();
  registerIpc();
  mainWindow = createMainWindow();
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
