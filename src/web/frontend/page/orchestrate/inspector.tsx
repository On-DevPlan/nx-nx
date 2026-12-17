// 节点配置面板：所选节点的资源引用与参数。
// 节点 key 由父组件按 node.id 传入 → 切节点即重挂载，输入框草稿不会串到别的节点。
import { useState } from 'react';
import { Button, Empty, Input, InputNumber, Popconfirm, Segmented, Select, Space } from 'antd';
import { DeleteOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import type { Resources } from '../../../../modules/orchestrate/service.js';
import { errMsg } from './shared.js';

interface Props {
  node: OrchestrationNode;
  resources: Resources;
  onChange: (patch: Partial<OrchestrationNode>) => void;
  onRemove: () => void;
}

export function NodeInspector({ node, resources, onChange, onRemove }: Props) {
  return (
    <div className="oc-inspector-body">
      <div className="oc-field">
        <span className="muted">节点 id</span>
        <code className="mono">{node.id}</code>
      </div>
      <div className="oc-field">
        <span className="muted">标题</span>
        <Input size="small" value={node.title ?? ''} onChange={(e) => onChange({ title: e.target.value })} />
      </div>

      {node.type === 'script' ? (
        <ScriptFields node={node} resources={resources} onChange={onChange} />
      ) : (
        <BrowserFields node={node} resources={resources} onChange={onChange} />
      )}

      <div className="oc-field">
        <span className="muted">位置</span>
        <Space size={4}>
          <InputNumber size="small" value={node.x} onChange={(v) => onChange({ x: Number(v ?? 0) })} prefix="x" />
          <InputNumber size="small" value={node.y} onChange={(v) => onChange({ y: Number(v ?? 0) })} prefix="y" />
        </Space>
      </div>

      <Popconfirm title="删除这个节点？" okText="删除" cancelText="取消" onConfirm={onRemove}>
        <Button size="small" danger icon={<DeleteOutlined />} block>
          删除节点
        </Button>
      </Popconfirm>
      <div className="muted oc-hit">
        <ThunderboltOutlined /> 链路顺序由连线决定；当前执行器只支持单链。
      </div>
    </div>
  );
}

function ScriptFields({
  node,
  resources,
  onChange,
}: {
  node: Extract<OrchestrationNode, { type: 'script' }>;
  resources: Resources;
  onChange: Props['onChange'];
}) {
  return (
    <>
      <div className="oc-field">
        <span className="muted">脚本资源</span>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={node.config.script}
          options={resources.scripts.map((s) => ({ value: s.name, label: s.name }))}
          onChange={(v) => onChange({ config: { ...node.config, script: v } })}
        />
      </div>
      <div className="oc-field">
        <span className="muted">参数（每行一个 token）</span>
        <Input.TextArea
          size="small"
          rows={3}
          value={node.config.args.join('\n')}
          onChange={(e) =>
            onChange({
              config: {
                ...node.config,
                args: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean),
              },
            })
          }
        />
      </div>
      <div className="oc-field">
        <span className="muted">共享面板（可选）</span>
        <Input
          size="small"
          placeholder="demo.shared"
          value={node.config.panel ?? ''}
          onChange={(e) => onChange({ config: { ...node.config, panel: e.target.value || undefined } })}
        />
      </div>
    </>
  );
}

function BrowserFields({
  node,
  resources,
  onChange,
}: {
  node: Extract<OrchestrationNode, { type: 'browser' }>;
  resources: Resources;
  onChange: Props['onChange'];
}) {
  const [varsDraft, setVarsDraft] = useState(() => JSON.stringify(node.config.vars, null, 2));
  const [varsErr, setVarsErr] = useState('');

  return (
    <>
      <div className="oc-field">
        <span className="muted">浏览器资源</span>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={node.config.workflow}
          options={resources.browsers.map((b) => ({ value: b.name, label: b.name }))}
          onChange={(v) => onChange({ config: { ...node.config, workflow: v } })}
        />
      </div>
      <div className="oc-field">
        <span className="muted">变量覆盖（JSON）</span>
        <Input.TextArea
          size="small"
          rows={4}
          className="mono"
          value={varsDraft}
          onChange={(e) => {
            setVarsDraft(e.target.value);
            try {
              const v = JSON.parse(e.target.value || '{}') as unknown;
              if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('需要一个对象');
              setVarsErr('');
              onChange({ config: { ...node.config, vars: v as Record<string, string> } });
            } catch (error) {
              setVarsErr(errMsg(error));
            }
          }}
        />
        {varsErr && <span className="bad">{varsErr}</span>}
      </div>
      <div className="oc-field">
        <span className="muted">运行模式</span>
        <Segmented
          size="small"
          value={node.config.headless === undefined ? 'auto' : node.config.headless ? 'headless' : 'headed'}
          options={[
            { label: '跟随默认', value: 'auto' },
            { label: '无头', value: 'headless' },
            { label: '有头', value: 'headed' },
          ]}
          onChange={(v) =>
            onChange({
              config: { ...node.config, headless: v === 'auto' ? undefined : v === 'headless' },
            })
          }
        />
      </div>
    </>
  );
}

export function EmptyInspector() {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选一个节点" style={{ margin: '24px 0' }} />;
}
