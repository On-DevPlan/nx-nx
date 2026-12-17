// 画布：React Flow（@xyflow/react）驱动的节点图。
//
// 为什么不继续手写 SVG：上一版只有「拖动 + 一条贝塞尔」，缩放 / 平移 / 小地图 /
// 框选 / 从端口拖线全没有，和 coze 那种工作台差的是整套交互底座。React Flow 是
// 这个生态里最成熟的开源节点图组件（MIT），React 19 可用；coze 自己用的是
// FlowGram（同样开源，但绑 React 18 + inversify 运行时），这里选前者是为了
// 不把一整套 DI 运行时搬进 nx-nx 的面板。
//
// 仍然刻意不做 DAG：连线只是「单链」的表达，非法连接由 core/orchestrate/graph.ts
// 拒绝并把原因交回父组件展示。画布不自己发明执行语义。
import { useCallback, useEffect, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Badge, Tag } from 'antd';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import { NODE_W, resourceOf, type NodeRun } from './shared.js';

interface OcNodeData extends Record<string, unknown> {
  node: OrchestrationNode;
  /** 在单链里的序号（1 起）；-1 表示没接上链 */
  index: number;
  run?: NodeRun;
}

type OcNode = Node<OcNodeData, 'oc'>;
type OcEdge = Edge<{ from: string; to: string }>;

interface CanvasProps {
  flow: Orchestration;
  order: string[];
  selected: string | null;
  runById: Map<string, NodeRun>;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void;
  onConnect: (from: string, to: string) => void;
  onRemoveNode: (id: string) => void;
  onRemoveEdge: (from: string, to: string) => void;
}

export function Canvas({
  flow,
  order,
  selected,
  runById,
  onSelect,
  onMove,
  onConnect,
  onRemoveNode,
  onRemoveEdge,
}: CanvasProps) {
  const [nodes, setNodes] = useState<OcNode[]>(() => toRfNodes(flow, order, selected, runById));
  // 边也有本地状态：点击选中 / Delete 删除都依赖 React Flow 选择模型，
  // 而 flow.edges 是真相——两者用 effect 对齐（同下面节点那一份）。
  const [edges, setEdges] = useState<OcEdge[]>(() => toRfEdges(flow));

  // flow 是真相：外部（配置面板 / 运行结果 / 切换编排）改了它，画布跟着重建。
  useEffect(() => {
    setNodes(toRfNodes(flow, order, selected, runById));
    setEdges(toRfEdges(flow));
  }, [flow, order, selected, runById]);

  const handleChanges = useCallback(
    (changes: NodeChange<OcNode>[]) => {
      setNodes((nds) => applyNodeChanges(changes, nds));
      // 点空白处 React Flow 发的是「取消选择」；这里只要把新选中的节点交给父组件。
      for (const c of changes) {
        if (c.type === 'select' && c.selected) onSelect(c.id);
      }
    },
    [onSelect],
  );

  const handleConnect = useCallback(
    (c: Connection) => {
      if (c.source && c.target) onConnect(c.source, c.target);
    },
    [onConnect],
  );

  const handleNodesDelete = useCallback(
    (deleted: OcNode[]) => {
      for (const n of deleted) onRemoveNode(n.id);
    },
    [onRemoveNode],
  );

  const handleEdgesDelete = useCallback(
    (deleted: OcEdge[]) => {
      for (const e of deleted) {
        const from = e.data?.from;
        const to = e.data?.to;
        if (from && to) onRemoveEdge(from, to);
      }
    },
    [onRemoveEdge],
  );

  return (
    <div className="oc-canvas">
      <ReactFlow<OcNode, OcEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={handleChanges}
        onEdgesChange={(changes) => setEdges((eds) => applyEdgeChanges(changes, eds))}
        onNodeDragStop={(_, n) => onMove(n.id, n.position.x, n.position.y)}
        onConnect={handleConnect}
        onNodesDelete={handleNodesDelete}
        onEdgesDelete={handleEdgesDelete}
        onNodeClick={(_, n) => onSelect(n.id)}
        onPaneClick={() => onSelect(null)}
        defaultEdgeOptions={{ type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 } }}
        deleteKeyCode={['Backspace', 'Delete']}
        fitView
        fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
        minZoom={0.25}
        maxZoom={1.6}
        snapToGrid
        snapGrid={[12, 12]}
        proOptions={{ hideAttribution: false }}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="#d9d9d6" />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          style={{ width: 132, height: 88 }}
          nodeColor={(n) => ((n.data as OcNodeData).node.type === 'browser' ? '#2f7d4f' : '#8b9096')}
          nodeStrokeWidth={0}
          maskColor="rgba(245,246,247,0.7)"
        />
        {!flow.nodes.length && (
          <Panel position="top-left" className="oc-canvas-empty muted">
            从左侧资源面板点 + 加入第一个节点，或直接从节点端口拖出连线
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}

function toRfNodes(
  flow: Orchestration,
  order: string[],
  selected: string | null,
  runById: Map<string, NodeRun>,
): OcNode[] {
  return flow.nodes.map((n) => ({
    id: n.id,
    type: 'oc',
    position: { x: n.x, y: n.y },
    data: { node: n, index: order.indexOf(n.id), run: runById.get(n.id) },
    selected: n.id === selected,
    dragHandle: '.oc-node-head',
    style: { width: NODE_W },
  }));
}

function edgeId(from: string, to: string): string {
  return `${from}->${to}`;
}

/**
 * 把 flow.edges 映射成 React Flow 的边，并按两个节点的相对位置挑端口：
 * 上下叠放走 底→顶，左右并排走 右→左。这样连线端点总是贴在朝对方的那条边上，
 * 线路不会绕出去再绕回来。
 */
function toRfEdges(flow: Orchestration): OcEdge[] {
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  return flow.edges.map((e) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    const vertical = a && b ? Math.abs(b.y - a.y) >= Math.abs(b.x - a.x) : true;
    return {
      id: edgeId(e.from, e.to),
      source: e.from,
      target: e.to,
      sourceHandle: vertical ? 'b' : 'r',
      targetHandle: vertical ? 't' : 'l',
      data: { from: e.from, to: e.to },
    };
  });
}

/** 节点卡片：脚本 / 浏览器共用一套骨架（类型只决定左侧色条与标签）。 */
function FlowNodeCard({ data, selected }: NodeProps<OcNode>) {
  const { node, index, run } = data;
  const args = node.type === 'script' ? node.config.args.length : 0;
  const vars = node.type === 'browser' ? Object.keys(node.config.vars).length : 0;
  return (
    <div
      className={
        'oc-node' +
        (node.type === 'script' ? ' is-script' : ' is-browser') +
        (selected ? ' is-selected' : '') +
        (run?.status === 'failed' ? ' is-failed' : '') +
        (run?.status === 'ok' ? ' is-ok' : '')
      }
    >
      <Handle id="t" type="target" position={Position.Top} className="oc-port" />
      <Handle id="l" type="target" position={Position.Left} className="oc-port" />
      <div className="oc-node-head">
        <span className="oc-node-index">{index >= 0 ? index + 1 : '?'}</span>
        <span className="oc-node-title">{node.title || resourceOf(node)}</span>
        {run && <Badge status={run.status === 'ok' ? 'success' : 'error'} />}
      </div>
      <div className="oc-node-body">
        <Tag className="oc-node-type">{node.type === 'script' ? '脚本' : '浏览器'}</Tag>
        <span className="oc-node-res mono">{resourceOf(node)}</span>
      </div>
      <div className="oc-node-foot muted">
        {run
          ? `${run.status === 'ok' ? '完成' : '失败'} · ${run.durationMs}ms`
          : node.type === 'script'
            ? args
              ? `参数 ${args} 个`
              : '无参数'
            : vars
              ? `覆盖 ${vars} 个变量`
              : '默认变量'}
      </div>
      <Handle id="b" type="source" position={Position.Bottom} className="oc-port" />
      <Handle id="r" type="source" position={Position.Right} className="oc-port" />
    </div>
  );
}

// nodeTypes 必须是稳定引用，否则 React Flow 每次渲染都重建节点树。
const nodeTypes = { oc: FlowNodeCard } as unknown as NodeTypes;
