// 编排执行器：按单链顺序跑节点。
//
// 两种节点都只是**资源引用**：
//   script  → assets/scripts 里的脚本（core/script 的 runScript）
//   browser → assets/browser/workflows 里的工作流（core/browser 的 executeWorkflow）
// 这样画布不复制实现，脚本改了 / 工作流改了，编排下次运行自动生效。
//
// runner 可注入：纯逻辑单测用假 runner，真实运行用下面的 defaultRunners。
import { basename, resolve } from 'node:path';
import { runScript, type ScriptRunResult } from '../script/service.js';
import { loadWorkflow } from '../browser/workflows.js';
import { executeWorkflow, type ExecutionResult } from '../browser/executor.js';
import { resolveEnvRefs, interpolate } from '../browser/schema.js';
import { chainOrder, type Orchestration, type OrchestrationNode } from './schema.js';

export interface NodeRun {
  id: string;
  type: string;
  title: string;
  /** 资源名：脚本名 / 浏览器工作流名 */
  resource: string;
  status: 'ok' | 'failed';
  detail?: string;
  /** 脚本的 stdout（截断），浏览器节点给出步骤级摘要 */
  output?: string;
  /** 该节点产出的变量（下游用 {{节点id.变量名}} 引用；output 是完整输出的别名） */
  outputs?: Record<string, string>;
  durationMs: number;
}

export interface OrchestrationResult {
  ok: boolean;
  flow: string;
  nodes: NodeRun[];
  error?: string;
}

export type ScriptRunner = (
  name: string,
  opts: { args?: string[]; shared?: string },
) => Promise<ScriptRunResult>;

export type BrowserRunner = (
  workflow: string,
  opts: { set: Record<string, string>; headless?: boolean },
) => Promise<ExecutionResult>;

export interface RunOptions {
  scriptRunner?: ScriptRunner;
  browserRunner?: BrowserRunner;
  /** 本次运行的当前目录（默认 process.cwd()）——解析内置变量 cwd / project。 */
  cwd?: string;
}

/**
 * 解析流程变量袋：内置 cwd / project + flow.vars（按声明顺序插值，可引用前面项）。
 * 节点里的脚本参数与浏览器 vars 都用这一份插值，因此同一份编排在任意 cwd 都能跑。
 */
export function resolveFlowVars(flow: Orchestration, cwd: string = process.cwd()): Record<string, string> {
  // 统一正斜杠：Windows 上也能安全拼进脚本参数 / 浏览器文件路径，且报告里更整齐。
  const abs = resolve(cwd).replace(/\\/g, '/');
  const vars: Record<string, string> = { cwd: abs, project: basename(abs) };
  // 与 browser workflow 同一套约定：`$ENV:NAME` 取值来自环境变量，
  // 这样内置案例里不落账号等个人信息。
  const declared = resolveEnvRefs(flow.vars ?? {});
  for (const [key, value] of Object.entries(declared)) {
    vars[key] = interpolate(String(value), vars);
  }
  return vars;
}

const OUTPUT_LIMIT = 4000;

function clip(text: string): string {
  return text.length > OUTPUT_LIMIT ? text.slice(0, OUTPUT_LIMIT) + '\n…（已截断）' : text;
}

/**
 * 从脚本 stdout 提取输出变量：
 *   - 每行 `key=value`（key 以字母/下划线开头）
 *   - 整段 stdout 若是 JSON 对象，取顶层键值
 *   - 始终有 `output` = 去首尾空白的完整 stdout
 * 声明了 outputs 但没产出的键补空串，方便下游引用时不至于留下 {{n1.x}} 字面量。
 */
export function extractScriptOutputs(stdout: string, declared: string[] = []): Record<string, string> {
  const text = stdout.trim();
  const out: Record<string, string> = { output: text };
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (v === null || v === undefined) continue;
          out[k] = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
        }
      }
    } catch {
      // 不是合法 JSON：按行解析
    }
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const raw = m[2] ?? '';
    out[m[1] as string] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }
  for (const key of declared) {
    if (!(key in out)) out[key] = '';
  }
  return out;
}

function mergeNodeOutputs(
  bag: Record<string, string>,
  nodeId: string,
  outputs: Record<string, string>,
): void {
  for (const [k, v] of Object.entries(outputs)) bag[`${nodeId}.${k}`] = v;
}

function resourceOf(node: OrchestrationNode): string {
  return node.type === 'script' ? node.config.script : node.config.workflow;
}

function titleOf(node: OrchestrationNode): string {
  if (node.title) return node.title;
  return node.type === 'script' ? node.config.script : node.config.workflow;
}

// 默认 runner：真跑。浏览器节点复用 browser 模块的 YAML/JSON 工作流执行器，
// 因此「编排里的浏览器节点」和 `nx-nx browser run` 是同一套语义（含有头/无头优先级）。
const defaultScriptRunner: ScriptRunner = (name, opts) => runScript(name, opts);

const defaultBrowserRunner: BrowserRunner = async (name, opts) => {
  const { workflow } = loadWorkflow({ name });
  return executeWorkflow(workflow, { set: opts.set, headless: opts.headless });
};

export async function executeOrchestration(
  flow: Orchestration,
  opts: RunOptions = {},
): Promise<OrchestrationResult> {
  const order = chainOrder(flow);
  const scriptRunner = opts.scriptRunner ?? defaultScriptRunner;
  const browserRunner = opts.browserRunner ?? defaultBrowserRunner;
  const vars = resolveFlowVars(flow, opts.cwd);
  // 运行时变量袋：基础变量 + 已跑完节点的输出变量（key 形如 n1.token）。
  // 下游节点的参数 / 浏览器 vars / 共享面板都从这一份插值，实现节点间传值。
  const runtimeVars: Record<string, string> = { ...vars };
  const runs: NodeRun[] = [];

  for (const node of order) {
    const started = Date.now();
    const base = { id: node.id, type: node.type, title: titleOf(node), resource: resourceOf(node) };
    try {
      if (node.type === 'script') {
        const r = await scriptRunner(node.config.script, {
          args: interpolate(node.config.args, runtimeVars),
          shared: node.config.panel ? interpolate(node.config.panel, runtimeVars) : undefined,
        });
        const output = [r.stdout.trim(), r.stderr.trim()].filter(Boolean).join('\n');
        if (r.code !== 0) {
          runs.push({
            ...base,
            status: 'failed',
            detail: `脚本退出码 ${r.code}`,
            output: output ? clip(output) : undefined,
            durationMs: Date.now() - started,
          });
          return { ok: false, flow: flow.name, nodes: runs, error: `节点 ${node.id} 失败：脚本退出码 ${r.code}` };
        }
        const outputs = extractScriptOutputs(r.stdout, node.outputs);
        mergeNodeOutputs(runtimeVars, node.id, outputs);
        runs.push({
          ...base,
          status: 'ok',
          output: output ? clip(output) : undefined,
          outputs,
          durationMs: Date.now() - started,
        });
        continue;
      }

      const r = await browserRunner(node.config.workflow, {
        set: interpolate(node.config.vars, runtimeVars),
        headless: node.config.headless,
      });
      const lines = r.nodes.flatMap((n) => {
        const head = `[${n.id}] ${n.status}`;
        const steps = (n.browser?.steps ?? []).map(
          (s) => `  ${s.ok ? '✔' : '✘'} ${s.label ?? s.action}${s.detail ? ` — ${s.detail}` : ''}`,
        );
        return [head, ...steps];
      });
      const summary = lines.join('\n');
      const outputs: Record<string, string> = { output: summary, ...(r.vars ?? {}) };
      for (const key of node.outputs ?? []) if (!(key in outputs)) outputs[key] = '';
      if (r.ok) mergeNodeOutputs(runtimeVars, node.id, outputs);
      runs.push({
        ...base,
        status: r.ok ? 'ok' : 'failed',
        detail: r.error,
        output: lines.length ? clip(summary) : undefined,
        outputs: r.ok ? outputs : undefined,
        durationMs: Date.now() - started,
      });
      if (!r.ok) {
        return { ok: false, flow: flow.name, nodes: runs, error: `节点 ${node.id} 失败：${r.error ?? '未知错误'}` };
      }
    } catch (err) {
      const message = (err as Error)?.message ?? String(err);
      runs.push({
        ...base,
        status: 'failed',
        detail: message,
        durationMs: Date.now() - started,
      });
      return { ok: false, flow: flow.name, nodes: runs, error: `节点 ${node.id} 失败：${message}` };
    }
  }

  return { ok: true, flow: flow.name, nodes: runs };
}
