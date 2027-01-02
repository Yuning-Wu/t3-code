# 在新 Mac 上恢复 T3 的 Chrome 控制

适用于这个 fork 的 `main` 分支和本机 Codex。日常操作通过 ChatGPT 原生扩展复用 Chrome 登录态。只有明确指定 Playwright 或需要抓取网络请求等额外能力时才启用 Playwright MCP。不改变 T3 内置预览。

克隆后，在这台 Mac 的 T3 对话中发送下面这句话。

> 按 docs/operations/chrome-macos/README.md 安装并验证 Chrome 控制。默认使用原生扩展，配好 Playwright 备用通道并保持停用。保留已有配置，只用临时测试页。需要本人配对时告诉我具体步骤，不要索取或输出令牌。

如需把每日源码同步迁到这台 Mac，按[定时同步](../../../.github/README.md#定时同步)单独安装。Chrome 安装不会创建同步任务。

仓库已包含可露希尔图标，克隆后即可使用。需要本机覆盖时，可将对应文件放到 `~/.t3-fork/` 下。`custom-icon.icns` 用于 Mac 目录版打包，`custom-icon.png` 用于 Mac Dock 和 Mac / Windows 启动页，`custom-icon.ico` 用于 Windows 窗口和快捷方式。应用和侧栏统一显示 Closure，保留独立的包标识和数据目录。原安装路径不变；使用本机签名时，请核对[个人签名工具](../signing-macos/README.md)已支持 `Closure.app`。若已安装官方同名应用，请分目录存放。

## 1. 准备原生扩展

1. 在运行 Chrome 的 Mac 上执行安装。检查 Google Chrome、ChatGPT.app 和 T3 的 Codex 提供方。通过 ChatGPT 的 Computer use 设置安装并启用官方 Chrome 扩展，完成本机连接。旧机器的登录态、扩展授权和钥匙串不随 Git 迁移。
2. 先检查 T3 对话是否已有 `chrome:control-chrome` 技能和 `node_repl` 的 `js` 工具。已有时直接复用。没有时，先在本机 ChatGPT 桌面端完成 Codex 和 Chrome 初始化，确保 T3 使用同一用户的 Codex 环境。以下是已验证版本的目录布局，升级后先检查实际文件。

```sh
resources="/Applications/ChatGPT.app/Contents/Resources"
plugin="$resources/plugins/openai-bundled/plugins/chrome"
codex_home="${CODEX_HOME:-$HOME/.codex}"
test -x "$resources/cua_node/bin/node_repl" &&
  test -r "$plugin/scripts/browser-client.mjs" &&
  test -r "$plugin/skills/control-chrome/SKILL.md"
```

3. 如果上面的检查通过，且 T3 没有发现技能，在 `$codex_home/skills` 下创建名为 `control-chrome` 的符号链接，目标为 `$plugin/skills/control-chrome`。已有文件或链接先核对，不能覆盖。仅在当前终端设置变量不会改变已经运行的 T3 进程。
4. 若缺少 `node_repl`，检查该用户的 Codex 配置是否已注册官方运行时，浏览器服务路径是否仍指向已安装的版本。优先从官方应用修复插件。配置更新后在新的 T3 对话重新发现工具。不要复制旧机的整个配置、桌面授权管道或其他会话的身份。缺少组件时明确报告，不用远程调试端口代替。
5. 将 [Chrome 规则](./chrome-rules.md) 合并到 `$codex_home/AGENTS.md`。先备份，只替换同名二级标题下的段落，其他规则原样保留。没有同名段落则追加一次。不要把这段规则写入上游 T3 的系统提示。

## 2. 安装备用工具

需要 Node.js 22 或更新版本及 npm。以下命令从仓库根目录执行，无需构建 T3。它把[锁定版本的依赖和辅助文件](./playwright/)安装到当前用户目录，在临时目录完成离线逻辑测试后才放到正式位置。不会打开 Chrome、读取钥匙串或修改 T3 设置。

```sh
sh docs/operations/chrome-macos/install-playwright.sh
```

- 安装 Microsoft Playwright Extension。如需配对，由用户在新机本地完成。在「钥匙串访问」创建通用密码，服务名为 `local.t3.playwright-extension`，账户为 `id -un` 的输出，密码为该设备的 Playwright MCP 扩展令牌。已有条目时复用。不要把令牌放入对话、命令参数、配置或 Git。不要启用 shell 跟踪。
- 在 T3 调用 `t3_mcp_servers_read`。若无同名服务器，用 `t3_mcp_server_update` 提交下方参数。把 `<HOME>` 换成本机主目录绝对路径。已有同名配置时核对用途，保留无关参数及项目覆盖，不覆盖其他工具。使用非 Default 配置时，把实际 Chrome 配置目录名放入 `env.T3_CHROME_PROFILE`。

```json
{
  "name": "chrome-devtools",
  "server": {
    "enabled": false,
    "command": "<HOME>/.local/share/t3-playwright/start",
    "args": [],
    "env": {}
  }
}
```

[启动器](./playwright/start)默认启用青色任务组、最后一页关闭后自动断连和 3 分钟空闲超时。按需切换由 Agent 按[操作流程](./playwright/tabs.md)执行，项目优先，完成后恢复开关。若作为独立 ACP 提供方（如 Antigravity `~/.gemini/config/mcp_config.json`）的常驻默认浏览器通道，可在 `env` 中设置 `PLAYWRIGHT_MCP_IDLE_TIMEOUT=5400000`、`PLAYWRIGHT_MCP_RESUME_SESSION=true` 与 `PLAYWRIGHT_MCP_CLOSE_TABS_ON_DISCONNECT=true`，使长任务期内始终复用单组单页并在断开或进程退出时自动清理受管临时页与崩溃孤儿页。工具不可用时报告缺少的环节，不开启 9222，不让两个扩展同时调试同一页。

## 3. 在新对话验收

- 退出 ChatGPT 桌面端后，保持 Chrome 运行。确认 Playwright MCP 仍停用。按官方技能使用 `node_repl` 和 Chrome 插件的 `scripts/browser-client.mjs`，不依赖 `cua_repl`。调用 `nameSession("🔎 T3 · 连接检查")`，仅新开一个临时页访问 [Example Domain](https://example.org/)，核对标题、Learn more 链接和任务组，关闭该页。不要枚举用户标签来做连通性测试。
- 单独测试 Playwright。先确认已配对，再按操作流程临时启用。仅使用此连接新建的空白页，导航到同一测试地址，点击 Learn more，核对最终域名为 `www.iana.org`。关闭测试页后不再调用浏览器工具探活，恢复开关，用 `t3_mcp_servers_read` 核对。若工具只在新会话加载，说明未完成的步骤，不把注册成功当作连接成功。
- 分别报告原生连接、备用连接、临时页清理和最终开关状态。Chrome 意外断开则停止浏览器操作，不自动重启。

## 更新和撤销

`git pull` 更新仓库里的模板。已安装的文件是独立副本。升级时先比较本机版本，等所有任务释放连接，备份原目录后重装，合并本机定制。Node 升级后若路径变化，用 `node -p 'process.execPath'` 的输出更新安装目录的 `node-path`。

撤销时用 T3 工具还原原有 MCP 配置，只移除本次新增的项。恢复原规则段和备份目录，仅移除自己创建的技能链接。不要删除用户的 Chrome 配置、授权或钥匙串条目。
