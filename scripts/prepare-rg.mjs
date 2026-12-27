// Filtered installs can run the root prepare hook without installing scripts' dependencies.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// Both hoisted Cursor SDKs declare the same bin. On a Windows install shared with WSL,
// pnpm can point even the PowerShell and cmd launchers at the Linux ELF.
const windows = "@cursor/sdk-win32-x64/bin/rg.exe";
const linux = "@cursor/sdk-linux-x64/bin/rg";
const modules = NodePath.resolve("node_modules");

if (
  NodePath.sep === "\\" &&
  NodeFS.existsSync(NodePath.join(modules, windows)) &&
  NodeFS.existsSync(NodePath.join(modules, linux))
) {
  const launchers = {
    "rg.cmd": `@"%~dp0..\\${windows.replaceAll("/", "\\")}" %*\r\n`,
    "rg.ps1": `$rg = "$PSScriptRoot/../${windows}"
if ($MyInvocation.ExpectingInput) { $input | & $rg @args } else { & $rg @args }
exit $LASTEXITCODE
`,
    rg: `#!/bin/sh
case "$(command -p uname -s)" in
  Linux) exec "$(command -p dirname "$0")/../${linux}" "$@" ;;
  *) exec "$(command -p dirname "$0")/../${windows}" "$@" ;;
esac
`,
  };

  for (const [name, launcher] of Object.entries(launchers)) {
    const file = NodePath.join(modules, ".bin", name);
    if (!NodeFS.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const current = NodeFS.readFileSync(file, "utf8");
    if (current === launcher || !/@cursor[\\/]sdk-(linux|win32)-x64[\\/]bin[\\/]rg/.test(current))
      continue;
    NodeFS.writeFileSync(file, launcher);
  }
}
