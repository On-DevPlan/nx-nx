// browser 模块的 service 门面：action 只调这里，core/browser 做实际工作。
import { readFileSync } from 'node:fs';
import { badInput } from '../../core/errors/index.js';
import {
  executeWorkflow,
  parseSet,
  type ExecutionResult,
} from '../../core/browser/executor.js';
import { listWorkflows, loadWorkflow } from '../../core/browser/workflows.js';

interface Ref {
  name?: string;
  file?: string;
  set?: string[];
}

export type DispatchResult =
  | { op: 'list'; ok: true; items: { name: string; path: string }[] }
  | { op: 'show'; ok: true; text: string }
  | { op: 'validate'; ok: boolean; name: string; nodeCount: number; error?: string }
  | ({ op: 'run' } & ExecutionResult);

export async function dispatch(op: string | undefined, ref: Ref): Promise<DispatchResult> {
  switch (op ?? 'run') {
    case 'list':
      return { op: 'list', ok: true, items: listWorkflows() };
    case 'show': {
      const { path } = loadWorkflow(ref);
      return { op: 'show', ok: true, text: readFileSync(path, 'utf8').trimEnd() };
    }
    case 'validate': {
      try {
        const { workflow } = loadWorkflow(ref);
        return {
          op: 'validate',
          ok: true,
          name: workflow.name,
          nodeCount: workflow.nodes.length,
        };
      } catch (err) {
        return {
          op: 'validate',
          ok: false,
          name: ref.name ?? ref.file ?? '(unknown)',
          nodeCount: 0,
          error: (err as Error).message,
        };
      }
    }
    case 'run': {
      const { workflow } = loadWorkflow(ref);
      return { op: 'run', ...(await executeWorkflow(workflow, { set: parseSet(ref.set) })) };
    }
    default:
      throw badInput(`未知 browser 子操作: ${op}（可用：list | show | validate | run）`);
  }
}

/** CLI 文本渲染：一步一行，失败的步骤带详情。 */
export function render(r: DispatchResult): string {
  switch (r.op) {
    case 'list': {
      if (!r.items.length) return '（暂无内置 workflow）';
      return r.items.map((w) => `  ${w.name.padEnd(24)} ${w.path}`).join('\n');
    }
    case 'show':
      return r.text;
    case 'validate':
      return r.ok
        ? `✔ ${r.name}: ${r.nodeCount} 个节点，结构合法`
        : `✘ ${r.name}: ${r.error ?? '结构非法'}`;
    case 'run': {
      const lines = [`${r.ok ? '✔' : '✘'} 工作流 ${r.workflow}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : n.status === 'skipped' ? '—' : '✘';
        lines.push(`  ${mark} ${n.id} (${n.type})`);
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
