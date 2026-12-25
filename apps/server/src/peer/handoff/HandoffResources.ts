import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";

import type { ImportedWorkspace } from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadResources from "../../threadResources.ts";
import { MAX_HANDOFF_BUNDLE_BYTES } from "./HandoffGit.ts";
import * as HandoffScratch from "./HandoffScratch.ts";

// Keep plain bundles and scratch archives unchanged. For resources, prefix both archives
// with a version and the workspace length. Old receivers reject this as neither Git nor tar.
const isHandoffError = Schema.is(ThreadHandoffError);
const magic = Buffer.from("T3-resources-v1\n");
const headerSize = magic.length + 4;
type Archive = { readonly bundlePath: string; readonly bundleBytes: number };

export const prepare = Effect.fn("HandoffResources.prepare")(
  function* (
    fs: FileSystem.FileSystem,
    path: Path.Path,
    baseDir: string,
    id: ThreadId,
    outDir: string,
    hasWorkspace: boolean,
  ) {
    const folder = yield* ThreadResources.directory(fs, path, baseDir, id, "lookup");
    if (!folder || !(yield* fs.readDirectory(folder)).length)
      return (archive: Archive) => Effect.succeed(archive);
    if (!hasWorkspace)
      return yield* new ThreadHandoffError({
        reason: "refused",
        message: "Cannot move thread resources without a workspace.",
      });
    return Effect.fn("HandoffResources.wrap")(
      function* (archive: Archive) {
        const resources = yield* HandoffScratch.pack(
          path.dirname(folder),
          folder,
          outDir,
          "resources",
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
        const bundleBytes = headerSize + archive.bundleBytes + resources.bundleBytes;
        if (bundleBytes > MAX_HANDOFF_BUNDLE_BYTES)
          return yield* new ThreadHandoffError({
            reason: "refused",
            message: "Workspace and thread resources exceed the 50 MiB move limit.",
          });
        const header = Buffer.alloc(headerSize);
        header.set(magic);
        header.writeUInt32BE(archive.bundleBytes, magic.length);
        const bundlePath = path.join(outDir, "combined.bin");
        yield* fs.writeFile(
          bundlePath,
          Buffer.concat([
            header,
            yield* fs.readFile(archive.bundlePath),
            yield* fs.readFile(resources.bundlePath),
          ]),
        );
        return { bundlePath, bundleBytes };
      },
      Effect.catchTags({
        PlatformError: (cause) =>
          Effect.fail(
            new ThreadHandoffError({
              reason: "failed",
              message: "Could not package thread resources.",
              cause,
            }),
          ),
      }),
    );
  },
  Effect.mapError((cause) =>
    isHandoffError(cause)
      ? cause
      : new ThreadHandoffError({
          reason: "failed",
          message: "Could not read thread resources.",
          cause,
        }),
  ),
);

export const restore = Effect.fn("HandoffResources.restore")(
  function* (
    fs: FileSystem.FileSystem,
    path: Path.Path,
    baseDir: string,
    id: ThreadId,
    upload: string,
    apply: (workspace: string) => Effect.Effect<ImportedWorkspace, OrchestratorMcpFailure>,
  ) {
    const invalid = new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Could not import the thread resources. Check the archive and destination folder.",
    });
    const header = yield* fs.open(upload).pipe(
      Effect.flatMap((file) => file.readAlloc(headerSize)),
      Effect.scoped,
      Effect.mapError(() => invalid),
    );
    if (Option.isNone(header) || !Buffer.from(header.value).subarray(0, magic.length).equals(magic))
      return yield* apply(upload);
    if (
      header.value.length !== headerSize ||
      Number((yield* fs.stat(upload)).size) > MAX_HANDOFF_BUNDLE_BYTES
    )
      return yield* invalid;
    const bytes = yield* fs.readFile(upload);
    const split = headerSize + Buffer.from(header.value).readUInt32BE(magic.length);
    if (split <= headerSize || split >= bytes.length) return yield* invalid;
    const temp = yield* fs.makeTempDirectoryScoped({ prefix: "t3-resources-" });
    const workspace = path.join(temp, "workspace");
    const resources = path.join(temp, "resources.tar");
    yield* fs.writeFile(workspace, bytes.subarray(headerSize, split));
    yield* fs.writeFile(resources, bytes.subarray(split));
    const folder = yield* ThreadResources.directory(fs, path, baseDir, id, "import").pipe(
      Effect.mapError(() => invalid),
    );
    if (!folder) return yield* invalid;
    const remove = fs.remove(folder, { recursive: true }).pipe(Effect.ignore);
    const result = yield* HandoffScratch.unpack(resources, folder).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.andThen(() => apply(workspace)),
      Effect.onError(() => remove),
    );
    return { ...result, undo: result.undo.pipe(Effect.ensuring(remove)) };
  },
  Effect.scoped,
  Effect.catchTags({
    PlatformError: () =>
      Effect.fail(
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Failed to read the workspace and thread resources.",
        }),
      ),
  }),
);
