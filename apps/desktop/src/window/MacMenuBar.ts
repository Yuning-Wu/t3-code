import * as Electron from "electron";
import { msg } from "gt-i18n";
import { m } from "../i18n/messages.ts";

// A single status item outlives each main window. Auxiliary windows and the startup
// splash must never change Dock visibility.
export function createMacMenuBar(iconPath: string, open: () => void) {
  const icon = Electron.nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) throw new Error("Missing Yo Workbench menu bar icon");
  icon.setTemplateImage(true);
  const tray = new Electron.Tray(icon);
  const appName = "Yo Workbench";
  // A normal Finder launch keeps the Dock icon even when the last window closes.
  const hideOnClose = Electron.app.commandLine.hasSwitch("hide-dock-on-close");
  tray.setToolTip(appName);
  tray.on("click", open);
  tray.on("right-click", () => {
    tray.popUpContextMenu(
      Electron.Menu.buildFromTemplate([
        { label: appName, click: open },
        { type: "separator" },
        { role: "quit", label: m(msg`Quit ${{ appName }}`) },
      ]),
    );
  });
  return {
    mainOpened: async () => {
      const dock = Electron.app.dock;
      if (hideOnClose && dock && !dock.isVisible()) await dock.show();
    },
    mainClosed: () => {
      if (hideOnClose && !tray.isDestroyed()) Electron.app.dock?.hide();
    },
    dispose: () => tray.destroy(),
  };
}
