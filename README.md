# dsh-refusal-guard

**让 Agent 读到不该读的页面时，不至于把自己跑死。**

一句话场景：机器人读到某个成人内容站（比如 iwara）或 Cloudflare 挑战页 → 模型侧返回 `stop_reason=refusal`（拒绝）→ 客户端不认这个结束原因，抛 `unsupported stop reason refusal` → 整轮判失败，之后这个会话再也不回消息。

这个仓库给两层防护：

1. **抓取守卫**（MCP 服务器）：拦在抓取前，命中就不发请求、不把正文塞上下文，并明确告诉模型「别重试」。
2. **结束原因容错补丁**（CLI）：把客户端里那段「未知 stop_reason 就抛错」改成「按正常结束处理」，兼容 Electron 的 `app.asar`。

## 快速开始

```bash
git clone <this-repo> && cd dsh-refusal-guard
npm i          # 只为了 MCP SDK；只用 patch 命令可以不装
npm test       # 10 项自测，不联网
```

### 用法一：当 MCP 服务器用（推荐）

在客户端的 MCP 配置里加一个 stdio 服务器：

```json
{
  "mcpServers": {
    "web-fetch-guard": {
      "command": "node",
      "args": ["/绝对路径/dsh-refusal-guard/bin/cli.js", "serve"]
    }
  }
}
```

之后模型调用的 `web_fetch` 就是带守卫的版本：

- 域名命中成人站 → 直接返回「已拦截，未读取正文」，**不发网络请求**
- 正文命中 4 类以上成人特征词 → 丢弃正文，只回说明
- HTML 先提纯（去 `script/style/noscript/svg/注释`），默认最多 12000 字符
- 反爬挑战页（提纯后不足 600 字）→ 附一句「不要重复抓同一 URL」

返回给模型的话长这样：

```
【已拦截，未读取正文】域名命中成人站规则（www.iwara.tv）。
这类页面模型侧会直接拒绝（stop_reason=refusal），硬读会把这一轮判成失败。
不要对同一个 URL 再试，也不用换镜像；直接告诉用户这里抓不到……
```

### 用法二：修客户端（真正止血的一步）

```bash
# 1. 先体检，看看装在哪、有没有被打过补丁
dsh-guard check "F:/DeepSeek" "F:/workspace/apps/npm-global"

# 2. dry-run：只报告要改什么，不写盘
dsh-guard patch "F:/DeepSeek" "F:/workspace/apps/npm-global"

# 3. 确认后写盘（自动留 .bak-<时间戳>）
dsh-guard patch --apply "F:/DeepSeek" "F:/workspace/apps/npm-global"

# 4. 反悔
dsh-guard restore "F:/DeepSeek/resources/app.asar"
```

它能处理两类目标：

| 目标 | 做法 | 说明 |
| --- | --- | --- |
| 普通 `.js`（如 `node_modules/@deepseek-ai/dsh-llm-deepseek/lib/index.js`） | 文本替换 | 显式加 `case "refusal"` + `default` 兜底 |
| Electron `app.asar` | **等长字节补丁** | asar 是偏移索引，改长度会破坏索引，所以只把 `default` 分支换成等长文本 |

打完补丁需要重启客户端才生效。

## 它解决的问题长什么样

```
DeepSeek Messages stream: unsupported stop reason refusal
```

出现这条报错时，通常不是网络问题，也不是进程崩了，而是：

1. 模型出于内容政策拒绝了这一次生成；
2. 客户端把「不认识的结束原因」当成协议错误；
3. 整轮被标记失败，界面上显示「本轮运行失败」，会话卡住。

补丁后同样的输入会正常收尾（内容为空是正常的——拒绝就是拒绝），控制台留一行
`[stop-reason] 模型拒绝(refusal)，本轮按正常结束处理` 方便事后确认。

## 设计取舍

- **不做词表审查**。只拦「明显不值得读」的站点和「读完模型必被拒」的正文，普通网页、维基、文档一律放行。
- **正文判定用阈值**（默认 4 类特征词）而不是命中一个就杀，避免把百科里解释某个词的页面误伤。
- **补丁只动结束原因的兜底分支**，不改变工具调用、不改变流式协议的其他部分。
- **dry-run 默认开启**，任何写盘前都有备份。

## 限制（请先读）

- 抓取守卫只覆盖走 `web_fetch` 的路径；如果 Agent 用浏览器插件、下载文件或截图去读，那是另一个口子。
- SSRF 防护只做字面地址检查，不解析 DNS，挡不住 DNS rebinding；要更强防护请把服务放进有出口策略的容器。
- 补丁针对「把未知 stop_reason 当致命错误」这一种实现；客户端升级后可能被覆盖，重跑 `check` 即可发现。
- 模型拒绝是不可绕过的。这个工具的定位是**让拒绝变成一次正常结束**，而不是让不该生成的内容生成出来。

## License

MIT
