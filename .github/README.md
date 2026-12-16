# Yo Workbench

Unofficial personal fork based on the [T3 Code source](https://github.com/pingdotgg/t3code). Independent of T3 Tools, Inc. This repository distributes source only. See the [MIT license](../LICENSE) and [upstream trademark policy](../TRADEMARK.md).

## Keyboard shortcuts

On the `personal` branch, open **Settings → Keybindings → Add keybinding** and search for **Archive thread**. Choose an unused shortcut. No key is assigned by default.

Use **Thread: Settle** to keep a conversation searchable. Use **Archive thread** to move an idle conversation to **Settings → Archive**. It follows the same confirmation setting and undo behavior as the conversation menu. See the [keybinding guide](../docs/user/keybindings.md).

## Branches

- [main](https://github.com/Yuning-Wu/yo-workbench/tree/main) tracks upstream main without personal commits.
- [personal](https://github.com/Yuning-Wu/yo-workbench/tree/personal) contains the changes used for local development. [Compare the branches](https://github.com/Yuning-Wu/yo-workbench/compare/main...personal).

Review incoming changes before merging `origin/main` into `personal`. Follow the [development guide](../docs/operations/00_development.md) to run with isolated data. Run `vp run check:changed` before pushing.
