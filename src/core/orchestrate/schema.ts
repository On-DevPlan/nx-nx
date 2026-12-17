// 编排流程的声明式契约：画布上的节点 + 连线。
//
// 参考 coze 工作流编辑器的三块结构（资源面板 / 画布 / 节点配置），但刻意不搬它的
// 运行语义：这里只支持**单链**（每个节点最多一进一出），因为 nx-nx 的执行器
// 是一条命令一次子进程，分支/并行会立刻逼出一整套调度器。要分支就用脚本自己写。
//
// 节点是**资源引用**：script 节点指向 assets/scripts 下的脚本，browser 节点指向
// assets/browser/workflows 下的工作流；画布只存「用哪个资源 + 放哪」，不复制资源正文。
import { z } from 'zod';
import { badInput } from '../errors/index.js';

/** 画布坐标：纯展示，不影响执行顺序。 */
const position = {
  x: z.number().default(0),
  y: z.number().default(0),
};

export const scriptNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal('script'),
  title: z.string().optional(),
  /** 节点输出变量名：运行后从 stdout（key=value 行 / JSON 对象）里提取，供下游 {{节点id.变量名}} 引用 */
  outputs: z.array(z.string().min(1)).optional(),
  ...position,
  config: z.object({
    /** 脚本名（assets/scripts/<name>.mjs；不带扩展名） */
    script: z.string().min(1),
    /** 传给脚本的参数（逐个 token，不经 shell） */
    args: z.array(z.string()).default([]),
    /** 先装载的共享函数面板（.shared.mjs） */
    panel: z.string().optional(),
  }),
});

export const browserNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal('browser'),
  title: z.string().optional(),
  /** 节点输出变量名：运行后取工作流变量袋里的同名变量，供下游 {{节点id.变量名}} 引用 */
  outputs: z.array(z.string().min(1)).optional(),
  ...position,
  config: z.object({
    /** 浏览器工作流名（assets/browser/workflows/<name>.yaml|json） */
    workflow: z.string().min(1),
    /** 覆盖该工作流 vars 的键值 */
    vars: z.record(z.string(), z.string()).default({}),
    /** 有头/无头：省略则走 env / 工作流自身设置 */
    headless: z.boolean().optional(),
  }),
});

export const orchestrationNodeSchema = z.discriminatedUnion('type', [
  scriptNodeSchema,
  browserNodeSchema,
]);

export const orchestrationEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const orchestrationSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  description: z.string().optional(),
  /**
   * 流程级变量：节点里的脚本参数 / 浏览器 vars 用 {{name}} 引用。
   * 内置 cwd（本次运行的当前目录）与 project（cwd 的目录名）无需声明；
   * 声明项按顺序展开，后面的项可以引用前面的项（如 revFile 引用 outDir）。
   */
  vars: z.record(z.string(), z.string()).default({}),
  nodes: z.array(orchestrationNodeSchema).default([]),
  edges: z.array(orchestrationEdgeSchema).default([]),
});

export type ScriptNode = z.output<typeof scriptNodeSchema>;
export type BrowserNode = z.output<typeof browserNodeSchema>;
export type OrchestrationNode = z.output<typeof orchestrationNodeSchema>;
export type OrchestrationEdge = z.output<typeof orchestrationEdgeSchema>;
export type Orchestration = z.output<typeof orchestrationSchema>;

/** 名字即文件名：只允许安全字符，挡住路径穿越。 */
export function assertFlowName(name: unknown): string {
  const n = String(name ?? '').trim();
  if (!n) throw badInput('缺少编排名');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(n)) {
    throw badInput(`编排名非法（字母/数字/._-，且不以符号开头）: ${n}`);
  }
  return n;
}

/**
 * 校验并归一化一份编排，同时检查「单链」约束：
 * 所有节点最多一进一出、无环、连线两端都存在、且连通成一条覆盖全部节点的链。
 * 返回按执行顺序排好的节点（入口 → 出口）。
 */
export function parseOrchestration(input: unknown): { flow: Orchestration; order: OrchestrationNode[] } {
  const flow = orchestrationSchema.parse(input);
  return { flow, order: chainOrder(flow) };
}

/** 按 edges 求单链顺序；不合法时抛出可操作的错误。 */
export function chainOrder(flow: Orchestration): OrchestrationNode[] {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  if (byId.size !== flow.nodes.length) {
    throw badInput('节点 id 重复');
  }
  const out = new Map<string, string>();
  const inc = new Map<string, string>();
  for (const e of flow.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) {
      throw badInput(`连线指向不存在的节点: ${e.from} → ${e.to}`);
    }
    if (out.has(e.from)) {
      throw badInput(`节点 ${e.from} 有多条出边：当前执行器只支持单链`);
    }
    if (inc.has(e.to)) {
      throw badInput(`节点 ${e.to} 有多条入边：当前执行器只支持单链`);
    }
    out.set(e.from, e.to);
    inc.set(e.to, e.from);
  }

  const order: OrchestrationNode[] = [];
  const start = flow.nodes.find((n) => !inc.has(n.id));
  if (!start) {
    if (!flow.nodes.length) return order;
    throw badInput('找不到入口节点（所有节点都有入边 → 有环）');
  }
  const seen = new Set<string>();
  let cur: OrchestrationNode | undefined = start;
  while (cur) {
    if (seen.has(cur.id)) {
      throw badInput(`连线成环（节点 ${cur.id} 重复出现）`);
    }
    seen.add(cur.id);
    order.push(cur);
    const next: string | undefined = out.get(cur.id);
    cur = next ? byId.get(next) : undefined;
  }
  if (seen.size !== flow.nodes.length) {
    const loose = flow.nodes.filter((n) => !seen.has(n.id)).map((n) => n.id);
    throw badInput(`有节点不在主链上（缺少连线）: ${loose.join(', ')}`);
  }
  return order;
}

/** 新增节点时接在链尾：返回需要补的边（让「加到画布」总是能直接跑）。 */
export function appendEdge(flow: Orchestration, nodeId: string): OrchestrationEdge[] {
  try {
    const order = chainOrder(flow);
    const tail = order[order.length - 1];
    return tail ? [{ from: tail.id, to: nodeId }] : [];
  } catch {
    // 原有连线已经坏了：不再添乱，交给 validate 报出来
    return [];
  }
}
