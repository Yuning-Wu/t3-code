import { assert, describe, it } from "@effect/vitest";
import { beforeEach, vi } from "vite-plus/test";

const { getSystemLocaleMock, getUserDefaultMock } = vi.hoisted(() => ({
  getSystemLocaleMock: vi.fn(() => "en-GB"),
  getUserDefaultMock: vi.fn((_key: string) => false),
}));

vi.mock("electron", () => ({
  app: {
    getSystemLocale: getSystemLocaleMock,
  },
  systemPreferences: {
    getUserDefault: getUserDefaultMock,
  },
}));

import * as ElectronApp from "./ElectronApp.ts";

describe("ElectronApp", () => {
  beforeEach(() => {
    getSystemLocaleMock.mockReset();
    getUserDefaultMock.mockReset();
  });

  it("keeps the macOS region override and hour cycle in the locale tag", () => {
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en_GB"), "en-GB");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en-US@rg=nlzzzz", "h12"), "en-NL-u-hc-h12");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en_US@rg=nlzzzz"), "en-NL");
    assert.strictEqual(ElectronApp.toSystemLocaleTag("en-GB", "h23"), "en-GB-u-hc-h23");
  });
  it("applies packaged macOS payload metadata overrides only when both paths are present", () => {
    assert.deepStrictEqual(
      ElectronApp.resolvePackagedMacPayloadOverrides({
        platform: "darwin",
        isPackaged: true,
        env: {
          T3CODE_MAC_PAYLOAD_APP_ASAR: "/Users/yo/.t3-fork/current/app.asar",
          T3CODE_MAC_PAYLOAD_RESOURCES: "/Users/yo/.t3-fork/current/Resources",
          T3CODE_MAC_PAYLOAD_VERSION: "0.1.18",
        },
      }),
      {
        appPath: "/Users/yo/.t3-fork/current/app.asar",
        resourcesPath: "/Users/yo/.t3-fork/current/Resources",
        appVersion: "0.1.18",
      },
    );
    assert.deepStrictEqual(
      ElectronApp.resolvePackagedMacPayloadOverrides({
        platform: "win32",
        isPackaged: true,
        env: {
          T3CODE_MAC_PAYLOAD_APP_ASAR: "/Users/yo/.t3-fork/current/app.asar",
          T3CODE_MAC_PAYLOAD_RESOURCES: "/Users/yo/.t3-fork/current/Resources",
        },
      }),
      {},
    );
  });
});
