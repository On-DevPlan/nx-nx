// .rev → rivexport.ltd：上传 → 点转换 → 等转换完成 → 下载运行时 .riv。
//
// 复用 browser 模块的工作流资源（默认 assets/browser/workflows/rivexport-dispatch.yaml）：
// 打开站点 → 探测是否未登录 → 需要时填邮箱 → 等上传控件 → 上传 → 点「转换」→
// 等「下载无水印 .riv」按钮 → 点击并把下载存到 rivFile。
// 这样站点改版时只改 YAML，不用动这段 TypeScript；有头/无头的优先级也与
// `browser run` 完全一致（显式参数 > NX_NX_BROWSER_HEADLESS > 工作流 > 无头）。
import { existsSync, statSync } from 'node:fs';
import { external } from '../errors/index.js';
import { executeWorkflow, type ExecutionResult } from '../browser/executor.js';
import { loadWorkflow } from '../browser/workflows.js';

export interface UploadOptions {
  /** 测试注入：默认用真实 browser 执行器。 */
  executor?: typeof executeWorkflow;
  revPath: string;
  /** 转换完成后 .riv 落盘路径（与 .rev 同目录同基名） */
  rivPath: string;
  site?: string;
  email?: string;
  session?: string;
  headless?: boolean;
  /** 工作流资源名；默认 rivexport-dispatch（上传 + 转换 + 下载） */
  workflow?: string;
}

export interface UploadResult {
  ok: boolean;
  workflow: string;
  revPath: string;
  /** 下载得到的 .riv（成功时一定存在且非空） */
  rivPath: string;
  rivSize: number;
  size: number;
  durationMs: number;
  result: ExecutionResult;
  hint?: string;
}

const DEFAULT_WORKFLOW = 'rivexport-dispatch';

function hintFor(result: ExecutionResult, email: string | undefined): string | undefined {
  const text = JSON.stringify(result);
  if (!email && /等上传控件|login|登录|submit/i.test(text)) {
    return (
      '上传停滞在登录环节：用 --email / 环境变量 RIVEXPORT_EMAIL / ~/.nx-nx/rivexport.json 提供 ' +
      'RiveEdu 订单邮箱，或先手动登录一次（会话目录保留登录态）再重跑。'
    );
  }
  if (/等转换完成|下载无水印|download/i.test(text)) {
    return '转换没有在超时内完成，或下载按钮没出现：用 --headed 观察结果弹窗；大项目可在 rivexport-dispatch.yaml 调大该步 timeout。';
  }
  if (/waitForSelector|Timeout|timeout/i.test(text)) {
    return '站点元素没按预期出现（可能改版或网络慢）：用 `browser dry --name rivexport-dispatch` 看步骤，必要时改工作流 YAML。';
  }
  return undefined;
}

export async function uploadRev(opts: UploadOptions): Promise<UploadResult> {
  const started = Date.now();
  const workflowName = opts.workflow ?? DEFAULT_WORKFLOW;

  if (!existsSync(opts.revPath)) {
    throw external(`.rev 文件不存在: ${opts.revPath}（先跑 build，或用 --rev 指定）`);
  }
  const size = statSync(opts.revPath).size;
  if (!size) throw external(`.rev 文件是空的: ${opts.revPath}`);

  const { workflow } = loadWorkflow({ name: workflowName });
  // 只覆盖给了的变量；没给的沿用工作流自身的 vars（例如它已经配好的站点/会话）。
  const set: Record<string, string> = { revFile: opts.revPath, rivFile: opts.rivPath };
  if (opts.site) set.site = opts.site;
  if (opts.session) set.session = opts.session;
  if (opts.email) set.email = opts.email;

  const run = opts.executor ?? executeWorkflow;
  const result = await run(workflow, { set, headless: opts.headless });
  // 「跑完步骤」不等于「拿到了产物」：下载可能被站点拦掉或存成 0 字节，
  // 这里要把 .riv 落盘的事实也当成成功条件，否则上层会误报已完成。
  const rivSize = existsSync(opts.rivPath) ? statSync(opts.rivPath).size : 0;
  const downloaded = result.ok && rivSize > 0;
  return {
    ok: downloaded,
    workflow: workflowName,
    revPath: opts.revPath,
    rivPath: opts.rivPath,
    rivSize,
    size,
    durationMs: Date.now() - started,
    result,
    hint: downloaded
      ? undefined
      : result.ok
        ? `流程跑完但没有下载到 .riv（${opts.rivPath}）：确认站点转换完成后出现了下载按钮。`
        : hintFor(result, opts.email),
  };
}
