# Closure

**Unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code). Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.** 与《明日方舟》官方无关。保留[上游 MIT 许可证](../LICENSE)和[商标政策](../TRADEMARK.md)。个人安装沿用原图标；代码许可不涵盖第三方图像，公开分发前需另核实图像授权。

## 个人版安装与升级

Windows 和 Mac 由每台机器的个人发布器根据提交更新。程序、配置路径和协议标识继续兼容已有安装。Windows 后台切换成功后，支持新版入口的旧窗口会显示「重启以更新」，也可下次启动生效。不要用官方升级命令覆盖个人版。打包时只在**可丢弃的构建副本**中运行 `CLOSURE_STAGING=1 node scripts/closure-brand.ts desktop`，它同步处理原有界面文案和翻译键；开发目录不运行此步骤。

安卓首选主客户端（ARM64），与原版独立安装。登录原 T3 账号会自动添加该账号下的机器，仍可单独扫码直连。启用新设备审批的主机需要已有设备批准。打开 [Closure Android](https://github.com/Yuning-Wu/t3-code/actions/workflows/closure-android.yml) 在 main 手动创建草稿；不会随提交发布。先在 Actions secrets 配置 `CLOSURE_ANDROID_KEYSTORE_BASE64`、`CLOSURE_ANDROID_KEYSTORE_PASSWORD`、`CLOSURE_ANDROID_KEY_ALIAS`、`CLOSURE_ANDROID_KEY_PASSWORD`，妥善保管同一签名。工作流构建、签名并验证 APK，附上校验值和许可证。草稿不等于发布，测试包、素材和权限检查完成后再决定是否分发。新版本从本仓库 GitHub Releases 检查；可在「设置 → 关于」手动检查，下载后选择更新，沿用 Closure 签名和配置，不使用上游商店或 OTA。

发行工作流只从上游示例取公开的登录和中继配置。Closure 的个人推送独立于上游通知服务，公开 APK 不含个人 Firebase 配置。

### 可选：Android 个人提醒

- 在自己的 Firebase 项目添加 Android 应用 `com.yuningwu.closure`，启用 Cloud Messaging API (HTTP v1)。为发送端创建只用于推送的服务账号（所需权限 `cloudmessaging.messages.create`）。不要把服务账号密钥放进应用、仓库或 CI。
- 在一台个人主机的 ServerSecretStore 放入两个 UTF-8 JSON：`closure-fcm-service-account` 为该服务账号的 JSON，`closure-fcm-client` 只含同项目 Android 应用的 `apiKey`、`appId`、`projectId` 和 `senderId`（项目编号字符串）。开启主机新设备审批，登录同一 T3 账号，批准手机。无需打开向上游发布活动。
- 手机上打开「设置 → 通知」，选择已配置的主机并确认。只接收该主机的审批、提问及运行结果提醒，点开进入会话；不转发对话内容，不提供实时进度卡片。一台主机登记一部手机，登记有效期 7 天，使用应用联网续期。在应用里关闭可停止本机提醒；在主机撤销设备授权可停止发送。

## 新 Mac 安装

克隆默认分支后，可直接告诉 Agent「按仓库的 [Chrome 迁移指南](../docs/operations/chrome-macos/README.md)恢复原生扩展和按需启用的 Playwright，配置只读 upstream，并用临时页验收」。本机配对和钥匙串凭据需要在新设备上设置。

## Local macOS build

The Apple Silicon build creates **Closure.app** with its own bundle identifier, `com.yuningwu.yoworkbench`. Its Electron profile and local server data live in `~/Library/Application Support/yo-workbench` and `~/Library/Application Support/yo-workbench-data` respectively. The server scans for a free port starting at 3873. Keep this build in a separate folder if the official app is already installed under the same name. The existing `t3` command and production `t3code://` links are unchanged. Clerk sign-in uses `t3code-dev://`, which may conflict with an upstream development build. It does not import history or install updates from the upstream release feed.

Use the [development guide](../docs/operations/00_development.md) to prepare the toolchain. To include T3 Connect, use the [public configuration](../docs/operations/02_connect-setup.md) from `.env.example` before building. Sign in separately for this environment. Build locally with `node scripts/build-desktop-artifact.ts --platform mac --arch arm64 --target dir`. Rebuild after reviewing and integrating source updates.

## 工作信箱和助理

**只想打开独立工作台，不必先配对 T3。** 在手机「设置 → 连接」或网页、桌面「设置 → 通用 → 侧栏」填写「Swarm 服务地址」（独立的 HTTPS 地址，不带登录信息、查询或片段）。会话列表会常驻「Swarm 清单」和「Swarm 助手」两个浏览器入口，连不上任何环境也能打开。地址只保存在本机；首次访问需在工作台单独申请设备授权。清空地址只隐藏入口，不撤销浏览器授权。

下面是另一种用法：连接 T3 后，在应用内处理会话、交办和审批。

在会话列表上方打开「工作信箱」，先看「待我处理」里的提问、审批和需要你复核的工作。入口数字只统计这些事项。信箱按「待我处理」「今日计划」「版本需求」的顺序自动展开第一个非空分组。「版本需求」集中显示带有 Lark 版本的在办工作，每项都标明状态。已在前两组、排队或已完成的工作不会重复显示。其余分组按需展开，组内保留服务端的工作顺序。点「打开会话」回到原处，迁移事项可通过旧机链接打开，已关联的任务也能直接在 Notion 查看。查看信箱不会创建助理会话或调用模型。

按机器或项目筛选时，信箱只显示相应范围的事项。筛选项目时会隐藏无法确定所属项目的事项。未启用助理时，原有「等你处理」入口继续汇总各机器上的待答和审批，没有事项或提示时隐藏。

要显示 Swarm 汇总的待处理事项和 Notion 入口，只在 Swarm 跟踪的那套 T3 服务上设置 `T3CODE_SWARM_SOCKET`，值为机主专用 Unix socket 的绝对路径。客户端需具备 `terminal:operate` 权限。

要同时显示工作分组和独立的「工作助理」入口，在同一机主的 Swarm 和 T3 服务设置相同的 `T3CODE_SWARM_ASSISTANT_THREAD`，使用独立、未占用且固定的 UUID。客户端还需具备会话读写权限。首次点开「工作助理」在临时项目创建一个空对话，后续设备复用。可以直接提问或交办，也可以勾选事项，发送时只附上事项编号。右侧箭头打开原处。审批和其他主机的待答直接打开原会话。

助理侧重沟通、规划和协调。看板独立更新，聊天不会自动带入工作清单。问全局或排优先级时，助理分页读完当前工作目录，问具体事项时只查相关内容。普通讨论不会变成交办，授权内的轻量查证可以当场完成。

明确交办后，已有工作找原执行者继续。新工作需要持续推进，或查证时发现需要深入调查、处理大量材料，助理会把后续交给独立执行会话。执行者管理子任务，主聊给出真实会话链接，不等执行结束。工作信息仅供参考，不授予执行权限。

助理沿用当前对话，手动清空上下文后不带入旧对话。显式记忆由 Swarm 维护。助理启用时禁止把入口会话归档或删除。要移除它，先取消两端的助理设置并空闲重启，再从普通会话列表管理。桌面和自托管网页使用本仓前端，手机需要本仓构建的应用。

## Keyboard shortcuts

Open **Settings → Keybindings → Add keybinding** and search for **Archive thread**. Choose an unused shortcut. No key is assigned by default.

Use **Thread: Settle** to keep a conversation searchable. Use **Archive thread** to move an idle conversation to **Settings → Archive**. It follows the same confirmation setting and undo behavior as the conversation menu. See the [keybinding guide](../docs/user/keybindings.md).

## 分支与同步

日常开发用自己的 [main](https://github.com/Yuning-Wu/t3-code/tree/main)。旧的 `personal` 保留作迁移前的快照。每次完成改动按 [AGENTS.md](../AGENTS.md) 测试、提交并及时推送到 `origin/main`。从临时分支开发时，先把已验证的改动合入本地 `main`。推送被拒绝时先获取并整合远端改动，重新检查，禁止强推。

新克隆只自带 `origin`。先用 `git remote -v` 核对其读写目标都是 `Yuning-Wu/t3-code`。仅在缺少 `upstream` 时执行第一行。已有同名远端须确认它指向 `pingdotgg/t3code` 再继续。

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

仅在一台 Mac 上用 launchd 每天 04:30 执行[同步脚本](../docs/operations/upstream-macos/sync.py)。不需要启动 T3。不要另设 T3 定时任务或 `gh repo sync`。迁移前先停用旧机的计划，确认没有正在运行的同步。

仓库放在 `~/projects/t3-code`。在 launchd 可用的路径下准备仓库指定的 Node、pnpm、可非交互访问 GitHub 的 Git 和已用 ChatGPT 登录的 Codex CLI。可放入 `~/.local/share/yo-workbench-sync/bin`。在仓库根目录运行以下命令。

```sh
/usr/bin/python3 -B docs/operations/upstream-macos/verify.py
/usr/bin/python3 -B docs/operations/upstream-macos/install.py
launchctl print "gui/$(id -u)/com.yo.yo-workbench-sync"
```

安装程序先预演，再复制脚本并注册当前用户的 LaunchAgent。源文件变化后需重新安装。停用时先确认任务空闲，再执行 `launchctl bootout "gui/$(id -u)/com.yo.yo-workbench-sync"`，永久停用还需移除 `~/Library/LaunchAgents/com.yo.yo-workbench-sync.plist`。

用 `/usr/bin/python3 -u ~/.local/share/yo-workbench-sync/sync.py --preview` 获取两个 main 并预演，不调用 AI、推送或快进。实际运行遇到 Git 冲突才调用 Codex 编辑冲突文件。脚本检查其他定制补丁，运行测试和串行检查，核对双亲与远端后推送。无冲突时远端正常前进会重新集成和验证一次。检查失败、需要取舍或再次并发时保留隔离工作区，查看 `~/Library/Logs/yo-workbench-sync/sync.log`。本地有改动时不快进。
