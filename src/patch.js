/**
 * 拒绝结束原因容错补丁。
 *
 * 背景：DeepSeek 的 Messages 兼容端点会返回 stop_reason="refusal"（模型拒绝）。
 * 有的客户端只认 end_turn / stop_sequence / tool_use / max_tokens，遇到未知值
 * 直接抛「unsupported stop reason refusal」，把整轮判成失败 —— 表现就是
 * 「读了一篇不该读的页面，鱼就不回消息了」。
 *
 * 这个模块能做两件事：
 *   - 普通 .js 文件：把 default 分支换成「不致命」，并显式识别 refusal
 *   - Electron 的 app.asar：asar 是偏移索引 + 拼装，不能改长度，所以走**等长字节补丁**
 *
 * 所有改动前都会留 .bak-<时间戳>，可用 restore 还原。
 */
import fs from 'node:fs';
import path from 'node:path';

export const MARKER = 'unsupported stop reason';

const PLAIN_OLD = '\t\tdefault: return malformed(`unsupported stop reason ${String(raw)}`);';

const PLAIN_NEW = [
  '\t\tcase "refusal": {',
  '\t\t\tconsole.warn("[stop-reason] 模型拒绝(refusal)，本轮按正常结束处理");',
  '\t\t\treturn { kind: "stop" };',
  '\t\t}',
  '\t\tdefault: {',
  '\t\t\tconsole.warn(`[stop-reason] 未知 stop_reason=${String(raw)}，按正常结束处理`);',
  '\t\t\treturn { kind: "stop" };',
  '\t\t}',
].join('\n');

const ASAR_BODY = '\t\tdefault: return { kind: "stop" };';
const ASAR_PATCHED = /default: return \{ kind: "stop" \}; *\r?\n\t\}/;

/** 遍历目录，返回包含标记的文件（.js/.mjs/.cjs，外加 app.asar）。 */
export function findTargets(roots, { maxSize = 8 * 1024 * 1024 } = {}) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' && dir.endsWith(path.sep + 'node_modules')) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === 'app.asar') {
        out.push(full);
        continue;
      }
      if (!/\.(js|mjs|cjs)$/.test(entry.name)) continue;
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.size > maxSize) continue;
      let text;
      try {
        text = fs.readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      if (text.includes(MARKER)) out.push(full);
    }
  };
  for (const root of roots) walk(root);
  return out;
}

/** 查看一个目标的状态，不写盘。 */
export function inspect(file) {
  if (file.endsWith('app.asar')) {
    const buf = fs.readFileSync(file);
    const marker = Buffer.from(MARKER);
    const plain = Buffer.from('\t\tdefault: return { kind: "stop" };');
    const at = buf.indexOf(marker);
    const atPatched = buf.indexOf(plain);
    if (atPatched !== -1 && at === -1) return { file, kind: 'asar', patched: true };
    if (at !== -1) return { file, kind: 'asar', patched: false, offset: at, size: buf.length };
    return { file, kind: 'asar', patched: null, note: '未找到 stop_reason 翻译代码' };
  }
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(PLAIN_OLD)) return { file, kind: 'text', patched: false };
  if (text.includes('case "refusal"') || ASAR_PATCHED.test(text)) return { file, kind: 'text', patched: true };
  if (text.includes(MARKER)) return { file, kind: 'text', patched: null, note: '标记存在但格式不同，需人工确认' };
  return { file, kind: 'text', patched: null, note: '无相关代码' };
}

function backup(file) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const target = `${file}.bak-${stamp}`;
  fs.copyFileSync(file, target);
  return target;
}

/** 打补丁。apply=false 时只报告。 */
export function patch(file, { apply = false } = {}) {
  const state = inspect(file);
  if (state.patched !== false) return { ...state, changed: false };

  if (state.kind === 'text') {
    if (!apply) return { ...state, changed: false, plan: 'text', preview: PLAIN_NEW };
    const backupPath = backup(file);
    const next = fs.readFileSync(file, 'utf8').replace(PLAIN_OLD, PLAIN_NEW);
    fs.writeFileSync(file, next, 'utf8');
    return { file, kind: 'text', changed: true, backup: backupPath };
  }

  // asar：等长字节补丁
  const buf = fs.readFileSync(file);
  const old = Buffer.from(PLAIN_OLD);
  const idx = buf.indexOf(old);
  if (idx === -1) return { ...state, changed: false, reason: 'asar 内未找到可等长替换的原文' };
  if (Buffer.byteLength(ASAR_BODY) > old.length) return { ...state, changed: false, reason: '替换文本比原文长，无法等长替换' };
  if (!apply) return { ...state, changed: false, plan: 'asar', offset: idx, delta: old.length - Buffer.byteLength(ASAR_BODY) };

  const backupPath = backup(file);
  const replacement = Buffer.from(ASAR_BODY + ' '.repeat(old.length - Buffer.byteLength(ASAR_BODY)));
  replacement.copy(buf, idx);
  fs.writeFileSync(file, buf);
  const after = fs.statSync(file).size;
  return { file, kind: 'asar', changed: true, backup: backupPath, offset: idx, size: after };
}

/** 用最近一次备份还原。 */
export function restore(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const candidates = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(base + '.bak-'))
    .sort();
  if (!candidates.length) return { file, restored: false, reason: '没有备份' };
  const latest = path.join(dir, candidates[candidates.length - 1]);
  fs.copyFileSync(latest, file);
  return { file, restored: true, from: latest };
}
