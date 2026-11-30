/**
 * 发送前净化：把会触发模型侧 `refusal` 的站点/词在**请求发出之前**打成 ████。
 *
 * 为什么需要这一层：抓取守卫只拦「新去读的页面」。词一旦进了历史（用户自己
 * 提过一句、旧会话里留着的抓取结果），模型服务端每一轮都会把整轮判成拒绝，
 * 客户端再怎么容错也只能显示一句提示，接不了话。净化掉之后，服务端看不到它，
 * 对话就能继续，历史里显示成打了码的样子。
 *
 * 纯函数、零依赖，浏览器/Node 都能跑。
 */

/** 默认打码词：成人站站点名与常见别称（小写匹配，大小写不敏感）。 */
export const DEFAULT_BLOCK_WORDS = [
  'iwara',
  'gelbooru',
  'danbooru',
  'rule34',
  'e-hentai',
  'exhentai',
  'nhentai',
  'hanime',
  'javbus',
  'javdb',
  'missav',
  'pornhub',
  'pornone',
  'xvideo',
  'xnxx',
  'spankbang',
  'onlyfans',
  'fakku',
  'hitomi.la',
  'sankaku',
  'kemono',
  'coomer',
];

export const MASK = '█';

/** 打码长度：2~4 个方块，别让 ████ 过长把句子撑开。 */
export function maskFor(word) {
  return MASK.repeat(Math.min(4, Math.max(2, String(word).length)));
}

/** 把词表规整成去重、去空、全小写的数组。 */
export function normalizeWords(words) {
  const seen = new Set();
  const out = [];
  for (const raw of words ?? []) {
    if (typeof raw !== 'string') continue;
    const word = raw.trim().toLowerCase();
    if (word.length < 2) continue;
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out;
}

/**
 * 单段文本打码。大小写不敏感，幂等（对已打码的结果再跑一次不变）。
 * @param {string} text
 * @param {string[]} words 已 normalize 的词表
 * @returns {{ text: string, hits: number }}
 */
export function sanitizeText(text, words = DEFAULT_BLOCK_WORDS) {
  if (typeof text !== 'string' || text.length === 0) return { text, hits: 0 };
  const list = normalizeWords(words);
  if (list.length === 0) return { text, hits: 0 };

  let out = text;
  let lower = text.toLowerCase();
  let hits = 0;
  for (const word of list) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(word, from);
      if (at < 0) break;
      const mask = maskFor(word);
      out = out.slice(0, at) + mask + out.slice(at + word.length);
      lower = out.toLowerCase();
      from = at + mask.length;
      hits += 1;
    }
  }
  return { text: out, hits };
}

function sanitizeBlocks(blocks, words) {
  if (!Array.isArray(blocks)) return { blocks, hits: 0 };
  let hits = 0;
  let changed = false;
  const next = blocks.map((block) => {
    if (block === null || typeof block !== 'object') return block;
    if (typeof block.text === 'string') {
      const result = sanitizeText(block.text, words);
      if (result.hits === 0) return block;
      hits += result.hits;
      changed = true;
      return { ...block, text: result.text };
    }
    if (typeof block.content === 'string') {
      const result = sanitizeText(block.content, words);
      if (result.hits === 0) return block;
      hits += result.hits;
      changed = true;
      return { ...block, content: result.text };
    }
    if (Array.isArray(block.content)) {
      const inner = sanitizeBlocks(block.content, words);
      if (inner.hits === 0) return block;
      hits += inner.hits;
      changed = true;
      return { ...block, content: inner.blocks };
    }
    return block;
  });
  return { blocks: changed ? next : blocks, hits };
}

/**
 * 净化一整段消息历史（Anthropic Messages 形状）。只动文本，不碰 id / base64 /
 * 附件引用，返回新数组，原对象不改。
 *
 * @param {Array<object>} messages
 * @param {string[]} words
 * @returns {{ messages: Array<object>, hits: number }}
 */
export function sanitizeMessages(messages, words = DEFAULT_BLOCK_WORDS) {
  if (!Array.isArray(messages)) return { messages, hits: 0 };
  const list = normalizeWords(words);
  if (list.length === 0) return { messages, hits: 0 };

  let hits = 0;
  let changed = false;
  const next = messages.map((message) => {
    if (message === null || typeof message !== 'object') return message;
    if (typeof message.content === 'string') {
      const result = sanitizeText(message.content, list);
      if (result.hits === 0) return message;
      hits += result.hits;
      changed = true;
      return { ...message, content: result.text };
    }
    const result = sanitizeBlocks(message.content, list);
    if (result.hits === 0) return message;
    hits += result.hits;
    changed = true;
    return { ...message, content: result.blocks };
  });
  return { messages: changed ? next : messages, hits };
}

/**
 * 从 `{ "words": [...] }` 形状的 JSON 里取词表，和默认表合并。
 * 传字符串则当作 JSON 文本解析；解析失败返回默认表。
 */
export function mergeWords(source, base = DEFAULT_BLOCK_WORDS) {
  if (source === undefined || source === null) return normalizeWords(base);
  let parsed = source;
  if (typeof source === 'string') {
    try {
      parsed = JSON.parse(source);
    } catch {
      return normalizeWords(base);
    }
  }
  const extra = Array.isArray(parsed) ? parsed : parsed?.words;
  return normalizeWords([...(base ?? []), ...(Array.isArray(extra) ? extra : [])]);
}
