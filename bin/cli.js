#!/usr/bin/env node
/**
 * dsh-guard —— 两条命令解决「读了不该读的页面就死」。
 *
 *   dsh-guard serve            以 stdio 方式启动 MCP 服务器（web_fetch 守卫）
 *   dsh-guard check [ROOT...]  体检：找到哪些客户端副本、是否已被打过补丁
 *   dsh-guard patch [ROOT...]  打补丁（默认 dry-run，加 --apply 才写盘）
 *   dsh-guard restore FILE...  用最近一次备份还原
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
    console.log(`dsh-guard 0.1.0

用法:
  dsh-guard serve              启动 MCP 守卫服务器（stdio）
  dsh-guard check [ROOT...]    体检：有没有目标、打没打过补丁
  dsh-guard patch [ROOT...]    打补丁（默认 dry-run，加 --apply 写盘）
  dsh-guard restore FILE...    用最近备份还原

常用:
  dsh-guard check "F:/DeepSeek" "F:/workspace/apps/npm-global"
  dsh-guard patch --apply "F:/DeepSeek" "F:/workspace/apps/npm-global"
  dsh-guard restore "F:/DeepSeek/resources/app.asar"
`);
  }
}
