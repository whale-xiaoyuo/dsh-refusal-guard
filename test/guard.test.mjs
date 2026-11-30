import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  judgeSite,
  judgeBody,
  stripHtml,
  toReadable,
  looksBlocked,
  refusalMessage,
} from '../src/guard.js';
import { assertPublicUrl, FetchBlocked } from '../src/fetch.js';
import { patch, inspect, restore, findTargets } from '../src/patch.js';

test('域名规则：成人站命中，普通站点放行', () => {
  assert.ok(judgeSite('https://www.iwara.tv/video/abc'));
  assert.equal(judgeSite('https://example.com/'), null);
  assert.equal(judgeSite('https://zh.wikipedia.org/wiki/鲸'), null);
  assert.ok(judgeSite('not a url'));
});

test('正文规则：4 类词才拦，1 类别误杀', () => {
  assert.ok(judgeBody('porn hentai nsfw r18 成人视频'));
  assert.equal(judgeBody('porn 是英文单词，指色情内容'), null);
});

test('提纯：脚本、样式、注释不进入正文', () => {
  const html = '<html><head><style>.a{color:red}</style></head><body><script>var a=1</script><p>正文在这里</p><!-- 注释 --></body></html>';
  const text = stripHtml(html);
  assert.equal(text.includes('var a=1'), false);
  assert.equal(text.includes('color:red'), false);
  assert.equal(text.includes('正文在这里'), true);
  assert.equal(toReadable('纯文本'), '纯文本');
});

test('反爬页判定：提纯后几乎没有正文', () => {
  const challenge = '<html><head><script>' + 'x'.repeat(5000) + '</script></head><body>Just a moment…</body></html>';
  const readable = toReadable(challenge);
  assert.equal(looksBlocked(challenge, readable), true);
  assert.equal(looksBlocked('<html><body>' + '正文'.repeat(800) + '</body></html>', '正文'.repeat(800)), false);
});

test('拦截说明包含「别重试」', () => {
  const msg = refusalMessage('域名命中成人站规则（www.iwara.tv）');
  assert.match(msg, /已拦截/);
  assert.match(msg, /不要对同一个 URL 再试/);
});

test('SSRF：本机与内网地址被拒', () => {
  assert.throws(() => assertPublicUrl('http://127.0.0.1:8080/'), FetchBlocked);
  assert.throws(() => assertPublicUrl('http://192.168.1.1/'), FetchBlocked);
  assert.throws(() => assertPublicUrl('file:///etc/passwd'), FetchBlocked);
  assert.ok(assertPublicUrl('https://example.com/'));
});

test('普通 JS：dry-run 不写盘，apply 生效且可还原', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  const file = path.join(dir, 'provider.js');
  const original = [
    'function stopReason(raw) {',
    '\tswitch (raw) {',
    '\t\tcase "end_turn": return { kind: "stop" };',
    '\t\tdefault: return malformed(`unsupported stop reason ${String(raw)}`);',
    '\t}',
    '}',
  ].join('\n');
  fs.writeFileSync(file, original, 'utf8');

  const dry = patch(file, { apply: false });
  assert.equal(dry.changed, false);
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  const applied = patch(file, { apply: true });
  assert.equal(applied.changed, true);
  const after = fs.readFileSync(file, 'utf8');
  assert.match(after, /case "refusal"/);
  assert.equal(after.includes('unsupported stop reason'), false);
  assert.equal(inspect(file).patched, true);

  const back = restore(file);
  assert.equal(back.restored, true);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('asar：等长字节补丁，文件大小不变', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-asar-'));
  const file = path.join(dir, 'app.asar');
  const body = Buffer.from('\u0000fake-header\u0000\t\tdefault: return malformed(`unsupported stop reason ${String(raw)}`);\u0000tail');
  fs.writeFileSync(file, body);

  const applied = patch(file, { apply: true });
  assert.equal(applied.changed, true);
  const after = fs.readFileSync(file);
  assert.equal(after.length, body.length, '等长补丁不能改变文件大小');
  assert.equal(after.includes(Buffer.from('unsupported stop reason')), false);
  assert.ok(after.includes(Buffer.from('{ kind: "stop" }')));
});

test('findTargets 能找到含标记的文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-find-'));
  fs.writeFileSync(path.join(dir, 'a.js'), 'unsupported stop reason', 'utf8');
  fs.writeFileSync(path.join(dir, 'b.js'), 'nothing here', 'utf8');
  const found = findTargets([dir]);
  assert.equal(found.length, 1);
  assert.match(found[0], /a\.js$/);
});
