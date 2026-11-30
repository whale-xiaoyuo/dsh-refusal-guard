# Changelog

## 0.1.0

- 首个版本。
- `dsh-guard serve`：stdio MCP 服务器，提供带守卫的 `web_fetch`。
- `dsh-guard check|patch|restore`：定位并修补「未知 stop_reason 直接抛错」的实现，
  支持普通 `.js` 文本替换与 Electron `app.asar` 等长字节补丁，自动备份。
- 抓取守卫：成人站域名拦截、正文特征阈值判定、HTML 提纯、字数上限、反爬页提示。
- 10 项自测（node:test），不依赖网络。
