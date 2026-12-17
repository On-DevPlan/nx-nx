// 画布：节点卡片 + SVG 贝塞尔连线 + 拖动。参考 coze 画布的最小可用形态——
// 不做缩放/小地图/吸附，先把「看得见链路、拖得动、点得选」做扎实。
import { useRef } from 'react';
import { Badge, Tag } from 'antd';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import { NODE_H, NODE_W, resourceOf, type NodeRun } from './shared.js';

interface CanvasProps {
  flow: Orchestration;
  order: string[];
  selected: string | null;
  runById: Map<string, NodeRun>;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}

export function Canvas({ flow, order, selected, runById, onSelect, onMove }: CanvasProps) {
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const width = Math.max(560, ...flow.nodes.map((n) => n.x + NODE_W + 80));
  const height = Math.max(420, ...flow.nodes.map((n) => n.y + NODE_H + 80));

  return (
    <div
      className="oc-canvas"
      onPointerMove={(e) => {
        if (!drag.current) return;
        const { id, dx, dy } = drag.current;
        onMove(id, Math.max(0, Math.round(e.clientX - dx)), Math.max(0, Math.round(e.clientY - dy)));
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      <div className="oc-canvas-inner" style={{ minWidth: width, minHeight: height }}>
        <svg className="oc-edges" width={width} height={height}>
          {flow.edges.map((e) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            const d = edgePath(a, b);
            return <path key={`${e.from}->${e.to}`} d={d} className="oc-edge" />;
          })}
        </svg>

        {flow.nodes.map((n) => (
          <NodeCard
            key={n.id}
            node={n}
            index={order.indexOf(n.id)}
            run={runById.get(n.id)}
            selected={selected === n.id}
            onSelect={() => onSelect(n.id)}
            onDragStart={(e) => {
              drag.current = { id: n.id, dx: e.clientX - n.x, dy: e.clientY - n.y };
              onSelect(n.id);
            }}
          />
        ))}

        {!flow.nodes.length && (
          <div className="oc-canvas-empty muted">从左侧资源面板点 + 加入第一个节点</div>
        )}
        <OutputPanel flow={flow} runById={runById} />
      </div>
    </div>
  );
}

/**
 * 连线路径：默认右 → 左；当两个节点是「上下叠放」时改走底 → 顶，
 * 否则从同一列往下接会绕出一个难看的回环。
 */
function edgePath(a: OrchestrationNode, b: OrchestrationNode): string {
  const overlapX = a.x < b.x + NODE_W && b.x < a.x + NODE_W;
  if (overlapX && b.y > a.y + NODE_H) {
    const x1 = a.x + NODE_W / 2;
    const y1 = a.y + NODE_H;
    const x2 = b.x + NODE_W / 2;
    const y2 = b.y;
    const dy = Math.max(24, (y2 - y1) / 2);
    return `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
  }
  const x1 = a.x + NODE_W;
  const y1 = a.y + NODE_H / 2;
  const x2 = b.x;
  const y2 = b.y + NODE_H / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function NodeCard({
  node,
  index,
  run,
  selected,
  onSelect,
  onDragStart,
}: {
  node: OrchestrationNode;
  index: number;
  run?: NodeRun;
  selected: boolean;
  onSelect: () => void;
  onDragStart: (e: React.PointerEvent) => void;
}) {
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
      style={{ left: node.x, top: node.y, width: NODE_W }}
      onClick={onSelect}
    >
      <div
        className="oc-node-head"
        onPointerDown={(e) => {
          // 只有卡头可拖：卡身上的按钮/输入不该被拖动打断。
          if (!(e.target as HTMLElement).closest('.oc-node-head')) return;
          onDragStart(e);
        }}
      >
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
    </div>
  );
}

/** 运行输出贴在画布底部（节点卡保持紧凑，长日志单独一块）。 */
function OutputPanel({ flow, runById }: { flow: Orchestration; runById: Map<string, NodeRun> }) {
  const runs = flow.nodes.map((n) => runById.get(n.id)).filter((r): r is NodeRun => Boolean(r?.output));
  if (!runs.length) return null;
  return (
    <pre className="oc-output">
      {runs.map((r) => `# ${r.id} [${r.type}] ${r.status}\n${r.output ?? r.detail ?? ''}`).join('\n\n')}
    </pre>
  );
}
