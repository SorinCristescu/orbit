import { app } from "electron";
import updater from "electron-updater";

/**
 * PLAN task 44: GitHub Releases via electron-updater. Checks once at launch
 * and every 6 h; downloads in the background and installs on quit. Never
 * runs in dev, where there is nothing signed to update to.
 */
export function startUpdater(): void {
  if (!app.isPackaged) return;
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", (error) => console.warn("[updater]", error.message));
  const check = () => void autoUpdater.checkForUpdatesAndNotify().catch(() => undefined);
  check();
  setInterval(check, 6 * 60 * 60_000).unref();
}
