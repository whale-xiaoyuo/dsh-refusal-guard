# Changelog

## 0.1.0

- 首个版本。
- `dsh-guard serve`：stdio MCP 服务器，提供带守卫的 `web_fetch`。
- `dsh-guard check|patch|restore`：定位并修补「未知 stop_reason 直接抛错」的实现，
  支持普通 `.js` 文本替换与 Electron `app.asar` 等长字节补丁，自动备份。
- 抓取守卫：成人站域名拦截、正文特征阈值判定、HTML 提纯、字数上限、反爬页提示。
- 10 项自测（node:test），不依赖网络。

## 0.2.0

- 新增发送前净化 `src/sanitize.js`：`sanitizeText` / `sanitizeMessages` / `mergeWords`，
  纯函数、零依赖、幂等，只打文本不动 id 与 base64。
- 新增 CLI：`dsh-guard sanitize [--text=...] [--words=FILE] [--json]`，也支持从 stdin 读消息 JSON。
- 新增 8 项净化自测（合计 17 项）。
- 结束原因容错升级：`refusal` 且本次没有正文时，合成一条可见提示（而不是只留下被截断的思考块、界面空白）；
  零内容块时也不再落进 `EMPTY_RESPONSE` 的重试循环。
- Electron `app.asar` 除了等长字节补丁，现在也支持「重打包 + 更新偏移/完整性哈希」的完整替换，
  用于需要新增代码而非替换字符串的改动。
