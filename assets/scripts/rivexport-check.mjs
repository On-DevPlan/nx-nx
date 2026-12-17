// 脚本：校验 rivexport 编排的产物（rivexport 编排案例的节点 3）。
//
// 场景：浏览器节点下载完 .riv 后，确认 <cwd>/output 里一个 .rev 一个 .riv
// 都在且非空——「跑完步骤」不等于「拿到了产物」。
//
// 用法：
//   nx-nx script run rivexport-check
//   nx-nx script run rivexport-check --rev D:/work/x.rev --riv D:/work/x.riv
//
// @param project string - rive 项目目录（默认当前目录）
// @param out-dir string - 产物目录（默认 <项目>/output）
// @param rev string - .rev 路径（默认 <产物目录>/<项目名>.rev）
// @param riv string - .riv 路径（默认与 .rev 同目录同基名）
import { existsSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { installAliases } from './aliases.mjs';

installAliases(globalThis);

const argv = parseArgs(process.argv.slice(2));
const flags = argv.flags;

const project = resolve(String(flags.project ?? process.cwd()));
const outDir = resolve(String(flags['out-dir'] ?? join(project, 'output')));
const revPath = resolve(String(flags.rev ?? join(outDir, basename(project) + '.rev')));
const rivPath = resolve(String(flags.riv ?? revPath.replace(/\.rev$/i, '.riv')));

let complete = true;
for (const [label, path] of [
  ['.rev', revPath],
  ['.riv', rivPath],
]) {
  if (!existsSync(path)) {
    fail(`缺少 ${label}: ${path}`);
    complete = false;
    continue;
  }
  const size = statSync(path).size;
  if (!size) {
    fail(`${label} 是空文件: ${path}`);
    complete = false;
    continue;
  }
  ok(`${label}: ${path}（${(size / 1024).toFixed(1)} KB）`);
}

if (!complete) {
  fail('产物不完整：确认前一个浏览器节点已下载到 .riv（站点转换完成且出现「下载」按钮），或重新运行编排。');
  process.exit(1);
}
ok(`产物齐全: ${outDir}（${basename(revPath)} + ${basename(rivPath)}）`);
