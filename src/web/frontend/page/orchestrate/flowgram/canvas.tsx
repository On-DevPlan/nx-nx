// 画布：coze 同款 FlowGram（@flowgram.ai/free-layout-editor 1.0.16）自由布局工作台。
//
// 底座来自 coze-studio 的 workflow playground / render 包（字节级复制见 coze-src/，
// 适配见 flowgram/）。本地适配的三条边界：
//   1. 图数据仍是 nx-nx 的 Orchestration（core/orchestrate/schema.ts）：
//      FlowGram 文档与 flow prop 做双向同步，单链规则统一走 core/orchestrate/graph.ts；
//   2. 节点只有 script / browser 两种，节点卡用 CanvasViewContext 读展示态；
//   3. 交互能力：缩放/平移（内置）、小地图（minimap-plugin）、网格吸附（free-snap-plugin）、
//      双向端口拖线 / 拖已有连线改接（canAddLine 用 core 的 relinkError/relinkEdge 重排单链）、
//      Delete 删节点/边、整理布局由外部改 flow 坐标驱动。
import '@flowgram.ai/free-layout-editor/index.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FreeLayoutEditor,
  PositionData,
  WorkflowContentChangeType,
  createFreeSnapPlugin,
  createMinimapPlugin,
  type FreeLayoutPluginContext,
  type WorkflowContentChangeEvent,
  type WorkflowJSON,
} from './index.js';
import type { Orchestration } from '../../../../../core/orchestrate/schema.js';
import {
  moveNode,
  relinkEdge,
  relinkError,
  removeEdge,
  removeNode,
} from '../../../../../core/orchestrate/graph.js';
import { CanvasViewContext, type CanvasViewState } from './context.js';
import { OcNodeRender } from './node-render.js';
import { OcCanvasToolbar } from './toolbar.js';
import { ORCH_NODE_REGISTRIES } from './registries.js';
import type { NodeRun } from '../shared.js';

export interface CanvasProps {
  flow: Orchestration;
  order: string[];
  selected: string | null;
  runById: Map<string, NodeRun>;
  onSelect: (id: string | null) => void;
  /** 画布内部交互（连线/删节点/删边/拖动）产生的下一份 flow。 */
  onChange: (next: Orchestration) => void;
  /** 单链规则拒绝连线等原因，交给父组件展示。 */
  onHint: (msg: string) => void;
}

const MATERIALS = { renderDefaultNode: OcNodeRender };
const PLUGINS = () => [
  createMinimapPlugin({}),
  createFreeSnapPlugin({ enableGridSnapping: true, gridSize: 12, enableEdgeSnapping: true }),
];

function toWorkflowJson(flow: Orchestration): WorkflowJSON {
  return {
    nodes: flow.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      meta: { position: { x: n.x, y: n.y } },
      data: { title: n.title ?? '' },
    })),
    edges: flow.edges.map((e) => ({ sourceNodeID: e.from, targetNodeID: e.to })),
  };
}

interface EdgeJson {
  sourceNodeID?: string;
  targetNodeID?: string;
}

/** 把 flow prop 的差异补进 FlowGram 文档（外部加节点 / 整理布局 / 删节点后接回链路）。 */
function syncFlowToDoc(ctx: FreeLayoutPluginContext, flow: Orchestration, syncing: { current: boolean }): void {
  const doc = ctx.document;
  syncing.current = true;
  try {
    const docNodes = new Map(doc.getAllNodes().map((n) => [n.id, n]));
    const flowIds = new Set(flow.nodes.map((n) => n.id));
    for (const [id, dn] of docNodes) {
      if (!flowIds.has(id)) dn.dispose();
    }
    for (const n of flow.nodes) {
      const dn = docNodes.get(n.id);
      if (!dn) {
        doc.createWorkflowNode({
          id: n.id,
          type: n.type,
          meta: { position: { x: n.x, y: n.y } },
          data: { title: n.title ?? '' },
        });
        continue;
      }
      const pos = dn.getData(PositionData);
      if (Math.round(pos.x) !== n.x || Math.round(pos.y) !== n.y) {
        pos.update({ x: n.x, y: n.y });
      }
    }
    const docEdges = new Map<string, ReturnType<typeof doc.getAllEdges>[number]>();
    for (const line of doc.getAllEdges()) {
      const from = line.info.from;
      const to = line.info.to;
      if (from && to) docEdges.set(`${from}->${to}`, line);
    }
    const flowEdgeKeys = new Set(flow.edges.map((e) => `${e.from}->${e.to}`));
    for (const [key, line] of docEdges) {
      if (!flowEdgeKeys.has(key)) line.dispose();
    }
    for (const e of flow.edges) {
      if (!docEdges.has(`${e.from}->${e.to}`)) {
        doc.linesManager.createLine({ from: e.from, to: e.to });
      }
    }
  } finally {
    syncing.current = false;
  }
}

interface QueuedEvent {
  type: WorkflowContentChangeType;
  id?: string;
  from?: string;
  to?: string;
  x?: number;
  y?: number;
}

export function Canvas({ flow, order, selected, runById, onSelect, onChange, onHint }: CanvasProps) {
  // FlowGram 只在挂载时读 initialData；切换编排由父组件用 key={flow.name} 重挂载。
  const [initialData] = useState(() => toWorkflowJson(flow));
  const viewState = useMemo<CanvasViewState>(() => ({ flow, order, runById }), [flow, order, runById]);

  const flowRef = useRef(flow);
  flowRef.current = flow;
  const ctxRef = useRef<FreeLayoutPluginContext | null>(null);
  const syncingRef = useRef(false);
  const [ready, setReady] = useState(false);
  const callbacksRef = useRef({ onChange, onHint, onSelect });
  callbacksRef.current = { onChange, onHint, onSelect };

  const pendingRef = useRef<QueuedEvent[]>([]);
  const scheduledRef = useRef(false);
  const selectionDisposeRef = useRef<{ dispose: () => void } | null>(null);

  const flush = useCallback(() => {
    scheduledRef.current = false;
    const events = pendingRef.current;
    pendingRef.current = [];
    if (!events.length) return;

    let next = flowRef.current;
    const deleted = new Set<string>();
    // 先处理删节点（并把链路接回去），再处理删边——节点被删时连带触发的
    // DELETE_LINE 此时在 next 里已不存在，removeEdge 自然变成 no-op。
    for (const ev of events) {
      if (ev.type !== WorkflowContentChangeType.DELETE_NODE || !ev.id) continue;
      if (next.nodes.some((n) => n.id === ev.id)) {
        deleted.add(ev.id);
        next = removeNode(next, ev.id);
      }
    }
    for (const ev of events) {
      if (ev.type === WorkflowContentChangeType.DELETE_LINE && ev.from && ev.to) {
        if (!deleted.has(ev.from) && !deleted.has(ev.to)) next = removeEdge(next, ev.from, ev.to);
      }
    }
    for (const ev of events) {
      if (ev.type === WorkflowContentChangeType.ADD_LINE && ev.from && ev.to) {
        try {
          next = relinkEdge(next, ev.from, ev.to);
          callbacksRef.current.onHint('');
        } catch (e) {
          callbacksRef.current.onHint((e as Error).message);
          const ctx = ctxRef.current;
          if (ctx) syncFlowToDoc(ctx, next, syncingRef);
        }
      }
    }
    for (const ev of events) {
      if (ev.type === WorkflowContentChangeType.MOVE_NODE && ev.id && typeof ev.x === 'number' && typeof ev.y === 'number') {
        if (next.nodes.some((n) => n.id === ev.id)) next = moveNode(next, ev.id, ev.x, ev.y);
      }
    }
    if (next !== flowRef.current) {
      flowRef.current = next;
      callbacksRef.current.onChange(next);
    }
  }, []);

  const queue = useCallback(
    (ev: QueuedEvent) => {
      pendingRef.current.push(ev);
      if (scheduledRef.current) return;
      scheduledRef.current = true;
      queueMicrotask(flush);
    },
    [flush],
  );

  const handleContentChange = useCallback(
    (_ctx: FreeLayoutPluginContext, ev: WorkflowContentChangeEvent) => {
      if (syncingRef.current) return;
      const entity = ev.entity as { id?: string };
      switch (ev.type) {
        case WorkflowContentChangeType.ADD_LINE: {
          const j = ev.toJSON() as EdgeJson;
          if (j.sourceNodeID && j.targetNodeID) queue({ type: ev.type, from: j.sourceNodeID, to: j.targetNodeID });
          break;
        }
        case WorkflowContentChangeType.DELETE_LINE: {
          const j = ev.toJSON() as EdgeJson;
          if (j.sourceNodeID && j.targetNodeID) queue({ type: ev.type, from: j.sourceNodeID, to: j.targetNodeID });
          break;
        }
        case WorkflowContentChangeType.DELETE_NODE: {
          if (entity.id) queue({ type: ev.type, id: entity.id });
          break;
        }
        case WorkflowContentChangeType.MOVE_NODE: {
          const j = ev.toJSON() as { x?: number; y?: number };
          if (entity.id && typeof j.x === 'number' && typeof j.y === 'number') {
            queue({ type: ev.type, id: entity.id, x: j.x, y: j.y });
          }
          break;
        }
        default:
          break;
      }
    },
    [queue],
  );

  const handleLoad = useCallback((ctx: FreeLayoutPluginContext) => {
    ctxRef.current = ctx;
    // FlowGram 的 Delete 快捷键会清空 selection（entities=[]），此时不能把
    // 「取消节点选中」误报成「删除节点」——删节点由 DELETE_NODE 事件驱动。
    const d = ctx.selection.onSelectionChanged((entities) => {
      const first = entities[0] as { id?: string; flowNodeType?: string } | undefined;
      if (first && first.flowNodeType && first.id) callbacksRef.current.onSelect(first.id);
    });
    selectionDisposeRef.current = d;
    // 等节点尺寸测量完再适配视图，避免全部缩在左上角。
    window.setTimeout(() => {
      try {
        ctx.tools.fitView();
      } catch {
        // 画布已卸载时忽略
      }
    }, 120);
    setReady(true);
  }, []);

  useEffect(
    () => () => {
      selectionDisposeRef.current?.dispose();
      selectionDisposeRef.current = null;
    },
    [],
  );

  // flow prop 变化（外部加节点 / 整理布局 / 删除后重连）→ 同步进 FlowGram 文档。
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || !ready) return;
    syncFlowToDoc(ctx, flow, syncingRef);
  }, [flow, ready]);

  // 外部选中（例如从资源面板刚加的节点）→ 同步 FlowGram 的选中态。
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || !ready || !selected) return;
    const node = ctx.document.getNode(selected);
    if (node && !ctx.selection.selection.includes(node)) {
      ctx.selection.selection = [node];
    } else if (!node) {
      // 父组件已不在任何节点上（例如刚删完），清掉 FlowGram 的残留选中，
      // 否则下一次 Delete 快捷键会连带删掉一个实际上已不存在的节点。
      ctx.selection.selection = [];
    }
  }, [selected, ready]);

  const canAddLine = useCallback(
    (_ctx: FreeLayoutPluginContext, fromPort: { node?: { id?: string }; portType?: string }, toPort: { node?: { id?: string }; portType?: string }) => {
      const from = fromPort.node?.id;
      const to = toPort.node?.id;
      if (!from || !to) return false;
      if (fromPort.portType !== 'output' || toPort.portType !== 'input') {
        callbacksRef.current.onHint('只能从输出端口连到输入端口');
        return false;
      }
      const err = relinkError(flowRef.current, from, to);
      if (err) {
        callbacksRef.current.onHint(err);
        return false;
      }
      return true;
    },
    [],
  );

  // 拖已有连线改接时，FlowGram 会先申请删掉原线；只有真的落到新端口（newLineInfo 存在）
  // 才允许删。落到空白处（silent === false 且没有新线）时保留原线，避免「拖一下线就没了」。
  // 键盘 Delete 走 canRemove(line)（silent 为 undefined），不受这条限制。
  const canDeleteLine = useCallback(
    (
      _ctx: FreeLayoutPluginContext,
      _line: unknown,
      newLineInfo?: unknown,
      silent?: boolean,
    ) => !(newLineInfo === undefined && silent === false),
    [],
  );

  return (
    <div className="oc-canvas oc-fg-canvas" data-testid="oc-fg-canvas">
      <CanvasViewContext.Provider value={viewState}>
        <FreeLayoutEditor
          initialData={initialData}
          nodeRegistries={ORCH_NODE_REGISTRIES}
          materials={MATERIALS}
          plugins={PLUGINS}
          twoWayConnection
          canAddLine={canAddLine}
          canDeleteLine={canDeleteLine}
          onLoad={handleLoad}
          onContentChange={handleContentChange}
        >
          <OcCanvasToolbar />
        </FreeLayoutEditor>
      </CanvasViewContext.Provider>
      {flow.nodes.length === 0 ? (
        <div className="oc-fg-empty" data-testid="oc-fg-empty">
          <div>从中间资源面板点 + 添加节点</div>
          <div className="muted">按住节点两侧圆点拖到另一个节点即可连线</div>
        </div>
      ) : (
        <div className="oc-fg-hint" data-testid="oc-fg-hint">
          拖圆点连线 · 拖连线改接 · 点连线后按 Delete 删除
        </div>
      )}
    </div>
  );
}
