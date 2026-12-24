// oxlint-disable effecttsgo/node-builtin-import -- Bootstrap runs before the Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const MAC_PAYLOAD_APP_ASAR_ENV = "T3CODE_MAC_PAYLOAD_APP_ASAR";
export const MAC_PAYLOAD_RESOURCES_ENV = "T3CODE_MAC_PAYLOAD_RESOURCES";
export const MAC_PAYLOAD_VERSION_ENV = "T3CODE_MAC_PAYLOAD_VERSION";
export const MAC_NO_PAYLOAD_DELEGATION_ENV = "T3CODE_MAC_NO_PAYLOAD_DELEGATION";

export interface MacPersonalPayloadFs {
  readonly existsSync: (path: string) => boolean;
  readonly readFileSync: (path: string, encoding: BufferEncoding) => string;
  readonly realpathSync: (path: string) => string;
  readonly statSync: (path: string) => {
    readonly isDirectory: () => boolean;
    readonly isFile: () => boolean;
    readonly uid: number;
    readonly mode: number;
    readonly size: number;
  };
}

export interface ResolveMacPersonalPayloadInput {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly resourcesPath: string;
  readonly execPath: string;
  readonly homeDirectory: string;
  readonly uid: number | undefined;
  readonly env: Record<string, string | undefined>;
  readonly fs?: MacPersonalPayloadFs;
}

export interface ResolvedMacPersonalPayload {
  readonly appAsarPath: string;
  readonly resourcesPath: string;
  readonly mainEntryPath: string;
  readonly appVersion: string;
}

function isTrustedOwnerOnlyDirectory(
  fs: MacPersonalPayloadFs,
  dirPath: string,
  uid: number,
): boolean {
  const stat = fs.statSync(dirPath);
  return stat.isDirectory() && stat.uid === uid && (stat.mode & 0o022) === 0;
}

/**
 * Resolves the latest preflight-verified macOS personal release from `~/.t3-fork/current`
 * so daily JS/server/web updates do not mutate `/Applications/T3 Code.app` or invalidate
 * its CDHash-scoped macOS Keychain XARA partition ACLs.
 */
export function resolveMacPersonalPayload(
  input: ResolveMacPersonalPayloadInput,
): ResolvedMacPersonalPayload | null {
  if (
    input.platform !== "darwin" ||
    !input.isPackaged ||
    input.uid === undefined ||
    input.env[MAC_NO_PAYLOAD_DELEGATION_ENV] === "1"
  ) {
    return null;
  }

  const fs = input.fs ?? NodeFS;
  const posix = NodePath.posix;
  try {
    const forkRoot = posix.join(input.homeDirectory, ".t3-fork");
    if (!fs.existsSync(forkRoot) || !isTrustedOwnerOnlyDirectory(fs, forkRoot, input.uid)) {
      return null;
    }

    const currentLink = posix.join(forkRoot, "current");
    if (!fs.existsSync(currentLink)) {
      return null;
    }

    const releaseDir = fs.realpathSync(currentLink);
    if (!isTrustedOwnerOnlyDirectory(fs, releaseDir, input.uid)) {
      return null;
    }

    const installedAppDir = fs.realpathSync(posix.resolve(input.resourcesPath, "../.."));
    const releasesRoot = posix.join(fs.realpathSync(forkRoot), "releases");
    if (installedAppDir.startsWith(`${releasesRoot}${posix.sep}`)) {
      return null;
    }

    const payloadAppDir = fs.realpathSync(
      posix.join(releaseDir, "desktop-out", "mac-arm64", "Yo Workbench.app"),
    );
    if (
      payloadAppDir === installedAppDir ||
      !isTrustedOwnerOnlyDirectory(fs, payloadAppDir, input.uid)
    ) {
      return null;
    }

    const payloadExecPath = posix.join(
      payloadAppDir,
      "Contents",
      "MacOS",
      posix.basename(input.execPath),
    );
    const hostExecStat = fs.statSync(input.execPath);
    const payloadExecStat = fs.statSync(payloadExecPath);
    if (
      !hostExecStat.isFile() ||
      !payloadExecStat.isFile() ||
      payloadExecStat.uid !== input.uid ||
      hostExecStat.size !== payloadExecStat.size
    ) {
      return null;
    }

    const payloadResources = posix.join(payloadAppDir, "Contents", "Resources");
    const payloadAppAsar = posix.join(payloadResources, "app.asar");
    const payloadMainEntry = posix.join(
      payloadAppAsar,
      "apps",
      "desktop",
      "dist-electron",
      "main.cjs",
    );
    const payloadPkgPath = posix.join(payloadAppAsar, "package.json");
    if (!fs.existsSync(payloadMainEntry) || !fs.existsSync(payloadPkgPath)) {
      return null;
    }

    const parsed: unknown = JSON.parse(fs.readFileSync(payloadPkgPath, "utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("name" in parsed) ||
      parsed.name !== "yo-workbench" ||
      !("version" in parsed) ||
      typeof parsed.version !== "string" ||
      parsed.version.trim().length === 0
    ) {
      return null;
    }

    return {
      appAsarPath: payloadAppAsar,
      resourcesPath: payloadResources,
      mainEntryPath: payloadMainEntry,
      appVersion: parsed.version.trim(),
    };
  } catch {
    return null;
  }
}
