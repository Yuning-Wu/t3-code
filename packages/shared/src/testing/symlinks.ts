// oxlint-disable effecttsgo/node-builtin-import -- native symlink probe and Windows junction fixtures.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "../HostProcess.ts";

/** Skip symlink fixtures when unsupported; Windows requires Developer Mode or elevation. */
export const symlinksSupported: boolean = (() => {
  let directory: string | undefined;
  try {
    directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-symlink-probe-"));
    NodeFS.symlinkSync(NodePath.join(directory, "target"), NodePath.join(directory, "link"));
    return true;
  } catch {
    return false;
  } finally {
    // Cleanup EPERM/EBUSY must not fail module initialization or decide symlink support.
    try {
      if (directory !== undefined) NodeFS.rmSync(directory, { recursive: true, force: true });
    } catch {}
  }
})();

/** Return a path that traverses a real link, even under an unprivileged Windows test runner. */
export async function createTestLink(target: string, link: string, kind: "file" | "dir") {
  if (HostProcess.Platform.defaultValue() === "win32" && !symlinksSupported) {
    // Junctions can only target directories. Resolve a file through its linked parent.
    const directory = kind === "dir" ? target : NodePath.dirname(target);
    await NodeFS.promises.symlink(directory, link, "junction");
    return kind === "dir" ? link : NodePath.join(link, NodePath.basename(target));
  }
  await NodeFS.promises.symlink(target, link, kind);
  return link;
}
