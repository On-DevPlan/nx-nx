// 节点卡渲染：适配自 coze-studio 的
//   node-render/node-render-new/{index,wrapper,ports,header,placeholder,error}.tsx
//   custom-port/index.tsx
// （见 coze-src/workflow/playground/components/...）。
//
// 本地适配点：
//   - 节点数据来自 CanvasViewContext（flow / 运行结果），不再走 coze 的
//     WorkflowNode 表单与全局状态；
//   - 端口用 FlowGram 1.0.16 的 WorkflowPortRender（等价于 coze 的 custom-port）；
//   - 文案与标签换成 Semi UI 的 Tag。
import { useContext } from 'react';
import { Tag } from '@douyinfe/semi-ui';
import type { OrchestrationNode } from '../../../../../core/orchestrate/schema.js';
import { CanvasViewContext } from './context.js';
import { WorkflowPortRender, useNodeRender, type WorkflowNodeRenderProps } from './index.js';
import { resourceOf } from '../shared.js';

function typeLabel(type: string): string {
  return type === 'script' ? '脚本' : '浏览器';
}

function NodeBody({ node }: { node: OrchestrationNode }) {
  const args = node.type === 'script' ? node.config.args.length : 0;
  const vars = node.type === 'browser' ? Object.keys(node.config.vars).length : 0;
  const outputs = node.outputs?.length ?? 0;
  return (
    <div className="oc-node-body">
      <Tag size="small" className="oc-node-type" color={node.type === 'script' ? 'grey' : 'green'}>
        {typeLabel(node.type)}
      </Tag>
      <span className="oc-node-res mono">{resourceOf(node)}</span>
      <span className="muted oc-node-foot">
        {node.type === 'script'
          ? args
            ? `参数 ${args} 个`
            : '无参数'
          : vars
            ? `覆盖 ${vars} 个变量`
            : '默认变量'}
        {outputs ? ` · 输出 ${outputs}` : ''}
      </span>
    </div>
  );
}

export function OcNodeRender({ node }: WorkflowNodeRenderProps) {
  const { selected, activated, startDrag, ports, selectNode, nodeRef, onFocus, onBlur } = useNodeRender();
  const view = useContext(CanvasViewContext);
  const n = view?.flow.nodes.find((x) => x.id === node.id) ?? null;
  const index = view ? view.order.indexOf(node.id) : -1;
  const run = view?.runById.get(node.id);
  const type = n?.type ?? String(node.flowNodeType);
  const title = n?.title || (n ? resourceOf(n) : node.id);

  return (
    <div
      className={
        'oc-node' +
        (type === 'script' ? ' is-script' : ' is-browser') +
        (selected ? ' is-selected' : '') +
        (activated ? ' is-activated' : '') +
        (run?.status === 'failed' ? ' is-failed' : '') +
        (run?.status === 'ok' ? ' is-ok' : '')
      }
      data-node-id={node.id}
      data-node-selected={String(selected)}
      ref={nodeRef}
      draggable
      onDragStart={startDrag}
      onClick={selectNode}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div className="oc-node-head">
        <span className="oc-node-index">{index >= 0 ? index + 1 : '?'}</span>
        <span className="oc-node-title">{title}</span>
        {run && <span className={'oc-run-dot is-' + run.status} aria-label={run.status === 'ok' ? '完成' : '失败'} />}
      </div>
      {n ? <NodeBody node={n} /> : <div className="oc-node-body muted">{node.id}</div>}
      {run && (
        <div className="oc-node-foot muted">
          {run.status === 'ok' ? '完成' : '失败'} · {run.durationMs}ms
        </div>
      )}
      {ports.map((p) => (
        <WorkflowPortRender key={p.id} entity={p} className="oc-port" />
      ))}
    </div>
  );
}
