/* oxlint-disable t3code/no-global-process-runtime -- Bootstrap runs before the Effect runtime. */
import * as NodeOS from "node:os";

import {
  MAC_PAYLOAD_APP_ASAR_ENV,
  MAC_PAYLOAD_RESOURCES_ENV,
  MAC_PAYLOAD_VERSION_ENV,
  resolveMacPersonalPayload,
} from "./macPersonalPayload.ts";

require("./compileCache.cjs");

let delegatedMainEntryPath: string | null = null;

// Set the packaged Mac's home before the desktop and its child processes read config.
if (process.platform === "darwin") {
  const { app } = require("electron") as typeof import("electron");
  if (app.isPackaged) {
    process.env.T3CODE_HOME = `${app.getPath("appData")}/yo-workbench-data`;
    process.env.T3CODE_DISABLE_AUTO_UPDATE = "true";
    delete process.env.T3CODE_PORT;
    delete process.env.VITE_DEV_SERVER_URL;

    const delegated = resolveMacPersonalPayload({
      platform: process.platform,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      execPath: process.execPath,
      homeDirectory: NodeOS.homedir(),
      uid: process.getuid?.(),
      env: process.env,
    });
    if (delegated !== null) {
      process.env[MAC_PAYLOAD_APP_ASAR_ENV] = delegated.appAsarPath;
      process.env[MAC_PAYLOAD_RESOURCES_ENV] = delegated.resourcesPath;
      process.env[MAC_PAYLOAD_VERSION_ENV] = delegated.appVersion;
      delegatedMainEntryPath = delegated.mainEntryPath;
    }
  }
}

if (delegatedMainEntryPath !== null) {
  require(delegatedMainEntryPath);
} else {
  require("./main.cjs");
}
