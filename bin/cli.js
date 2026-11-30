#!/usr/bin/env node
/**
 * dsh-guard —— 两条命令解决「读了不该读的页面就死」。
 *
 *   dsh-guard serve            以 stdio 方式启动 MCP 服务器（web_fetch 守卫）
 *   dsh-guard check [ROOT...]  体检：找到哪些客户端副本、是否已被打过补丁
 *   dsh-guard patch [ROOT...]  打补丁（默认 dry-run，加 --apply 才写盘）
 *   dsh-guard restore FILE...  用最近一次备份还原
 *   dsh-guard sanitize         发送前净化：把文本/消息里的违规词打成 ████
 *
 * ROOT 省略时使用内置的常见路径（DeepSeek Harness / SurfCore 装在 D: F: 等盘）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { findTargets, inspect, patch, restore } from '../src/patch.js';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const flags = new Set(args.filter((a) => a.startsWith('--')));
const rest = args.slice(1).filter((a) => !a.startsWith('--'));

function defaultRoots() {
  const home = os.homedir();
  const guesses = [
    process.env.DSH_ROOT,
    path.join(home, '.dsh'),
    path.join(home, 'surfcore'),
    path.join(home, 'SurfCore'),
    path.join(home, 'dsh-home'),
  ].filter(Boolean);
  const drives = process.platform === 'win32' ? ['F:', 'D:', 'E:', 'C:'] : ['/'];
  for (const drive of drives) {
    for (const name of ['SurfCore', 'dsh-home', 'DeepSeek', 'workspace']) {
      guesses.push(process.platform === 'win32' ? `${drive}\\${name}` : path.join(drive, name));
    }
  }
  const roots = [...new Set(guesses)].filter((p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
  return roots;
}

function roots() {
  return rest.length ? rest : defaultRoots();
}

function print(obj) {
  if (flags.has('--json')) {
    console.log(JSON.stringify(obj, null, 2));
    return;
  }
  for (const item of [].concat(obj)) {
    const bits = [item.file];
    if (item.kind) bits.push(`(${item.kind})`);
    if (item.patched === true) bits.push('已打补丁');
    else if (item.patched === false) bits.push('未打补丁');
    else if (item.note) bits.push(item.note);
    if (item.offset !== undefined) bits.push(`offset=${item.offset}`);
    if (item.backup) bits.push(`备份=${item.backup}`);
    if (item.reason) bits.push(item.reason);
    console.log('· ' + bits.join(' '));
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

switch (command) {
  case 'serve': {
    const { startStdioServer } = await import('../src/server.js');
    await startStdioServer();
    break;
  }
  case 'check': {
    const targets = findTargets(roots());
    if (!targets.length) {
      console.log('没找到含 stop_reason 翻译代码的文件。可用 dsh-guard check <目录> 指定位置。');
      break;
    }
    print(targets.map(inspect));
    break;
  }
  case 'patch': {
    const apply = flags.has('--apply');
    const targets = findTargets(roots());
    if (!targets.length) {
      console.log('没找到目标文件。用法：dsh-guard patch --apply <安装目录>');
      process.exitCode = 2;
      break;
    }
    const results = targets.map((file) => patch(file, { apply }));
    print(results);
    if (!apply) console.log('\n（dry-run，没有写盘。确认无误后加 --apply 真正打补丁。）');
    break;
  }
  case 'sanitize': {
    const { DEFAULT_BLOCK_WORDS, mergeWords, sanitizeMessages, sanitizeText } = await import('../src/sanitize.js');
    let words = DEFAULT_BLOCK_WORDS;
    const wordsFlag = args.find((a) => a.startsWith('--words='));
    if (wordsFlag) {
      try {
        words = mergeWords(fs.readFileSync(wordsFlag.slice('--words='.length), 'utf8'));
      } catch (error) {
        console.log(`词表读取失败：${error.message}`);
        process.exitCode = 2;
        break;
      }
    }
    const textFlag = args.find((a) => a.startsWith('--text='));
    if (textFlag) {
      const result = sanitizeText(textFlag.slice('--text='.length), words);
      console.log(flags.has('--json') ? JSON.stringify(result) : result.text);
      break;
    }
    const raw = await readStdin();
    if (!raw.trim()) {
      console.log('用法：dsh-guard sanitize --text="..."  或  <消息JSON> | dsh-guard sanitize');
      process.exitCode = 2;
      break;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const result = sanitizeText(raw, words);
      console.log(result.text);
      break;
    }
    const messages = Array.isArray(parsed) ? parsed : parsed.messages;
    if (!Array.isArray(messages)) {
      console.log(sanitizeText(raw, words).text);
      break;
    }
    const result = sanitizeMessages(messages, words);
    if (flags.has('--json')) {
      console.log(JSON.stringify({ hits: result.hits, messages: result.messages }, null, 2));
    } else {
      console.log(JSON.stringify(Array.isArray(parsed) ? result.messages : { ...parsed, messages: result.messages }, null, 2));
      console.error(`已打码 ${result.hits} 处`);
    }
    break;
  }
  case 'restore': {
    if (!rest.length) {
      console.log('用法：dsh-guard restore <文件路径>');
      process.exitCode = 2;
      break;
    }
    print(rest.map(restore));
    break;
  }
  default: {
    console.log(`dsh-guard 0.2.0

用法:
  dsh-guard serve              启动 MCP 守卫服务器（stdio）
  dsh-guard check [ROOT...]    体检：有没有目标、打没打过补丁
  dsh-guard patch [ROOT...]    打补丁（默认 dry-run，加 --apply 写盘）
  dsh-guard restore FILE...    用最近备份还原
  dsh-guard sanitize           发送前净化：违规词打成 ████
         --text="..."          直接处理一段文本
         --words=FILE          额外词表（{"words":[...]} 或数组）
         --json                输出结构化结果（带 hits 计数）

常用:
  dsh-guard check "F:/DeepSeek" "F:/workspace/apps/npm-global"
  dsh-guard patch --apply "F:/DeepSeek" "F:/workspace/apps/npm-global"
  dsh-guard restore "F:/DeepSeek/resources/app.asar"
  dsh-guard sanitize --text="看 https://www.iwara.tv/"
  type history.json | dsh-guard sanitize > history.clean.json
`);
  }
}
