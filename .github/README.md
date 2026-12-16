# Yo Workbench

Unofficial personal fork based on the [T3 Code source](https://github.com/pingdotgg/t3code). Independent of T3 Tools, Inc. This repository distributes source only. See the [MIT license](../LICENSE) and [upstream trademark policy](../TRADEMARK.md).

## Local macOS build

The Apple Silicon build installs as **Yo Workbench** with its own bundle identifier, `com.yuningwu.yoworkbench`. Its Electron profile and local server data live in `~/Library/Application Support/yo-workbench` and `~/Library/Application Support/yo-workbench-data` respectively. The server scans for a free port starting at 3873. The app leaves the existing `t3` command, production `t3code://` links and official installation in place. Clerk sign-in uses `t3code-dev://`, which may conflict with an upstream development build. It does not import history or install updates from the upstream release feed.

Use the [development guide](../docs/operations/00_development.md) to prepare the toolchain. To include T3 Connect, use the [public configuration](../docs/operations/02_connect-setup.md) from `.env.example` before building. Sign in separately for this environment. Build locally with `node scripts/build-desktop-artifact.ts --platform mac --arch arm64 --target dir`. Rebuild after reviewing and integrating source updates.

## Keyboard shortcuts

On the `personal` branch, open **Settings → Keybindings → Add keybinding** and search for **Archive thread**. Choose an unused shortcut. No key is assigned by default.

Use **Thread: Settle** to keep a conversation searchable. Use **Archive thread** to move an idle conversation to **Settings → Archive**. It follows the same confirmation setting and undo behavior as the conversation menu. See the [keybinding guide](../docs/user/keybindings.md).

## Branches

- [main](https://github.com/Yuning-Wu/yo-workbench/tree/main) tracks upstream main without personal commits.
- [personal](https://github.com/Yuning-Wu/yo-workbench/tree/personal) contains the changes used for local development. [Compare the branches](https://github.com/Yuning-Wu/yo-workbench/compare/main...personal).

Review incoming changes before merging `origin/main` into `personal`. Follow the [development guide](../docs/operations/00_development.md) to run with isolated data. Run `vp run check:changed` before pushing.
