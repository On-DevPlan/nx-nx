// rive 项目 → .rev：调用 rive CLI 的 `rive <项目目录> --rev=<输出路径>`。
//
// 为什么直接起 CLI 而不是自己解析 .rml/.luau：导出（脚本编译 + 签名）是 rive 服务端
// 做的，CLI 是唯一官方入口；文档见 `rive docs publishing`（--rev 章节）。
// 这里只负责：定位可执行文件、给干净参数、带超时、把失败翻成人能看懂的话。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { external } from '../errors/index.js';

export interface BuildOptions {
  project: string;
  revPath: string;
  riveBin: string;
  timeoutMs?: number;
}

export interface BuildResult {
  ok: boolean;
  revPath: string;
  size: number;
  durationMs: number;
  command: string;
  stdout: string;
  stderr: string;
  error?: string;
  hint?: string;
}

const MAX_OUT = 8000;

function clip(s: string): string {
  return s.length > MAX_OUT ? s.slice(0, MAX_OUT) + '\n…（已截断）' : s;
}

/** 把 rive 的常见失败翻成可操作的下一步。 */
function hintFor(text: string): string | undefined {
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

export async function buildRev(opts: BuildOptions): Promise<BuildResult> {
  const started = Date.now();
  const revArgs = [opts.project, `--rev=${opts.revPath}`];
  // 允许把 riveBin 指到一个 .js/.mjs 包装器上（测试替身 / 团队自封装的入口），
  // 用当前 node 执行；二进制则直接 spawn（不经 shell）。
  const isScript = /\.(mjs|cjs|js)$/i.test(opts.riveBin);
  const file = isScript ? process.execPath : opts.riveBin;
  const args = isScript ? [opts.riveBin, ...revArgs] : revArgs;
  const command = `${opts.riveBin} ${revArgs.join(' ')}`;

  mkdirSync(dirname(opts.revPath), { recursive: true });
  // 先删旧产物：失败时不能把上一次的 .rev 当成本次结果。
  if (existsSync(opts.revPath)) rmSync(opts.revPath, { force: true });

  if (!existsSync(opts.project)) {
    throw external(`项目目录不存在: ${opts.project}`);
  }

  const run = await new Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }>(
    (resolvePromise) => {
      const child = spawn(file, args, {
        cwd: opts.project,
        env: process.env,
        // Windows 上 rive.exe 不需要 shell；直接 spawn 更安全（参数不经过 shell 解释）。
        shell: false,
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => {
        stdout += d;
      });
      child.stderr.on('data', (d: string) => {
        stderr += d;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, opts.timeoutMs ?? 300_000);
      child.on('error', (err) => {
        clearTimeout(timer);
        resolvePromise({ code: 1, stdout, stderr: stderr + String(err.message || err), timedOut });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolvePromise({ code: typeof code === 'number' ? code : 1, stdout, stderr, timedOut });
      });
    },
  );

  const durationMs = Date.now() - started;
  if (run.timedOut) {
    return {
      ok: false,
      revPath: opts.revPath,
      size: 0,
      durationMs,
      command,
      stdout: clip(run.stdout),
      stderr: clip(run.stderr),
      error: `rive 构建超时（${opts.timeoutMs ?? 300_000}ms）`,
      hint: '大项目可以调大 --timeout；或先手动跑一次 `rive <项目> --rev=<路径>` 看看卡在哪。',
    };
  }
  if (run.code !== 0 || !existsSync(opts.revPath)) {
    const text = `${run.stdout}\n${run.stderr}`;
    return {
      ok: false,
      revPath: opts.revPath,
      size: 0,
      durationMs,
      command,
      stdout: clip(run.stdout),
      stderr: clip(run.stderr),
      error:
        run.code !== 0
          ? `rive 退出码 ${run.code}`
          : `rive 退出码 0 但没有生成 .rev（${opts.revPath}）`,
      hint: hintFor(text),
    };
  }

  return {
    ok: true,
    revPath: opts.revPath,
    size: statSync(opts.revPath).size,
    durationMs,
    command,
    stdout: clip(run.stdout),
    stderr: clip(run.stderr),
  };
}
