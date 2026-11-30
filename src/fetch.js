/**
 * 带守卫的网页抓取：只 http/https、禁本机与内网、限量读、有总时限。
 *
 * 说明：这里做的是**字面地址**检查，不解析 DNS，因此挡不住 DNS rebinding /
 * 解析到内网 IP 的域名。需要更强防护时请放在带出口策略的容器里跑。
 */
import net from 'node:net';

const PRIVATE_HOST_RE =
  /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[0-2]\d)\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|\[?f[cd][0-9a-f]{2}:)/i;

export class FetchBlocked extends Error {
  constructor(message, { reason = 'guard' } = {}) {
    super(message);
    this.name = 'FetchBlocked';
    this.reason = reason;
  }
}

export function assertPublicUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new FetchBlocked(`URL 无法解析：${input}`, { reason: 'url' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchBlocked(`只允许 http/https：${url.protocol}`, { reason: 'url' });
  }
  if (url.username || url.password) {
    throw new FetchBlocked('URL 里不允许带凭据', { reason: 'url' });
  }
  const host = url.hostname;
  if (PRIVATE_HOST_RE.test(host) || net.isIP(host) && isPrivateIp(host)) {
    throw new FetchBlocked(`拒绝访问本机/内网地址：${host}`, { reason: 'ssrf' });
  }
  return url;
}

export function isPrivateIp(ip) {
  if (net.isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (net.isIP(ip) === 6) {
    const h = ip.toLowerCase();
    return h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  }
  return true;
}

async function readLimited(response, maxChars) {
  if (!response.body) return { text: '', truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length >= maxChars) {
        text = text.slice(0, maxChars);
        await reader.cancel().catch(() => {});
        return { text, truncated: true };
      }
    }
    text += decoder.decode();
    return { text, truncated: false };
  } finally {
    reader.releaseLock?.();
  }
}

/**
 * 抓一页，返回结构化结果。**不做内容判定**，判定由调用方用 guard.js 完成。
 * @param {string} input
 * @param {{maxChars?: number, timeoutMs?: number, userAgent?: string}} [opts]
 */
export async function safeFetch(input, opts = {}) {
  const { maxChars = 12000, timeoutMs = 15000, userAgent = 'dsh-refusal-guard/0.1 (+https://github.com/)' } = opts;
  const url = assertPublicUrl(input);
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'user-agent': userAgent, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5' },
  });
  const contentType = response.headers.get('content-type') ?? '';
  const { text, truncated } = await readLimited(response, maxChars);
  return {
    url: response.url || url.toString(),
    statusCode: response.status,
    contentType,
    truncated,
    body: text,
  };
}
