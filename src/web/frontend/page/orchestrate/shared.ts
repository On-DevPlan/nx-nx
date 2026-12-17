// 编排画布的纯函数与常量：与 React 无关，view / canvas / inspector 共用。
import type { DispatchResult } from '../../../../modules/orchestrate/service.js';
import type { Orchestration } from '../../../../core/orchestrate/schema.js';

export const NODE_W = 216;
export const NODE_H = 76;

export type RunRes = Extract<DispatchResult, { op: 'run' }>;
export type NodeRun = RunRes['nodes'][number];

export function errMsg(e: unknown): string {
  return String((e as { message?: string } | undefined)?.message || e);
}

/** 节点 id 只用 n1、n2…：画布上可读，且不会和资源名混在一起。 */
export function nextId(flow: Orchestration): string {
  let i = 1;
  const ids = new Set(flow.nodes.map((n) => n.id));
  while (ids.has(`n${i}`)) i += 1;
  return `n${i}`;
}

/**
 * 按连线求单链顺序（画布展示用）。断链 / 环时按数组顺序兜底——
 * 真正的合法性由服务端 chainOrder 判定，画布不抢着报错。
 */
export function chainOf(flow: Orchestration): string[] {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const out = new Map(flow.edges.map((e) => [e.from, e.to]));
  const inc = new Set(flow.edges.map((e) => e.to));
  const start = flow.nodes.find((n) => !inc.has(n.id));
  if (!start) return flow.nodes.map((n) => n.id);
  const order: string[] = [];
  const seen = new Set<string>();
  let cur: string | undefined = start.id;
  while (cur && byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    order.push(cur);
    cur = out.get(cur);
  }
  for (const n of flow.nodes) if (!seen.has(n.id)) order.push(n.id);
  return order;
}

/** 节点资源名（脚本名 / 浏览器工作流名）。 */
export function resourceOf(node: Orchestration['nodes'][number]): string {
  return 'script' in node.config ? node.config.script : node.config.workflow;
}
