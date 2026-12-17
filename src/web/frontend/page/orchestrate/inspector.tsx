// 节点配置面板（图面板右侧）：适配自 coze-studio 的 node-side-sheet + node-render-new/fields
// （见 coze-src/workflow/playground/components/node-side-sheet/index.tsx）。
//
// 本地适配：
//   - 表单控件换成 Semi UI（coze 同款组件库）；
//   - 增加「输出变量」声明与「可用变量」列表：上游节点输出变量 / 流程变量 / 内置变量
//     点一下就能插入当前节点的参数或浏览器 vars，实现节点间参数与变量传递；
//   - 节点 key 由父组件按 node.id 传入 → 切节点即重挂载，输入框草稿不会串到别的节点。
import { useState } from 'react';
import { Button, Empty, Input, InputNumber, Popconfirm, Select, Tag, TextArea, Tooltip } from '@douyinfe/semi-ui';
import { Trash2 } from 'lucide-react';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import { availableVarsFor, type VarRef } from '../../../../core/orchestrate/graph.js';
import type { Resources } from '../../../../modules/orchestrate/service.js';
import { errMsg } from './shared.js';

interface Props {
  node: OrchestrationNode;
  flow: Orchestration;
  resources: Resources;
  onChange: (patch: Partial<OrchestrationNode>) => void;
  onRemove: () => void;
}

export function NodeInspector({ node, flow, resources, onChange, onRemove }: Props) {
  return (
    <div className="oc-inspector-body">
      <div className="oc-field">
        <span className="muted">节点 id</span>
        <code className="mono">{node.id}</code>
      </div>
      <div className="oc-field">
        <span className="muted">标题</span>
        <Input size="small" value={node.title ?? ''} onChange={(v) => onChange({ title: v })} />
      </div>

      {node.type === 'script' ? (
        <ScriptFields node={node} resources={resources} onChange={onChange} />
      ) : (
        <BrowserFields node={node} resources={resources} onChange={onChange} />
      )}

      <OutputsField node={node} onChange={onChange} />
      <VarRefs node={node} flow={flow} onChange={onChange} />

      <div className="oc-field">
        <span className="muted">位置</span>
        <div className="oc-pos-row">
          <InputNumber size="small" value={node.x} prefix="x" onChange={(v) => onChange({ x: Number(v ?? 0) })} />
          <InputNumber size="small" value={node.y} prefix="y" onChange={(v) => onChange({ y: Number(v ?? 0) })} />
        </div>
      </div>

      <Popconfirm title="删除这个节点？" content="删除后链路会自动接回" okText="删除" cancelText="取消" onConfirm={onRemove}>
        <Button size="small" type="danger" icon={<Trash2 size={14} />} block>
          删除节点
        </Button>
      </Popconfirm>
      <div className="muted oc-hit">链路顺序由连线决定；当前执行器只支持单链。</div>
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
          optionList={resources.scripts.map((s) => ({ value: s.name, label: s.name }))}
          onChange={(v) => onChange({ config: { ...node.config, script: String(v) } })}
        />
      </div>
      <div className="oc-field">
        <span className="muted">参数（每行一个 token）</span>
        <TextArea
          rows={3}
          aria-label="脚本参数"
          value={node.config.args.join('\n')}
          onChange={(v) =>
            onChange({
              config: {
                ...node.config,
                args: v.split('\n').map((s) => s.trim()).filter(Boolean),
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
          onChange={(v) => onChange({ config: { ...node.config, panel: v || undefined } })}
        />
      </div>
      <div className="muted oc-hit">引用上游变量：在参数里写 {'{{n1.token}}'}；下面「可用变量」可一键插入。</div>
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
          optionList={resources.browsers.map((b) => ({ value: b.name, label: b.name }))}
          onChange={(v) => onChange({ config: { ...node.config, workflow: String(v) } })}
        />
      </div>
      <div className="oc-field">
        <span className="muted">变量覆盖（JSON）</span>
        <TextArea
          rows={4}
          className="mono"
          aria-label="浏览器变量覆盖"
          value={varsDraft}
          onChange={(v) => {
            setVarsDraft(v);
            try {
              const parsed = JSON.parse(v || '{}') as unknown;
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('需要一个对象');
              setVarsErr('');
              onChange({ config: { ...node.config, vars: parsed as Record<string, string> } });
            } catch (error) {
              setVarsErr(errMsg(error));
            }
          }}
        />
        {varsErr && <span className="bad">{varsErr}</span>}
      </div>
      <div className="oc-field">
        <span className="muted">运行模式</span>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={node.config.headless === undefined ? 'auto' : node.config.headless ? 'headless' : 'headed'}
          optionList={[
            { value: 'auto', label: '跟随默认' },
            { value: 'headless', label: '无头' },
            { value: 'headed', label: '有头' },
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

function OutputsField({ node, onChange }: { node: OrchestrationNode; onChange: Props['onChange'] }) {
  return (
    <div className="oc-field">
      <span className="muted">输出变量（每行一个）</span>
      <TextArea
        rows={2}
        className="mono"
        aria-label="输出变量"
        placeholder="token&#10;url"
        value={(node.outputs ?? []).join('\n')}
        onChange={(v) => {
          const outputs = v.split('\n').map((s) => s.trim()).filter(Boolean);
          onChange({ outputs: outputs.length ? outputs : undefined });
        }}
      />
      <span className="muted oc-hit">
        脚本取 stdout 的 key=value / JSON 键；浏览器取工作流变量袋同名变量；output 始终是完整输出。
      </span>
    </div>
  );
}

function VarRefs({ node, flow, onChange }: { node: OrchestrationNode; flow: Orchestration; onChange: Props['onChange'] }) {
  const refs = availableVarsFor(flow, node.id);
  if (!refs.length) return null;
  const insert = (ref: VarRef) => {
    const token = `{{${ref.key}}}`;
    if (node.type === 'script') {
      onChange({ config: { ...node.config, args: [...node.config.args, token] } });
    } else {
      const name = ref.key.replace(/[^\w]/g, '_');
      onChange({ config: { ...node.config, vars: { ...node.config.vars, [name]: token } } });
    }
  };
  return (
    <div className="oc-field">
      <span className="muted">可用变量（点一下插入）</span>
      <div className="oc-var-refs">
        {refs.map((r) => (
          <Tooltip key={r.key} content={`${r.label} → {{${r.key}}}`}>
            <Tag
              className={'oc-var-ref is-' + r.kind}
              size="small"
              color={r.kind === 'node' ? 'blue' : r.kind === 'flow' ? 'purple' : 'grey'}
              onClick={() => insert(r)}
            >
              {`{{${r.key}}}`}
            </Tag>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

export function EmptyInspector() {
  return <Empty description="选一个节点" style={{ margin: '24px 0' }} />;
}
