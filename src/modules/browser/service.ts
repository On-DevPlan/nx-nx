// browser 模块的 service 门面：action 只调这里，core/browser 做实际工作。
import { badInput } from '../../core/errors/index.js';
import {
  executeWorkflow,
  parseSet,
  previewWorkflow,
  type ExecutionResult,
  type PreviewResult,
} from '../../core/browser/executor.js';
import {
  listWorkflows,
  loadWorkflow,
  type WorkflowFormat,
} from '../../core/browser/workflows.js';
import { parseBrowserConfig, type BrowserStep, type Workflow } from '../../core/browser/schema.js';
import {
  BROWSER_HEADLESS_ENV,
  modeLabel,
  resolveBrowserMode,
  type ModeSource,
} from '../../core/browser/mode.js';

interface Ref {
  name?: string;
  file?: string;
  set?: string[];
  /** 显式模式覆盖（--headed / --headless / 面板选择）；undefined = 交给 env / 流程。 */
  headless?: boolean;
}

export interface ModeInfo {
  headless: boolean;
  source: ModeSource;
  envVar: string;
}

export interface WorkflowSummary {
  name: string;
  path: string;
  format: WorkflowFormat;
  description: string;
  nodeCount: number;
  stepCount: number;
  error?: string;
}

export type DispatchResult =
  | {
      op: 'list';
      ok: true;
      items: WorkflowSummary[];
      /** 服务端默认模式（env 决定；面板拿它来标「跟随默认」跟的是什么）。 */
      defaultMode: ModeInfo;
    }
  | {
      op: 'show';
      ok: true;
      name: string;
      path: string;
      format: WorkflowFormat;
      text: string;
      workflow: Workflow;
    }
  | {
      op: 'validate';
      ok: boolean;
      name: string;
      nodeCount: number;
      stepCount: number;
      format?: WorkflowFormat;
      error?: string;
    }
  | ({ op: 'dry'; format: WorkflowFormat } & PreviewResult)
  | ({ op: 'run' } & ExecutionResult);

function countSteps(workflow: Workflow): number {
  let total = 0;
  for (const n of workflow.nodes) {
    if (n.type !== 'browser') continue;
    try {
      total += parseBrowserConfig(n.config).steps.length;
    } catch {
      // 配置不合法的节点由 validate 报错；这里能数几步数几步
    }
  }
  return total;
}

function summarize(item: { name: string; path: string; format: WorkflowFormat }): WorkflowSummary {
  try {
    const { workflow } = loadWorkflow({ name: item.name });
    return {
      ...item,
      description: workflow.description ?? '',
      nodeCount: workflow.nodes.length,
      stepCount: countSteps(workflow),
    };
  } catch (err) {
    return {
      ...item,
      description: '',
      nodeCount: 0,
      stepCount: 0,
      error: (err as Error).message,
    };
  }
}

export async function dispatch(op: string | undefined, ref: Ref): Promise<DispatchResult> {
  switch (op ?? 'run') {
    case 'list': {
      // 只解析 env / 内置默认：这是「没显式选时服务端会怎么跑」，不含具体流程的选择。
      const mode = resolveBrowserMode();
      return {
        op: 'list',
        ok: true,
        items: listWorkflows().map(summarize),
        defaultMode: { headless: mode.headless, source: mode.source, envVar: BROWSER_HEADLESS_ENV },
      };
    }
    case 'show': {
      const { workflow, path, format, text } = loadWorkflow(ref);
      return { op: 'show', ok: true, name: workflow.name, path, format, text, workflow };
    }
    case 'validate': {
      try {
        const { workflow, format } = loadWorkflow(ref);
        return {
          op: 'validate',
          ok: true,
          name: workflow.name,
          nodeCount: workflow.nodes.length,
          stepCount: countSteps(workflow),
          format,
        };
      } catch (err) {
        return {
          op: 'validate',
          ok: false,
          name: ref.name ?? ref.file ?? '(unknown)',
          nodeCount: 0,
          stepCount: 0,
          error: (err as Error).message,
        };
      }
    }
    case 'dry': {
      const { workflow, format } = loadWorkflow(ref);
      return {
        op: 'dry',
        format,
        ...previewWorkflow(workflow, { set: parseSet(ref.set), headless: ref.headless }),
      };
    }
    case 'run': {
      const { workflow } = loadWorkflow(ref);
      return {
        op: 'run',
        ...(await executeWorkflow(workflow, { set: parseSet(ref.set), headless: ref.headless })),
      };
    }
    default:
      throw badInput(`未知 browser 子操作: ${op}（可用：list | show | validate | dry | run）`);
  }
}

/** 步骤的一行摘要（CLI dry 输出用）。 */
function stepSummary(s: BrowserStep): string {
  const bits: string[] = [];
  if (s.url) bits.push(s.url);
  if (s.selector) bits.push(s.selector);
  if (s.value !== undefined) bits.push(`= ${s.value}`);
  if (s.files?.length) bits.push(s.files.join(', '));
  if (s.waitForMs !== undefined) bits.push(`${s.waitForMs}ms`);
  if (s.waitFor) bits.push(`wait ${s.waitFor}`);
  if (s.as) bits.push(`→ ${s.as}`);
  if (s.when) bits.push(`当 ${s.when}`);
  return bits.join(' · ');
}

/** CLI 文本渲染：一步一行，失败的步骤带详情。 */
export function render(r: DispatchResult): string {
  switch (r.op) {
    case 'list': {
      const modeLine =
        `默认模式: ${modeLabel(r.defaultMode.headless)}` +
        (r.defaultMode.source === 'env' ? `  （来自 ${r.defaultMode.envVar}）` : '  （未设置 env，内置默认）');
      if (!r.items.length) return `（暂无内置 workflow）\n${modeLine}`;
      return [
        ...r.items.map((w) => {
          const head = `  ${w.name.padEnd(24)} [${w.format}] ${w.nodeCount} 节点 / ${w.stepCount} 步`;
          if (w.error) return `${head}  ✘ ${w.error}`;
          return w.description ? `${head}  — ${w.description}` : head;
        }),
        modeLine,
      ].join('\n');
    }
    case 'show':
      return r.text;
    case 'validate':
      return r.ok
        ? `✔ ${r.name}: ${r.nodeCount} 个节点 / ${r.stepCount} 步${r.format ? `（${r.format}）` : ''}，结构合法`
        : `✘ ${r.name}: ${r.error ?? '结构非法'}`;
    case 'dry': {
      const lines = [`✔ 预览 ${r.workflow}${r.format ? `（${r.format}）` : ''}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : '—';
        const mode = n.browser ? `  · ${modeLabel(n.browser.headless)}（${n.browser.modeSource}）` : '';
        lines.push(`  ${mark} ${n.id} (${n.type})${n.when ? `  当 ${n.when}` : ''}${mode}`);
        if (n.set) {
          for (const [k, v] of Object.entries(n.set)) lines.push(`      ${k} = ${v}`);
        }
        for (const [i, step] of (n.steps ?? []).entries()) {
          const summary = stepSummary(step);
          lines.push(
            `      ${i + 1}. ${step.action}${step.label ? ` 「${step.label}」` : ''}` +
              (summary ? ` — ${summary}` : ''),
          );
        }
      }
      return lines.join('\n');
    }
    case 'run': {
      const lines = [`${r.ok ? '✔' : '✘'} 工作流 ${r.workflow}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : n.status === 'skipped' ? '—' : '✘';
        const mode = n.browser ? `  · ${modeLabel(n.browser.headless)}（${n.browser.modeSource}）` : '';
        lines.push(`  ${mark} ${n.id} (${n.type})${mode}`);
        for (const s of n.browser?.steps ?? []) {
          lines.push(
            `      ${s.ok ? '✔' : '✘'} ${s.label ?? s.action}${s.detail ? ` — ${s.detail}` : ''}`,
          );
        }
        if (n.detail) lines.push(`      ${n.detail}`);
      }
      return lines.join('\n');
    }
  }
}
