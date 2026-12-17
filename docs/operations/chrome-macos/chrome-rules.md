## T3 Code 中的 Google Chrome

- 仅在本机 T3 Code 中，操作真实 Chrome 或使用 Chrome 登录态时，默认按 `chrome:control-chrome` 技能通过 `node_repl` 使用 ChatGPT 原生扩展。用户另有指定时按其要求执行。此偏好不改变 T3 内置预览的用途。
- 原生会话先用 `nameSession` 设置「🔎 T3 · 简短用途」，避免敏感信息。仅将已核对新页 ID 和成员、本任务独占的非共享组设为青色。对用户明确指定的已有页，先说明目标，从 `user.openTabs()` 唯一匹配后将原对象交给 `user.claimTab()`，原位操作，不移组、不重开、不关闭。按技能标记交付页或待接手页，回合结束由原生扩展释放用户页并清理临时页。
- Playwright 扩展模式的 `chrome-devtools` MCP 默认停用。仅当用户明确指定 Playwright，或任务需要原生扩展不具备的调试能力（如抓取网络请求）时，按 `~/.local/share/t3-playwright/tabs.md` 临时启用。正常结束、报错或取消时都要清理连接并恢复本次改动前的开关。原生扩展连接失败本身不触发切换。
- 只操作任务授权的标签。禁止两种扩展同时调试同一页。Chrome 意外断开时停止浏览器操作并告知用户，不自动重连或重启。
