import { app, Menu, nativeImage, Tray, type BrowserWindow } from "electron";
import { join } from "node:path";

/**
 * PRD §5 F11: resident in the tray, quit only explicitly. `*Template.png`
 * lets macOS recolour the icon for light/dark menu bars.
 */
let current: Tray | null = null;

function icon(name: string): Electron.NativeImage {
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources");
  const image = nativeImage.createFromPath(join(resources, `${name}.png`));
  image.setTemplateImage(true);
  return image;
}

let paused = false;
/** PRD §6.5: greyed while the assistant is paused. Template images tint, so a dimmed icon does it. */
export function setTrayPaused(next: boolean): void {
  paused = next;
  setTrayRecording(false);
}

/** PRD §6.5: an unmissable indicator while the mic is live, even with no window. */
export function setTrayRecording(recording: boolean): void {
  current?.setImage(icon(recording ? "trayRecordingTemplate" : paused ? "trayPausedTemplate" : "trayTemplate"));
  current?.setToolTip(recording ? "Orbit — microphone live" : paused ? "Orbit — paused" : "Orbit");
}

export function createTray(win: () => BrowserWindow | null, signOut: () => Promise<void>): Tray {
  const tray = new Tray(icon("trayTemplate"));
  current = tray;
  tray.setToolTip("Orbit");

  const rebuild = () => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Show Orbit", click: () => show(win()) },
        { type: "separator" },
        {
          label: "Launch at login",
          type: "checkbox",
          checked: app.getLoginItemSettings().openAtLogin,
          enabled: app.isPackaged,
          click: (item) => {
            app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true });
            rebuild();
          },
        },
        { label: "Sign out", click: () => void signOut() },
        { type: "separator" },
        { label: "Quit Orbit", role: "quit" },
      ]),
    );
  };
  rebuild();
  tray.on("click", () => show(win()));
  return tray;
}

export function show(win: BrowserWindow | null): void {
  if (win === null) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
