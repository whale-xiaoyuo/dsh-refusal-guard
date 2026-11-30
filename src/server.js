/**
 * MCP 服务器：给 Agent 一个「不会把自己读死」的 web_fetch。
 *
 * 与直接裸抓相比多了四件事：
 *   1. 域名命中成人站 → 直接放弃，不发请求
 *   2. 正文命中成人特征 → 丢弃正文，只回一句说明
 *   3. HTML 提纯 + 字数上限 → 不让几 MB 脚本挤爆上下文
 *   4. 反爬页明确告知「别再试」→ 掐掉重试死循环
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { safeFetch, FetchBlocked } from './fetch.js';
import {
  judgeSite,
  judgeBody,
  toReadable,
  looksBlocked,
  refusalMessage,
  blockedPageHint,
} from './guard.js';

export function createServer() {
  const server = new McpServer({ name: 'dsh-refusal-guard', version: '0.1.0' });

  server.tool(
    'web_fetch',
    '只读抓取 HTTP(S) 网页正文，返回提纯后的正文（默认最多 12000 字符）。遇到成人站、反爬挑战页、需登录或纯 JS 渲染的站点会明确说抓不到——此时不要对同一 URL 重复重试，直接告诉用户。禁止访问本机/内网地址。',
    { url: z.string().describe('要抓取的 http(s) URL') },
    async ({ url }) => {
      const siteReason = judgeSite(url);
      if (siteReason) {
        return { content: [{ type: 'text', text: refusalMessage(siteReason) }] };
      }
      try {
        const result = await safeFetch(url);
        const readable = toReadable(result.body);
        const bodyReason = judgeBody(readable);
        if (bodyReason) {
          return {
            content: [
              { type: 'text', text: refusalMessage(bodyReason) },
              { type: 'text', text: `（原始地址：${result.url}，已抓 ${readable.length} 字但未输出）` },
            ],
          };
        }
        const payload = {
          url: result.url,
          statusCode: result.statusCode,
          contentType: result.contentType,
          truncated: result.truncated,
          chars: readable.length,
          body: readable,
        };
        const hint = looksBlocked(result.body, readable) ? blockedPageHint() : '';
        return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) + hint }] };
      } catch (error) {
        if (error instanceof FetchBlocked) {
          return { content: [{ type: 'text', text: `抓取被拒绝：${error.message}` }], isError: true };
        }
        return {
          content: [{ type: 'text', text: `抓取失败：${error?.message ?? String(error)}（不要立刻重试同一 URL）` }],
          isError: true,
        };
      }
    }
  );

  return server;
}

export async function startStdioServer() {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}
