// 画布编辑的纯函数：加节点 / 连边 / 删边 / 删节点 / 移动。
//
// 为什么放在 core 而不是前端：这些操作全都在维护「单链」这条硬约束
// （一个节点最多一进一出、无环）。画布、CLI、单测共用同一份规则，
// 才能保证「画布上能拼出来的结构」和「执行器肯跑的结构」是同一套。
//
// 约束细节与 schema.chainOrder 对齐：这里只做**编辑期**的增量校验，
// 全量校验仍然由 parseOrchestration / chainOrder 在保存与运行时兜底。
import { badInput, notFound } from '../errors/index.js';
import {
  appendEdge,
  chainOrder,
  type Orchestration,
  type OrchestrationEdge,
  type OrchestrationNode,
} from './schema.js';

function findByNode(flow: Orchestration, id: string): OrchestrationNode {
  const node = flow.nodes.find((n) => n.id === id);
  if (!node) throw notFound(`节点不存在: ${id}`);
  return node;
}

/** 人读的节点称呼：标题优先，其次 id。 */
function label(node: OrchestrationNode): string {
  return node.title || node.id;
}

/**
 * 检查 from → to 能不能连：合法返回 null，非法返回可直接展示的原因。
 * 画布的 canAddLine（拖线预览阶段）和 connectEdge（提交阶段）共用这一份规则。
 */
export function validateConnect(flow: Orchestration, from: string, to: string): string | null {
  if (from === to) return '节点不能连到自己';
  const a = flow.nodes.find((n) => n.id === from);
  const b = flow.nodes.find((n) => n.id === to);
  if (!a) return `节点不存在: ${from}`;
  if (!b) return `节点不存在: ${to}`;

  if (flow.edges.some((e) => e.from === from && e.to === to)) {
    return `连线已存在：${label(a)} → ${label(b)}`;
  }
  const out = flow.edges.find((e) => e.from === from);
  if (out) {
    const tail = flow.nodes.find((n) => n.id === out.to);
    return `「${label(a)}」已有出边 → ${tail ? label(tail) : out.to}；单链只允许一出一进`;
  }
  const inc = flow.edges.find((e) => e.to === to);
  if (inc) {
    const head = flow.nodes.find((n) => n.id === inc.from);
    return `「${label(b)}」已有入边 ← ${head ? label(head) : inc.from}；单链只允许一出一进`;
  }
  if (reaches(flow, to, from)) {
    return `连线会成环：${label(a)} → ${label(b)} 已经能绕回 ${label(a)}`;
  }
  return null;
}

/**
 * 连一条 from → to 的边，并就地检查单链约束。
 * 失败时抛出可直接展示给用户的原因（画布把它放进 Alert）。
 */
export function connectEdge(flow: Orchestration, from: string, to: string): Orchestration {
  const err = validateConnect(flow, from, to);
  if (err) throw badInput(err);
  return { ...flow, edges: [...flow.edges, { from, to }] };
}

/**
 * 拖线重建单链时的节点顺序：
 *   - 链路完整时直接用 chainOrder；
 *   - 链路被删断（有孤立节点 / 多段）时，按现有连线把各段串起来，再按节点数组顺序补上孤立节点，
 *     这样把两段接起来时不会打乱段内已有顺序。
 */
function relinkOrder(flow: Orchestration): string[] {
  try {
    return chainOrder(flow).map((n) => n.id);
  } catch {
    const ids = new Set(flow.nodes.map((n) => n.id));
    const out = new Map<string, string>();
    const inc = new Set<string>();
    for (const e of flow.edges) {
      if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
      if (out.has(e.from) || inc.has(e.to)) continue;
      out.set(e.from, e.to);
      inc.add(e.to);
    }
    const order: string[] = [];
    const seen = new Set<string>();
    for (const n of flow.nodes) {
      if (inc.has(n.id) || seen.has(n.id)) continue;
      let cur: string | undefined = n.id;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        order.push(cur);
        cur = out.get(cur);
      }
    }
    for (const n of flow.nodes) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      order.push(n.id);
    }
    return order;
  }
}

/**
 * 拖线校验 + 语义：把 from 的下一站接成 to（「重新接线」）。
 *
 * 单链约束下每个节点本来就只能一出一进，所以拖线不是加法而是重排：
 * 把 to 从当前位置移到 from 后面，其余节点相对顺序不变，再按新顺序重建连线。
 * 这样已连好的节点之间也能直接拖线改顺序，结果永远是一条合法单链。
 * 不合法（自连 / 节点不存在 / 这条边已在）返回可直接展示的原因。
 */
export function relinkError(flow: Orchestration, from: string, to: string): string | null {
  if (from === to) return '节点不能连到自己';
  const a = flow.nodes.find((n) => n.id === from);
  const b = flow.nodes.find((n) => n.id === to);
  if (!a) return `节点不存在: ${from}`;
  if (!b) return `节点不存在: ${to}`;
  if (flow.edges.some((e) => e.from === from && e.to === to)) {
    return `连线已存在：${label(a)} → ${label(b)}`;
  }
  return null;
}

/** 拖线落点：按 relinkError 校验通过后把 to 挪到 from 后面并重建单链。 */
export function relinkEdge(flow: Orchestration, from: string, to: string): Orchestration {
  const err = relinkError(flow, from, to);
  if (err) throw badInput(err);
  const order = relinkOrder(flow).filter((id) => id !== to);
  const at = order.indexOf(from);
  order.splice(at + 1, 0, to);
  const edges: OrchestrationEdge[] = [];
  for (let i = 0; i + 1 < order.length; i += 1) {
    const a = order[i];
    const b = order[i + 1];
    if (a && b) edges.push({ from: a, to: b });
  }
  return { ...flow, edges };
}

/** to 沿出边能否走到 target？用于连接前的成环检测。 */
export function reaches(flow: Orchestration, from: string, target: string): boolean {
  const out = new Map(flow.edges.map((e) => [e.from, e.to]));
  const seen = new Set<string>();
  let cur: string | undefined = from;
  while (cur && !seen.has(cur)) {
    if (cur === target) return true;
    seen.add(cur);
    cur = out.get(cur);
  }
  return false;
}

/** 删一条边；不存在时原样返回（画布的 Delete 可能重复触发）。 */
export function removeEdge(flow: Orchestration, from: string, to: string): Orchestration {
  const edges = flow.edges.filter((e) => !(e.from === from && e.to === to));
  return edges.length === flow.edges.length ? flow : { ...flow, edges };
}

/**
 * 删节点并把链路接回去：A → X → B 删 X 后变成 A → B。
 * 只删头/尾节点时直接断开即可，不会留下悬空边。
 */
export function removeNode(flow: Orchestration, id: string): Orchestration {
  findByNode(flow, id);
  const incoming = flow.edges.find((e) => e.to === id);
  const outgoing = flow.edges.find((e) => e.from === id);
  const edges: OrchestrationEdge[] = flow.edges.filter((e) => e.from !== id && e.to !== id);
  if (incoming && outgoing && incoming.from !== outgoing.to) {
    edges.push({ from: incoming.from, to: outgoing.to });
  }
  return { ...flow, nodes: flow.nodes.filter((n) => n.id !== id), edges };
}

/** 移动节点：画布坐标是纯展示，只做取整与负坐标夹紧。 */
export function moveNode(flow: Orchestration, id: string, x: number, y: number): Orchestration {
  findByNode(flow, id);
  const nx = Math.max(0, Math.round(x));
  const ny = Math.max(0, Math.round(y));
  return {
    ...flow,
    nodes: flow.nodes.map((n) => (n.id === id ? { ...n, x: nx, y: ny } : n)),
  };
}

/**
 * 加节点并自动接在链尾——「从资源面板点一下就能直接跑」。
 * 原链路已经坏掉时不添乱（appendEdge 会返回空），交给保存时的校验报出来。
 */
export function addNode(flow: Orchestration, node: OrchestrationNode): Orchestration {
  if (flow.nodes.some((n) => n.id === node.id)) throw badInput(`节点 id 重复: ${node.id}`);
  return { ...flow, nodes: [...flow.nodes, node], edges: [...flow.edges, ...appendEdge(flow, node.id)] };
}

/** 节点 id 只用 n1、n2…：画布上可读，也不会和资源名混在一起。 */
export function nextNodeId(flow: Orchestration): string {
  let i = 1;
  const ids = new Set(flow.nodes.map((n) => n.id));
  while (ids.has(`n${i}`)) i += 1;
  return `n${i}`;
}

/** 自动排列的步长：与画布节点卡高度（76）+ 40 间距对齐。 */
const LAYOUT_X = 40;
const LAYOUT_Y = 28;
const LAYOUT_GAP = 116;

/** 新节点的落点：接在已有节点最下方，避开手动拖过的位置。 */
export function nextNodePosition(flow: Orchestration): { x: number; y: number } {
  if (!flow.nodes.length) return { x: LAYOUT_X, y: LAYOUT_Y };
  return { x: LAYOUT_X, y: Math.max(...flow.nodes.map((n) => n.y)) + LAYOUT_GAP };
}

/**
 * 「整理布局」：按链顺序竖直排开。
 * 连线乱拖之后一键回到能读的样子；链路本身不合法时按数组顺序排（不阻断编辑）。
 */
export function arrangeChain(flow: Orchestration): Orchestration {
  let order: OrchestrationNode[];
  try {
    order = chainOrder(flow);
  } catch {
    order = flow.nodes;
  }
  const place = new Map(order.map((n, i) => [n.id, { x: LAYOUT_X, y: LAYOUT_Y + i * LAYOUT_GAP }]));
  return { ...flow, nodes: flow.nodes.map((n) => ({ ...n, ...(place.get(n.id) ?? {}) })) };
}

/** 画布/节点配置面板可引用的变量：内置 + 流程变量 + 上游节点的输出变量。 */
export interface VarRef {
  /** 引用键：写进 {{key}} 的名字 */
  key: string;
  label: string;
  kind: 'builtin' | 'flow' | 'node';
}

/**
 * 给定节点，列出它在参数里可以引用的变量：
 * 上游节点按单链顺序取（只包含排在它前面的节点），本节点自己的输出不能自引用。
 * 链路不合法时退回数组顺序，保证编辑期仍然有可选项。
 */
export function availableVarsFor(flow: Orchestration, nodeId: string | null): VarRef[] {
  const refs: VarRef[] = [
    { key: 'cwd', label: '当前目录', kind: 'builtin' },
    { key: 'project', label: '目录名', kind: 'builtin' },
  ];
  for (const key of Object.keys(flow.vars ?? {})) {
    refs.push({ key, label: '流程变量', kind: 'flow' });
  }
  if (!nodeId) return refs;
  let order: OrchestrationNode[];
  try {
    order = chainOrder(flow);
  } catch {
    order = flow.nodes;
  }
  const idx = order.findIndex((n) => n.id === nodeId);
  if (idx < 0) return refs;
  for (const node of order.slice(0, idx)) {
    const names = new Set<string>(node.outputs ?? []);
    names.add('output');
    for (const name of names) {
      refs.push({ key: `${node.id}.${name}`, label: `${node.title || node.id} 输出`, kind: 'node' });
    }
  }
  return refs;
}
