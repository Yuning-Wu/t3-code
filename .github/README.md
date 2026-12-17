# Yo Workbench

Unofficial personal fork based on the [T3 Code source](https://github.com/pingdotgg/t3code). Independent of T3 Tools, Inc. This repository distributes source only. See the [MIT license](../LICENSE) and [upstream trademark policy](../TRADEMARK.md).

## 新 Mac 安装

克隆默认分支后，可直接告诉 Agent「按仓库的 [Chrome 迁移指南](../docs/operations/chrome-macos/README.md)恢复原生扩展和按需启用的 Playwright，配置只读 upstream，并用临时页验收」。本机配对和钥匙串凭据需要在新设备上设置。

## Local macOS build

The Apple Silicon build installs as **Yo Workbench** with its own bundle identifier, `com.yuningwu.yoworkbench`. Its Electron profile and local server data live in `~/Library/Application Support/yo-workbench` and `~/Library/Application Support/yo-workbench-data` respectively. The server scans for a free port starting at 3873. The app leaves the existing `t3` command, production `t3code://` links and official installation in place. Clerk sign-in uses `t3code-dev://`, which may conflict with an upstream development build. It does not import history or install updates from the upstream release feed.

Use the [development guide](../docs/operations/00_development.md) to prepare the toolchain. To include T3 Connect, use the [public configuration](../docs/operations/02_connect-setup.md) from `.env.example` before building. Sign in separately for this environment. Build locally with `node scripts/build-desktop-artifact.ts --platform mac --arch arm64 --target dir`. Rebuild after reviewing and integrating source updates.

## Keyboard shortcuts

Open **Settings → Keybindings → Add keybinding** and search for **Archive thread**. Choose an unused shortcut. No key is assigned by default.

Use **Thread: Settle** to keep a conversation searchable. Use **Archive thread** to move an idle conversation to **Settings → Archive**. It follows the same confirmation setting and undo behavior as the conversation menu. See the [keybinding guide](../docs/user/keybindings.md).

## 分支与同步

日常开发用自己的 [main](https://github.com/Yuning-Wu/yo-workbench/tree/main)。旧的 `personal` 保留作迁移前的快照。每次完成改动按 [AGENTS.md](../AGENTS.md) 测试、提交并及时推送到 `origin/main`。从临时分支开发时，先把已验证的改动合入本地 `main`。推送被拒绝时先获取并整合远端改动，重新检查，禁止强推。

新克隆只自带 `origin`。先用 `git remote -v` 核对其读写目标都是 `Yuning-Wu/yo-workbench`。仅在缺少 `upstream` 时执行第一行。已有同名远端须确认它指向 `pingdotgg/t3code` 再继续。

```sh
git remote add -t main upstream https://github.com/pingdotgg/t3code.git
git remote set-url --push upstream DISABLED
git config --local remote.pushDefault origin
git branch --set-upstream-to=origin/main main
git remote -v
```

同步上游前确保工作区干净，以下命令逐步执行，遇错停止。浅克隆找不到共同祖先时先补足双方历史，不能用 `--allow-unrelated-histories`。

```sh
git switch main
git fetch origin main
git merge --ff-only origin/main
git fetch upstream main
git rev-list --left-right --count main...upstream/main
git diff --stat main...upstream/main
git merge-tree --write-tree --name-only main upstream/main
```

左右数字依次是本地和上游各自独有的提交数。右侧为零时已同步。`merge-tree` 只预演，有冲突时先审查涉及的文件。决定同步后执行 `git merge --no-ff --no-commit upstream/main`，逐个解决冲突并暂存，保留两边的历史。重点检查桌面应用身份、数据目录、快捷键、构建脚本和本仓库的安装说明。无法确认时用 `git merge --abort` 撤销本次合并。

检查暂存差异，按[开发指南](../docs/operations/00_development.md)验证受影响功能，再完成合并并核对远端。不要把 `main` 重置到上游。

```sh
vp run check:changed origin/main
git commit --no-edit
git merge-base --is-ancestor upstream/main main
git push origin main
git rev-parse main
git ls-remote origin refs/heads/main
```
