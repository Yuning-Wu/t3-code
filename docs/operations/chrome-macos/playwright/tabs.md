# T3 Code 的 Chrome 标签页

本机 T3 操作真实 Chrome 默认按 `chrome:control-chrome` 技能使用 ChatGPT 原生扩展。仅在用户明确指定 Playwright 或需要原生扩展不具备的调试能力（例如抓取网络请求）时使用以下流程。连接失败本身不触发切换。辅助模块只通过原生扩展的 management 接口整理标签页，禁止两种扩展同时调试同一页。

## 按需启用

1. 用 `t3_mcp_servers_read` 查环境配置。有项目时另传 `projectId` 查项目覆盖。核对 `chrome-devtools` 使用本机 `~/.local/share/t3-playwright/start`，记下原开关和覆盖项是否存在。不读取或输出令牌，不调用浏览器工具探活。
2. 已启用时复用配置。默认停用时用 `t3_mcp_server_update` 优先在当前项目临时启用继承的服务器（`server: {enabled: true}`）。无项目时保留环境的 command、args 和 env，仅临时切换 enabled。尊重项目显式禁用和自定义配置，不覆盖其他任务的改动。
3. 重新发现工具。若本会话未加载工具，说明限制并恢复开关。不要启用远程调试端口。Chrome 意外断开时停止调用浏览器工具，包括 list 和 close，及时报告，不自动重连或重启。

## 标记本次任务

1. 先用 browser_tabs list 核对本次连接。只在本次新建的空白页用 browser_navigate 访问 `about:blank#t3-<随机值>`，使用每次新生成的至少 8 位随机十六进制值。不要覆盖用户标签。没有可用的本次空白页时跳过标记和借页，保留默认组名。不要用 browser_tabs new 打开标记页。标记只用于关联本次连接，不能靠组名、颜色或标签位置猜测归属。
2. 按本机 control-chrome 技能连接同一 Chrome，调用 nameSession 并读取 management 能力文档。通过 node_repl 在同一会话中执行下方代码，替换 marker 和简短任务名。名称只取任务用途，建议 2 至 6 个汉字，不包含账号、项目密钥、网址或个人信息。新页面任务可直接在标记页导航到目标页面。

```js
const m = await chrome.capabilities.get("management");
const { task } = await import(nodeRepl.homeDir + "/.local/share/t3-playwright/tabs.mjs");
const current = await task(m, marker, "支付调试");
nodeRepl.write(current.name);
```

## 操作用户指定的已有页

1. 用 m.tabs.query({}) 在本地按用户给出的标题、URL 或明确的当前页筛选，避免输出其他标签信息。只处理唯一、已授权、同窗口的目标。重名时先消歧。已经在本次连接内时直接用 browser_tabs select。不要接管其他任务的标签、固定标签、共享组、无痕页或受保护页面。
2. 对唯一目标的原始查询结果执行 `const loan = await current.attach(target)`。用 browser_tabs list 核实新出现的标题和网址，按最新索引 select，再用 browser_snapshot 核实。不得按旧索引操作。没有匹配时不要另开副本代替原页。
3. 如果辅助扩展不可用，保持默认青色 T3 Code 组。无法安全移组时，按用户授权用原生 Chrome 扩展原位接管。不要让用户重新登录。

## 结束连接

正常完成、报错或取消都按以下顺序清理。若 Chrome 已意外断开，跳过浏览器操作并报告，仍需恢复本次修改的 MCP 开关。

1. 先归还借用页。多页按相反顺序执行 `nodeRepl.write(await loan.restore())`，核对 originalGroup 和 originalPosition。保留用户手动移动、关闭或更改分组的结果，报告无法恢复的位置。不要关闭借用页或交付页。
2. 只关闭核对过的本次临时页，包含空白页。最后处理本次标记页，防止借用页尚未归还时连接就已释放。不要按组名或颜色批量关闭。
3. 若关页返回 `No open tabs` 或用户已关闭最后一页，结束浏览器操作，转到下方恢复开关。启动器在半秒后复核当前连接的全部上下文，无页面即断开。不要再调 browser_close、browser_tabs list 或快照来确认，否则可能重新连接并创建空白页。
4. 若还连接着需保留的页面，且没有其他任务共用该连接，立即调用一次 browser_close 释放扩展连接。不要启用 --close-tabs-on-disconnect。异常中断时，3 分钟空闲超时负责释放连接。
5. 诊断时只看本次 MCP 进程的连接状态，勿打断其他任务。9222 端口属于另一条远程调试通道，不能用来判断 Playwright 扩展是否断开。

## 恢复开关

仅撤销本次临时启用。用 `t3_mcp_servers_read` 复核当前配置，确认没有其他任务共用该开关、没有并发修改。原先无项目覆盖时，传同一 `projectId` 和 `server: null` 移除自己添加的覆盖。环境级改动只还原 enabled，绝不删除环境服务器。回读确认恢复。无法安全恢复时保留现场并说明原因。

在本目录运行 `node --test verify-tabs.mjs verify-release.mjs` 可离线回归测试。
