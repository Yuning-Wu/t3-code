import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

type Host = Pick<
  DesktopEnvironment.DesktopEnvironment["Service"],
  "platform" | "isPackaged" | "path" | "appRoot" | "homeDirectory"
>;
type Files = Pick<FileSystem.FileSystem, "readFileString" | "realPath" | "stat">;

const commit = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/));
const readPackage = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ name: Schema.Literal("t3code-personal"), t3codeCommitHash: commit }),
  ),
);
const readRelease = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ commit, desktopInstalled: Schema.String })),
);

// Capture once: the junction in appRoot can change underneath the running Electron process.
export const runningPersonalCommit = (host: Host, fs: Files) =>
  host.isPackaged && host.platform === "win32"
    ? fs.readFileString(host.path.join(host.appRoot, "package.json")).pipe(
        Effect.flatMap(readPackage),
        Effect.map((pkg) => pkg.t3codeCommitHash),
        Effect.orElseSucceed(() => null),
      )
    : Effect.succeed(null);

// The deployer publishes this receipt after a healthy cutover. Neither a staged build
// nor a path from the renderer or the receipt is a launch target.
export const personalDesktopUpdate = Effect.fn("desktop.updates.personal")(
  function* (host: Host, fs: Files) {
    if (host.platform !== "win32" || !host.isPackaged) return null;
    const { path, homeDirectory } = host;
    const receipt = path.join(homeDirectory, ".t3-fork", "state", "current-release.json");
    const release = yield* fs.readFileString(receipt).pipe(Effect.flatMap(readRelease));
    const versions = path.resolve(host.appRoot, "../../..");
    const target = path.join(versions, "main-" + release.commit.slice(0, 8));
    if (
      path.basename(versions) !== "versions" ||
      path.basename(path.dirname(versions)) !== "t3code-personal" ||
      path.relative(target, release.desktopInstalled) !== ""
    ) {
      return null;
    }

    const exe = "T3 Code.exe";
    const execPath = path.join(target, exe);
    const current = yield* fs.realPath(path.join(versions, "current"));
    if (
      path.relative(target, current) !== "" ||
      path.relative(execPath, yield* fs.realPath(execPath)) !== "" ||
      (yield* fs.stat(execPath)).type !== "File"
    ) {
      return null;
    }
    const manifest = path.join(target, "resources", "app.asar", "package.json");
    const pkg = yield* fs.readFileString(manifest).pipe(Effect.flatMap(readPackage));
    return pkg.t3codeCommitHash === release.commit ? { commit: release.commit, execPath } : null;
  },
  Effect.orElseSucceed(() => null),
);
