require("./compileCache.cjs");

// Set the packaged Mac's home before the desktop and its child processes read config.
// oxlint-disable-next-line t3code/no-global-process-runtime -- Bootstrap runs before the Effect runtime.
if (process.platform === "darwin") {
  const { app } = require("electron") as typeof import("electron");
  if (app.isPackaged) {
    process.env.T3CODE_HOME = `${app.getPath("appData")}/yo-workbench-data`;
    process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
    delete process.env.T3CODE_PORT;
    delete process.env.VITE_DEV_SERVER_URL;
  }
}
require("./main.cjs");
