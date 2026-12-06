#!/usr/bin/env node
// 自动登记的显式入口：扫 clients/ 把新 client 补进 config/clients.js（默认 0）。
// main.js 启动时也会做同样的事；这个脚本便于 CI / 手工同步。
//
//   node scripts/gen-registry.js
//   node scripts/gen-registry.js --force   # 按当前发现结果重排整个文件
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncClientsConfig } from '../shared/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');

const configFile = join(ROOT, 'config', 'clients.js');
const result = await syncClientsConfig({
  clientRoot: join(ROOT, 'clients'),
  configFile,
  force,
});

process.stdout.write(JSON.stringify({ configFile, ...result }, null, 2) + '\n');
if (result.added.length) {
  process.stdout.write(`新增 client（默认 0）: ${result.added.join(', ')}\n`);
} else if (!result.changed) {
  process.stdout.write('没有变化。\n');
}
