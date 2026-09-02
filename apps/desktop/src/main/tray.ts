import { app, Menu, nativeImage, Tray, type BrowserWindow } from "electron";
import { join } from "node:path";

/**
 * PRD §5 F11: resident in the tray, quit only explicitly. `*Template.png`
 * lets macOS recolour the icon for light/dark menu bars.
 */
export function createTray(win: () => BrowserWindow | null, signOut: () => Promise<void>): Tray {
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources");
  const icon = nativeImage.createFromPath(join(resources, "trayTemplate.png"));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);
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
