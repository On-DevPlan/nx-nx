// 脚本：把当前 rive 项目构建成 .rev（rivexport 编排案例的节点 1）。
//
// 场景：本机装了 rive CLI（~/.rive/bin/rive），要把 rive 项目快速导出成 .rev，
// 交给后面的浏览器节点上传到 rivexport.ltd 转换。
//
// 用法：
//   nx-nx script run rivexport-build
//   nx-nx script run rivexport-build --project D:/work/cat-button --out-dir D:/work/cat-button/output
//
// @param project string - rive 项目目录（默认当前目录）
// @param out-dir string - 产物目录（默认 <项目>/output）
// @param rev string - .rev 输出路径（默认 <产物目录>/<项目名>.rev）
// @param rive-bin string - rive CLI 路径（默认 RIVE_BIN / ~/.nx-nx/rivexport.json / ~/.rive/bin/rive / PATH）
// @param timeout number 300000 构建超时毫秒
//
// 配置优先级：命令行 > 环境变量 RIVE_BIN > ~/.nx-nx/rivexport.json > 缺省。
// 只负责构建（rive <项目> --rev=<路径>，导出需要 `rive login` 的登录态）；
// 上传/转换/下载由编排里的浏览器节点（rivexport-dispatch）完成。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { installAliases } from './aliases.mjs';

installAliases(globalThis);

const argv = parseArgs(process.argv.slice(2));
const flags = argv.flags;

function readFileConfig() {
  const env = process.env.NX_NX_RIVEXPORT_CONFIG;
  const path = env
    ? isAbsolute(env)
      ? env
      : resolve(env)
    : join(process.env.NX_NX_HOME ?? join(homeDir(), '.nx-nx'), 'rivexport.json');
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('顶层必须是一个对象');
    }
    return raw;
  } catch (err) {
    fail(`rivexport 配置解析失败: ${path}（${err.message}）`);
    process.exit(1);
  }
}

function findRiveBin(explicit, fileBin) {
  if (explicit) return String(explicit);
  if (process.env.RIVE_BIN) return process.env.RIVE_BIN;
  if (fileBin) return String(fileBin);
  for (const name of process.platform === 'win32' ? ['rive.exe', 'rive'] : ['rive', 'rive.exe']) {
    const p = join(homeDir(), '.rive', 'bin', name);
    if (existsSync(p)) return p;
  }
  return 'rive';
}

/** 把 rive 的常见失败翻成可操作的下一步。 */
function hintFor(text) {
  if (/not logged in|未登录|login|登录/i.test(text)) {
    return 'rive 需要登录态才能导出 .rev：先执行 `rive login`（登录态会持久化），再重跑本命令。';
  }
  if (/watermark|水印/i.test(text)) {
    return '当前工作区计划会加水印；要无水印请在 Rive 工作区升级计划，或确认这是预期结果。';
  }
  if (/ENOENT|not found|不是内部或外部命令/i.test(text)) {
    return '找不到 rive CLI：用 --rive-bin 指定路径，或设置环境变量 RIVE_BIN（默认找 ~/.rive/bin/rive）。';
  }
  return undefined;
}

const fileCfg = readFileConfig();
const project = resolve(String(flags.project ?? fileCfg.project ?? process.cwd()));
const outDir = resolve(String(flags['out-dir'] ?? fileCfg.outDir ?? join(project, 'output')));
const revPath = resolve(String(flags.rev ?? fileCfg.rev ?? join(outDir, basename(project) + '.rev')));
const riveBin = findRiveBin(flags['rive-bin'], fileCfg.riveBin);
const timeoutMs = Number(flags.timeout ?? fileCfg.timeoutMs ?? 300_000);

if (!revPath.toLowerCase().endsWith('.rev')) {
  fail(`.rev 输出路径必须以 .rev 结尾: ${revPath}`);
  process.exit(1);
}
if (!existsSync(project)) {
  fail(`项目目录不存在: ${project}`);
  process.exit(1);
}

const started = Date.now();
mkdirSync(dirname(revPath), { recursive: true });
// 先删旧产物：失败时不能把上一次的 .rev 当成本次结果。
if (existsSync(revPath)) rmSync(revPath, { force: true });

const revArgs = [project, `--rev=${revPath}`];
// 允许把 riveBin 指到一个 .js/.mjs 包装器上（测试替身 / 团队自封装的入口），
// 用当前 node 执行；二进制则直接 spawn（不经 shell）。
const isScript = /\.(mjs|cjs|js)$/i.test(riveBin);
const file = isScript ? process.execPath : riveBin;
const args = isScript ? [riveBin, ...revArgs] : revArgs;

const r = spawnSync(file, args, {
  cwd: project,
  env: process.env,
  shell: false,
  encoding: 'utf8',
  timeout: timeoutMs,
  maxBuffer: 32 * 1024 * 1024,
});
const durationMs = Date.now() - started;

if (r.error && r.error.code === 'ETIMEDOUT') {
  fail(`rive 构建超时（${timeoutMs}ms）`);
  fail('大项目可以调大 --timeout；或先手动跑一次 `rive <项目> --rev=<路径>` 看看卡在哪。');
  process.exit(1);
}
if (r.error) {
  fail(`无法执行 rive CLI: ${riveBin}（${r.error.message}）`);
  const hint = hintFor(String(r.error.message));
  if (hint) fail(hint);
  process.exit(1);
}

const stdout = r.stdout ?? '';
const stderr = r.stderr ?? '';
const code = typeof r.status === 'number' ? r.status : 1;
if (code !== 0 || !existsSync(revPath)) {
  fail(code !== 0 ? `rive 退出码 ${code}` : `rive 退出码 0 但没有生成 .rev（${revPath}）`);
  const hint = hintFor(`${stdout}\n${stderr}`);
  if (hint) fail(hint);
  if (stdout.trim()) log(stdout.trim().split('\n').slice(0, 8).join('\n'));
  if (stderr.trim()) warn(stderr.trim().split('\n').slice(0, 8).join('\n'));
  process.exit(1);
}

const size = statSync(revPath).size;
if (!size) {
  fail(`生成的 .rev 是空文件: ${revPath}`);
  process.exit(1);
}
ok(`已生成 .rev: ${revPath}（${(size / 1024).toFixed(1)} KB，${durationMs}ms）`);
