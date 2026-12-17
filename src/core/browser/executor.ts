// 编排执行器：按工作流里的节点顺序执行，节点之间靠共享变量袋 + {{var}} 串联。
//
// 刻意保持扁平（不做 DAG/边）：一条工作流就是一个步骤序列，browser 节点把一个
// 「打开站点 → 登录 → 上传 → 点击」的整体操作当成一个节点，前后还能接其他节点。
// driver 可注入——纯逻辑用假 driver 单测，真实浏览器由 core/browser/driver.ts 提供。
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { badInput } from '../errors/index.js';
import {
  evalWhen,
  interpolate,
  parseBrowserConfig,
  type BrowserStep,
  type Workflow,
} from './schema.js';
import { runBrowserSteps, type RunBrowserResult } from './driver.js';

export interface NodeReport {
  id: string;
  type: string;
  status: 'ok' | 'skipped' | 'failed';
  detail?: string;
  browser?: RunBrowserResult;
}

export interface ExecutionResult {
  ok: boolean;
  workflow: string;
  nodes: NodeReport[];
  vars: Record<string, string>;
  error?: string;
}

export type BrowserDriver = (
  steps: BrowserStep[],
  opts: { sessionDir?: string; headless: boolean; channel: string; timeout: number },
) => Promise<RunBrowserResult>;

export interface ExecOptions {
  /** --set k=v 覆盖 workflow.vars 里的同名项。 */
  set?: Record<string, string>;
  /** 覆盖 browser 节点的持久化会话目录（相对路径可按调用方约定解析）。 */
  sessionDir?: string;
  /** 测试注入：缺省用真实 Playwright 驱动。 */
  driver?: BrowserDriver;
  /** 运行在哪个数据目录下（用于默认会话目录）。 */
  homeDir?: string;
}

/** 把命令行 --set k=v 解析成变量袋。 */
export function parseSet(items: string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of items ?? []) {
    const idx = item.indexOf('=');
    if (idx <= 0) throw badInput(`--set 需要 k=v 形式，收到: ${item}`);
    out[item.slice(0, idx)] = item.slice(idx + 1);
  }
  return out;
}

/** 按序遍历节点执行；任一节点失败即中止，跳过节点记 skipped。 */
export async function executeWorkflow(workflow: Workflow, opts: ExecOptions = {}): Promise<ExecutionResult> {
  const vars: Record<string, string> = { ...workflow.vars, ...(opts.set ?? {}) };
  const reports: NodeReport[] = [];
  const driver = opts.driver ?? runBrowserSteps;

  for (const node of workflow.nodes) {
    if (!evalWhen(node.when, vars)) {
      reports.push({ id: node.id, type: node.type, status: 'skipped' });
      continue;
    }

    if (node.type === 'browser') {
      const raw = parseBrowserConfig(node.config);
      const steps = interpolate(raw.steps, vars);
      const sessionDir = raw.session
        ? sessionPath(raw.session, opts)
        : opts.sessionDir;
      const result = await driver(steps, {
        sessionDir,
        headless: raw.headless,
        channel: raw.channel,
        timeout: raw.timeout,
      });
      Object.assign(vars, result.vars ?? {});
      reports.push({
        id: node.id,
        type: node.type,
        status: result.ok ? 'ok' : 'failed',
        detail: result.error,
        browser: result,
      });
      if (!result.ok) {
        return { ok: false, workflow: workflow.name, nodes: reports, vars, error: result.error };
      }
      continue;
    }

    // set 节点：把 config 里的字面量（已插值）写进变量袋，用于节点间传值。
    if (node.type === 'set') {
      for (const [k, v] of Object.entries(node.config)) {
        vars[k] = interpolate(String(v), vars);
      }
      reports.push({ id: node.id, type: node.type, status: 'ok' });
      continue;
    }

    throw badInput(`未知节点类型: ${node.type}（id=${node.id}）`);
  }

  return { ok: true, workflow: workflow.name, nodes: reports, vars };
}

function sessionPath(session: string, opts: ExecOptions): string {
  // session 是相对名时落在数据目录的 browser/sessions/<name> 下，绝不散落到 cwd。
  if (isAbsolute(session)) return session;
  const home = opts.homeDir ?? process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
  return join(home, 'browser', 'sessions', session);
}