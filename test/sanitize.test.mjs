import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BLOCK_WORDS,
  MASK,
  mergeWords,
  normalizeWords,
  sanitizeMessages,
  sanitizeText,
} from '../src/sanitize.js';

test('词表规整：去空、去重、小写、太短的丢掉', () => {
  assert.deepEqual(normalizeWords([' IWARA ', 'iwara', '', 'a', null, 'Danbooru']), ['iwara', 'danbooru']);
});

test('单段文本：命中就打码', () => {
  const { text, hits } = sanitizeText('我的鱼读到 iwara 崩溃了', DEFAULT_BLOCK_WORDS);
  assert.equal(hits, 1);
  assert.equal(text, `我的鱼读到 ${MASK.repeat(4)} 崩溃了`);
});

test('单段文本：大小写不敏感，同一段多处都打', () => {
  const { text, hits } = sanitizeText('IwArA 和 IWARA.tv 都要处理', DEFAULT_BLOCK_WORDS);
  assert.equal(hits, 2);
  assert.ok(!/iwara/i.test(text));
});

test('单段文本：普通内容一个字都不动', () => {
  const raw = '今天聊聊拉格朗日中值定理，还有 MCP 插件的写法。';
  assert.deepEqual(sanitizeText(raw, DEFAULT_BLOCK_WORDS), { text: raw, hits: 0 });
});

test('幂等：打码结果再跑一次不变', () => {
  const once = sanitizeText('gelbooru 的图', DEFAULT_BLOCK_WORDS).text;
  assert.deepEqual(sanitizeText(once, DEFAULT_BLOCK_WORDS), { text: once, hits: 0 });
});

test('消息历史：文本打码，id 与附件引用原样保留', () => {
  const history = [
    { role: 'user', content: [{ type: 'text', text: '看 https://www.iwara.tv/video/x' }] },
    {
      role: 'tool',
      content: [
        { type: 'tool-result', toolCallId: 'call_123', content: [{ type: 'text', text: 'from e-hentai' }] },
      ],
    },
    { role: 'user', content: [{ type: 'image', attachment: { attachmentId: 'att_abc' } }] },
  ];
  const { messages, hits } = sanitizeMessages(history, DEFAULT_BLOCK_WORDS);
  assert.equal(hits, 2);
  const flat = JSON.stringify(messages);
  assert.ok(flat.includes('call_123'));
  assert.ok(flat.includes('att_abc'));
  assert.ok(!/iwara|e-hentai/i.test(flat));
  // 原数组不被就地改动
  assert.ok(JSON.stringify(history).includes('iwara'));
});

test('来源消息本身没命中时返回同一引用（不做无谓拷贝）', () => {
  const history = [{ role: 'user', content: [{ type: 'text', text: '潜水艇' }] }];
  assert.equal(sanitizeMessages(history, DEFAULT_BLOCK_WORDS).messages, history);
});

test('外部词表合并：JSON 文本与 { words } 两种写法都认', () => {
  assert.deepEqual(mergeWords('{"words":["Coomer"]}', ['iwara']), ['iwara', 'coomer']);
  assert.deepEqual(mergeWords({ words: ['sankaku'] }, []), ['sankaku']);
  assert.deepEqual(mergeWords('不是 json', ['iwara']), ['iwara']);
});
