import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import * as Schema from "effect/Schema";

class UnsafeResourceDirectory extends Schema.TaggedError<UnsafeResourceDirectory>()(
  "UnsafeResourceDirectory",
  { message: Schema.String },
) {}

// IDs may contain colons, separators or mixed case. Keep distinct names even on Windows.
export const directoryName = (id: ThreadId) => Hex.encode(new TextEncoder().encode(id));

export const root = (path: Path.Path, baseDir: string) => path.join(baseDir, "thread-resources");

export const directory = Effect.fn("ThreadResources.directory")(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  baseDir: string,
  id: ThreadId,
  mode: "lookup" | "create" | "import",
) {
  const parent = root(path, baseDir);
  const folder = path.join(parent, directoryName(id));
  if (mode !== "lookup") yield* fs.makeDirectory(parent, { recursive: true, mode: 0o700 });
  else if (!(yield* fs.exists(parent))) return null;
  if ((yield* fs.lstat(parent)).type !== "Directory")
    return yield* new UnsafeResourceDirectory({ message: "Unsafe thread resource root." });
  if (mode === "import") {
    // Never merge with, overwrite or roll back a previous import's files.
    yield* fs.makeDirectory(folder, { mode: 0o700 });
    return folder;
  }
  if (mode === "create") yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
  else if (!(yield* fs.exists(folder))) return null;
  if (folder === parent || (yield* fs.lstat(folder)).type !== "Directory")
    return yield* new UnsafeResourceDirectory({ message: "Unsafe thread resource directory." });
  return folder;
});
