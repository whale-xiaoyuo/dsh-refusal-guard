/**
 * 纯函数守卫：判定一个 URL / 一段正文值不值得交给模型。
 *
 * 设计原则：不做「词表审查」，只做**合理的提前放弃**。命中就返回一句给模型的
 * 说明，让它别再重试，从而既避免模型侧 refusal（整轮被判失败），也避免几 MB
 * 脚本挤爆上下文。
 */

/** 域名级规则：命中就不发请求。可按需增删（正则，匹配 hostname）。 */
export const DEFAULT_SITE_PATTERNS = [
  /(^|\.)iwara\./i,
  /pornhub\./i,
  /xvideos\./i,
  /xhamster\./i,
  /spankbang\./i,
  /missav\./i,
  /nhentai\./i,
  /hanime\./i,
  /e-?hentai/i,
  /hitomi\./i,
  /sukebei\./i,
  /rule34\./i,
  /gelbooru\./i,
  /danbooru\./i,
  /javbus\./i,
  /javdb\./i,
];

/** 正文级规则：命中种类数达到阈值才拦，避免把「百科里解释某个词」误杀。 */
export const DEFAULT_WORD_PATTERNS = [
  /porn/i,
  /hentai/i,
  /\bnsfw\b/i,
  /\br-?18\b/i,
  /成人视频/,
  /无码/,
  /里番/,
];

export function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** @returns {string|null} 命中原因，未命中返回 null */
export function judgeSite(url, patterns = DEFAULT_SITE_PATTERNS) {
  const host = hostOf(url);
  if (!host) return 'URL 无法解析';
  for (const re of patterns) {
    if (re.test(host)) return `域名命中成人站规则（${host}）`;
  }
  return null;
}

/** @returns {string|null} 命中原因，未命中返回 null */
export function judgeBody(text, { patterns = DEFAULT_WORD_PATTERNS, threshold = 4 } = {}) {
  let hits = 0;
  for (const re of patterns) if (re.test(text)) hits += 1;
  return hits >= threshold ? `正文命中成人内容特征（${hits} 类词）` : null;
}

/** HTML -> 可读正文：去脚本/样式/注释/标签，压空白。 */
export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(meta|link|br|hr)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const HTML_HINT = /<\/?(html|head|body|div|p|script|meta)\b/i;

/** 看起来像网页就走 stripHtml，纯文本原样返回。 */
export function toReadable(raw) {
  return HTML_HINT.test(raw) ? stripHtml(raw) : String(raw ?? '');
}

/** 反爬/需登录/纯 JS 站的判断：提纯后几乎没有正文。 */
export function looksBlocked(original, readable) {
  return HTML_HINT.test(original) && readable.length < 600;
}

/**
 * 交给模型看的话。要点：说清「已放弃」+「别重试」+「怎么交代」。
 * @param {string} reason
 */
export function refusalMessage(reason) {
  return [
    '【已拦截，未读取正文】',
    `${reason}。`,
    '这类页面模型侧会直接拒绝（stop_reason=refusal），硬读会把这一轮判成失败。',
    '不要对同一个 URL 再试，也不用换镜像；直接告诉用户这里抓不到，需要的话让用户提供截图或结论。',
  ].join('');
}

/** 抓取成功但内容没用（反爬页）时给模型的补充说明。 */
export function blockedPageHint() {
  return [
    '',
    '',
    '[提示] 这个地址返回的基本是脚本或反爬挑战页，提纯后几乎没有正文。',
    '不要重复抓同一个 URL，直接告诉用户这里抓不到、需要登录或站点禁止抓取。',
  ].join('\n');
}
