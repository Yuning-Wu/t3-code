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

每次在独立工作区集成。先在原仓库执行以下命令，记录两端提交。浅克隆找不到共同祖先时先补足双方历史，不能用 `--allow-unrelated-histories`。

```sh
git fetch origin main
git fetch upstream main
base=$(git rev-parse origin/main)
incoming=$(git rev-parse upstream/main)
git rev-list --left-right --count "$base...$incoming"
```

左侧是 fork 独有提交数。右侧为零就结束。否则在仓库旁创建临时工作区，下列命令逐步执行。预演退出码 1 表示有冲突，检查对应文件后继续实际合并，其他错误先排查。

```sh
integration=$(mktemp -d ../yo-upstream.XXXXXX)
git worktree add --detach "$integration" "$base"
cd "$integration"
git diff --stat "$base...$incoming"
git merge-tree --write-tree --name-only "$base" "$incoming"
git merge --no-ff --no-commit "$incoming"
```

按 [AGENTS.md](../AGENTS.md) 逐处解决冲突并暂存。检查 `git diff --cached "$incoming"` 是否保留全部定制。若需撤销尚未提交的合并，在临时工作区执行 `git merge --abort`。按[开发指南](../docs/operations/00_development.md)安装依赖并测试。先在隔离目录生成合并提交，再以上游为基准检查 fork 的全部差异。以下每步都须成功才继续，远端变化时基于新提交重新集成和验证。

```sh
git diff --cached --check
git commit --no-edit
git merge-base --is-ancestor "$base" HEAD
git merge-base --is-ancestor "$incoming" HEAD
vp run check:changed "$incoming"
git fetch origin main
test "$(git rev-parse origin/main)" = "$base"
git push origin HEAD:refs/heads/main
git rev-parse HEAD
git ls-remote origin refs/heads/main
```

确认远端哈希一致，返回原仓库。仅在本机位于干净的 `main` 时执行 `git merge --ff-only origin/main`。成功后用 `git worktree remove "$integration"` 清理本次工作区。有未提交改动时保留它们，单独安排本机快进。

### 定时同步

在一台常用电脑的 T3 中创建一个每日 04:30（本地时间）的定时任务，名称为「Yo Workbench 每日上游同步」。提示词中填入仓库绝对路径，要求按根目录 AGENTS.md 的同步流程执行并汇报。新机先查同名任务，迁移时停用旧机任务及旧的 `gh repo sync` 计划，避免重复。定时配置不随 Git 复制。运行需要 T3 服务、可用的 Agent、Git 凭据和本地工具链。不要让更新任务自行修改调度。
