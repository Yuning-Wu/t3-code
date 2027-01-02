#!/bin/sh
# Standalone bootstrap for the optional macOS extension. No T3 workspace build needed.
set -eu
umask 077
src=$(CDPATH= cd "$(dirname "$0")/playwright" && pwd)
dest="$HOME/.local/share/t3-playwright"
if [ -e "$dest" ] || [ -L "$dest" ]; then
  echo "Existing installation left intact: $dest" >&2
  echo "Compare it with $src before updating. See README.md." >&2
  exit 1
fi
node_bin=$(node -p 'process.execPath')
"$node_bin" -e 'if (Number(process.versions.node.split(".")[0]) < 22) throw Error("Use Node 22 or later")'
mkdir -p "$HOME/.local/share"
stage=$(mktemp -d "$HOME/.local/share/.t3-playwright.XXXXXX")
trap 'rm -rf "$stage"' EXIT
trap 'exit 1' HUP INT TERM
cp "$src/"*.mjs "$src/"*.cjs "$src/package-lock.json" "$src/start" "$src/tabs.md" "$stage/"
printf '%s\n' "$node_bin" > "$stage/node-path"
chmod 700 "$stage/start"
(
  cd "$stage"
  # The standalone lockfile already carries the root dependency manifest.
  "$node_bin" -e 'require("node:fs").writeFileSync("package.json", JSON.stringify(require("./package-lock.json").packages[""]))'
  npm ci --ignore-scripts --no-fund --no-audit
  "$node_bin" --test verify-tabs.mjs verify-release.mjs verify-reconcile.mjs
  "$node_bin" node_modules/@playwright/mcp/cli.js --version
)
mv "$stage" "$dest"
echo "Register $dest/start in T3 with enabled=false. See README.md for pairing."
