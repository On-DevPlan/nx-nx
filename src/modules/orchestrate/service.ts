// 编排模块的 service 门面：action 只调这里，core/orchestrate 做读写与执行。
//
// 「资源」是本模块的入口概念：节点不写实现，只引用已有资源——
//   - 脚本资源：assets/scripts 下可运行的 .mjs（不含 .shared 面板与 .short 沙箱片段）
//   - 浏览器资源：assets/browser/workflows 下的 YAML/JSON 工作流
// 面板左侧的资源面板就是这份清单；CLI `orchestrate resources` 输出同一份。
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { badInput } from '../../core/errors/index.js';
import { matchesQuery, paginate  } from '../../core/paging.js';
import { readParams, scripts } from '../../core/script/service.js';
import type { ScriptParam } from '../../core/script/params.js';
import { listWorkflows, loadWorkflow } from '../../core/browser/workflows.js';
import { parseBrowserConfig } from '../../core/browser/schema.js';
import { executeOrchestration, type OrchestrationResult } from '../../core/orchestrate/executor.js';
import {
  listOrchestrations,
  loadOrchestration,
  parseFlowText,
  removeOrchestration,
  restoreOrchestration,
  saveOrchestration,
  type FlowSummary,
} from '../../core/orchestrate/store.js';
import { assertFlowName, chainOrder, type Orchestration } from '../../core/orchestrate/schema.js';

export interface ScriptResource {
  name: string;
  description: string;
  usage: string;
  /** 脚本源码里声明的 @param 参数，编排节点配置按它渲染表单控件 */
  params: ScriptParam[];
}

export interface BrowserResource {
  name: string;
  format: string;
  description: string;
  nodeCount: number;
  stepCount: number;
  /** 工作流声明的 vars（含默认值），编排节点按它渲染变量覆盖表单 */
  vars: Record<string, string>;
}

export interface Resources {
  scripts: ScriptResource[];
  browsers: BrowserResource[];
}

export type DispatchResult =
  | { op: 'list'; ok: true; items: FlowSummary[]; total: number; nextCursor?: string }
  | { op: 'resources'; ok: true; resources: Resources }
  | {
      op: 'show';
      ok: true;
      name: string;
      path: string;
      text: string;
      flow: Orchestration;
      builtin?: boolean;
    }
  | {
      op: 'validate';
      ok: boolean;
      name: string;
      nodeCount?: number;
      edgeCount?: number;
      order?: string[];
      error?: string;
    }
  | { op: 'save'; ok: true; name: string; path: string; nodeCount: number }
  | { op: 'remove'; ok: true; name: string; path: string; trashId: string; trash: string }
  | { op: 'restore'; ok: true; name: string; path: string; trash: string }
  | ({ op: 'run' } & OrchestrationResult);

interface Ref {
  name?: string;
  text?: string;
  file?: string;
  /** list：关键字过滤（名字 / 描述） */
  q?: string;
  /** list：上一页返回的 nextCursor */
  cursor?: string;
  /** list：每页条数（缺省 = 全部，兼容 CLI） */
  limit?: number;
  /** restore：回收箱 id（不传则按 name 取最近一条） */
  trash?: string;
}

function readBodyText(ref: Ref): string {
  if (ref.text !== undefined) return ref.text;
  if (ref.file) {
    const path = isAbsolute(ref.file) ? ref.file : resolve(process.cwd(), ref.file);
    return readFileSync(path, 'utf8');
  }
  throw badInput('需要 --text <JSON> 或 --file <路径> 提供编排正文');
}

/** 资源清单：只列**能直接跑**的脚本与浏览器工作流。 */
export function resources(): Resources {
  const scriptItems = scripts()
    .filter((s) => s.kind === 'long')
    .map((s) => {
      let params: ScriptParam[] = [];
      try {
        params = readParams(s.name);
      } catch {
        // 坏脚本/不可编辑的内置脚本：资源仍可列出，只是没有参数表单
      }
      return { name: s.name, description: s.description, usage: s.usage, params };
    });

  const browsers: BrowserResource[] = listWorkflows().map((w) => {
    let nodeCount = 0;
    let stepCount = 0;
    let description = '';
    let vars: Record<string, string> = {};
    try {
      const { workflow } = loadWorkflow({ name: w.name });
      description = workflow.description ?? '';
      vars = workflow.vars;
      nodeCount = workflow.nodes.length;
      for (const n of workflow.nodes) {
        if (n.type !== 'browser') continue;
        try {
          stepCount += parseBrowserConfig(n.config).steps.length;
        } catch {
          // 结构非法的工作流由 browser validate 报；资源清单不重复报错
        }
      }
    } catch {
      // 同上：资源清单尽量列出，坏掉的在 description 留空
    }
    return { name: w.name, format: w.format, description, nodeCount, stepCount, vars };
  });

  return { scripts: scriptItems, browsers };
}

export async function dispatch(op: string | undefined, ref: Ref): Promise<DispatchResult> {
  switch (op ?? 'list') {
    case 'list': {
      const filtered = listOrchestrations().filter((f) => matchesQuery(ref.q, f.name, f.description));
      const page = paginate(filtered, { q: ref.q, cursor: ref.cursor, limit: ref.limit });
      return { op: 'list', ok: true, items: page.items, total: page.total, nextCursor: page.nextCursor };
    }
    case 'resources':
      return { op: 'resources', ok: true, resources: resources() };
    case 'show': {
      const { flow, path, text, builtin } = loadOrchestration(ref.name);
      return { op: 'show', ok: true, name: flow.name, path, text, flow, ...(builtin ? { builtin: true } : {}) };
    }
    case 'validate': {
      try {
        const flow = ref.name
          ? loadOrchestration(ref.name).flow
          : parseFlowText(readBodyText(ref));
        const order = chainOrder(flow);
        return {
          op: 'validate',
          ok: true,
          name: flow.name,
          nodeCount: flow.nodes.length,
          edgeCount: flow.edges.length,
          order: order.map((n) => n.id),
        };
      } catch (err) {
        return {
          op: 'validate',
          ok: false,
          name: ref.name ?? '(text)',
          error: (err as Error).message,
        };
      }
    }
    case 'save': {
      const name = assertFlowName(ref.name);
      // 名字是文件名，正文里的 name 必须与之一致——否则列表里显示的名字会和文件名打架。
      const flow = parseFlowText(readBodyText(ref));
      const { path } = saveOrchestration(name, flow);
      return { op: 'save', ok: true, name, path, nodeCount: flow.nodes.length };
    }
    case 'remove': {
      const r = removeOrchestration(ref.name);
      return { op: 'remove', ok: true, ...r };
    }
    case 'restore': {
      const r = restoreOrchestration({ trash: ref.trash, name: ref.name });
      return { op: 'restore', ok: true, ...r };
    }
    case 'run': {
      const { flow } = loadOrchestration(ref.name);
      return { op: 'run', ...(await executeOrchestration(flow)) };
    }
    default:
      throw badInput(
        `未知 orchestrate 子操作: ${op}（可用：list | resources | show | validate | save | remove | restore | run）`,
      );
  }
}

/** CLI 文本渲染。 */
export function render(r: DispatchResult): string {
  switch (r.op) {
    case 'list': {
      if (!r.items.length) return '（暂无编排；用 orchestrate save --name <名> --file <json> 新建）';
      return r.items
        .map((f) => {
          const tag = f.builtin ? ' [内置案例]' : '';
          const head = `  ${(f.name + tag).padEnd(24)} ${f.nodeCount} 节点 / ${f.edgeCount} 连线`;
          if (f.error) return `${head}  ✘ ${f.error}`;
          return f.description ? `${head}  — ${f.description}` : head;
        })
        .join('\n');
    }
    case 'resources': {
      const lines = ['脚本资源:'];
      for (const s of r.resources.scripts) {
        lines.push(`  ${s.name.padEnd(24)} ${s.description || '（无描述）'}`);
      }
      lines.push('浏览器资源:');
      for (const b of r.resources.browsers) {
        lines.push(
          `  ${b.name.padEnd(24)} [${b.format}] ${b.nodeCount} 节点 / ${b.stepCount} 步` +
            (b.description ? `  — ${b.description}` : ''),
        );
      }
      return lines.join('\n');
    }
    case 'show':
      return r.text;
    case 'validate':
      return r.ok
        ? `✔ ${r.name}: ${r.nodeCount} 节点 / ${r.edgeCount} 连线，链路顺序 ${r.order?.join(' → ')}`
        : `✘ ${r.name}: ${r.error ?? '结构非法'}`;
    case 'save':
      return `✔ 已保存 ${r.name}（${r.nodeCount} 节点）→ ${r.path}`;
    case 'remove':
      return `✔ 已删除 ${r.name}（已移入回收箱 ${r.trash}；orchestrate restore --trash ${r.trashId} 可恢复）`;
    case 'restore':
      return `✔ 已恢复 ${r.name} → ${r.path}`;
    case 'run': {
      const lines = [`${r.ok ? '✔' : '✘'} 编排 ${r.flow}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : '✘';
        lines.push(`  ${mark} ${n.id} [${n.type}] ${n.title} ← ${n.resource}  (${n.durationMs}ms)`);
        if (n.detail) lines.push(`      ${n.detail}`);
        if (n.output) {
          for (const line of n.output.split('\n')) lines.push(`      ${line}`);
        }
      }
      return lines.join('\n');
    }
  }
}
