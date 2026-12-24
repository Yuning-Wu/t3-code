// oxlint-disable effecttsgo/node-builtin-import -- Tests pure pre-Effect bootstrap path resolution with virtual filesystem fixtures.
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";

import {
  MAC_NO_PAYLOAD_DELEGATION_ENV,
  type MacPersonalPayloadFs,
  resolveMacPersonalPayload,
} from "./macPersonalPayload.ts";

interface VirtualEntry {
  readonly kind: "dir" | "file";
  readonly uid: number;
  readonly mode: number;
  readonly size: number;
  readonly content?: string;
  readonly realpath?: string;
}

function makeVirtualFs(entries: Record<string, VirtualEntry>): MacPersonalPayloadFs {
  const norm = (p: string) => p.replaceAll("\\", "/").replace(/\/+$/, "");
  const table = new Map(Object.entries(entries).map(([k, v]) => [norm(k), v]));
  const resolveReal = (p: string): string => {
    const entry = table.get(norm(p));
    if (!entry) {
      throw new Error(`ENOENT: ${p}`);
    }
    return entry.realpath ? norm(entry.realpath) : norm(p);
  };
  return {
    existsSync: (p) => table.has(norm(p)),
    realpathSync: resolveReal,
    readFileSync: (p) => {
      const entry = table.get(resolveReal(p));
      if (!entry || entry.kind !== "file" || entry.content === undefined) {
        throw new Error(`ENOENT: ${p}`);
      }
      return entry.content;
    },
    statSync: (p) => {
      const entry = table.get(resolveReal(p));
      if (!entry) {
        throw new Error(`ENOENT: ${p}`);
      }
      return {
        isDirectory: () => entry.kind === "dir",
        isFile: () => entry.kind === "file",
        uid: entry.uid,
        mode: entry.mode,
        size: entry.size,
      };
    },
  };
}

function baseFixture(overrides?: Record<string, VirtualEntry>): Record<string, VirtualEntry> {
  const releaseApp = "/Users/yo/.t3-fork/releases/b934a9d1/desktop-out/mac-arm64/Yo Workbench.app";
  const asar = `${releaseApp}/Contents/Resources/app.asar`;
  return {
    "/Applications/T3 Code.app": { kind: "dir", uid: 502, mode: 0o755, size: 0 },
    "/Applications/T3 Code.app/Contents/MacOS/Yo Workbench": {
      kind: "file",
      uid: 502,
      mode: 0o755,
      size: 123456,
    },
    "/Users/yo/.t3-fork": { kind: "dir", uid: 502, mode: 0o755, size: 0 },
    "/Users/yo/.t3-fork/releases": { kind: "dir", uid: 502, mode: 0o755, size: 0 },
    "/Users/yo/.t3-fork/current": {
      kind: "dir",
      uid: 502,
      mode: 0o755,
      size: 0,
      realpath: "/Users/yo/.t3-fork/releases/b934a9d1",
    },
    "/Users/yo/.t3-fork/releases/b934a9d1": { kind: "dir", uid: 502, mode: 0o755, size: 0 },
    [releaseApp]: { kind: "dir", uid: 502, mode: 0o755, size: 0 },
    [`${releaseApp}/Contents/MacOS/Yo Workbench`]: {
      kind: "file",
      uid: 502,
      mode: 0o755,
      size: 123456,
    },
    [`${asar}/apps/desktop/dist-electron/main.cjs`]: {
      kind: "file",
      uid: 502,
      mode: 0o644,
      size: 100,
      content: "// main",
    },
    [`${asar}/package.json`]: {
      kind: "file",
      uid: 502,
      mode: 0o644,
      size: 80,
      content: JSON.stringify({ name: "yo-workbench", version: "0.1.17" }),
    },
    ...overrides,
  };
}

describe("resolveMacPersonalPayload", () => {
  it("delegates to ~/.t3-fork/current when owner-only and ABI-compatible", () => {
    const resolved = resolveMacPersonalPayload({
      platform: "darwin",
      isPackaged: true,
      resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
      execPath: "/Applications/T3 Code.app/Contents/MacOS/Yo Workbench",
      homeDirectory: "/Users/yo",
      uid: 502,
      env: {},
      fs: makeVirtualFs(baseFixture()),
    });

    assert.isNotNull(resolved);
    assert.strictEqual(resolved?.appVersion, "0.1.17");
    assert.strictEqual(
      resolved?.appAsarPath.replaceAll("\\", "/"),
      NodePath.posix.join(
        "/Users/yo/.t3-fork/releases/b934a9d1/desktop-out/mac-arm64/Yo Workbench.app",
        "Contents/Resources/app.asar",
      ),
    );
  });

  it("refuses delegation when release directory is group- or world-writable", () => {
    const resolved = resolveMacPersonalPayload({
      platform: "darwin",
      isPackaged: true,
      resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
      execPath: "/Applications/T3 Code.app/Contents/MacOS/Yo Workbench",
      homeDirectory: "/Users/yo",
      uid: 502,
      env: {},
      fs: makeVirtualFs(
        baseFixture({
          "/Users/yo/.t3-fork/releases/b934a9d1": {
            kind: "dir",
            uid: 502,
            mode: 0o775,
            size: 0,
          },
        }),
      ),
    });

    assert.isNull(resolved);
  });

  it("falls back to embedded bundle when Electron binary size differs or opt-out env is set", () => {
    const releaseExec =
      "/Users/yo/.t3-fork/releases/b934a9d1/desktop-out/mac-arm64/Yo Workbench.app/Contents/MacOS/Yo Workbench";
    const mismatch = resolveMacPersonalPayload({
      platform: "darwin",
      isPackaged: true,
      resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
      execPath: "/Applications/T3 Code.app/Contents/MacOS/Yo Workbench",
      homeDirectory: "/Users/yo",
      uid: 502,
      env: {},
      fs: makeVirtualFs(
        baseFixture({
          [releaseExec]: { kind: "file", uid: 502, mode: 0o755, size: 999999 },
        }),
      ),
    });
    assert.isNull(mismatch);

    const optedOut = resolveMacPersonalPayload({
      platform: "darwin",
      isPackaged: true,
      resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
      execPath: "/Applications/T3 Code.app/Contents/MacOS/Yo Workbench",
      homeDirectory: "/Users/yo",
      uid: 502,
      env: { [MAC_NO_PAYLOAD_DELEGATION_ENV]: "1" },
      fs: makeVirtualFs(baseFixture()),
    });
    assert.isNull(optedOut);
  });
});
