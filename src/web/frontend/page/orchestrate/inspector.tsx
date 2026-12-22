// 节点配置面板（图面板右侧）：适配自 coze-studio 的 node-side-sheet + node-render-new/fields
// （见 coze-src/workflow/playground/components/node-side-sheet/index.tsx）。
//
// 本地适配：
//   - 表单控件换成 Semi UI（coze 同款组件库）；
//   - 增加「输出变量」声明与「可用变量」列表：上游节点输出变量 / 流程变量 / 内置变量
//     点一下就能插入当前节点的参数或浏览器 vars，实现节点间参数与变量传递；
//   - 节点 key 由父组件按 node.id 传入 → 切节点即重挂载，输入框草稿不会串到别的节点。
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Input, InputNumber, Popconfirm, Select, Switch, Tag, Tooltip } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import type { Orchestration, OrchestrationNode } from '../../../../core/orchestrate/schema.js';
import { availableVarsFor, type VarRef } from '../../../../core/orchestrate/graph.js';
import type { Resources } from '../../../../modules/orchestrate/service.js';
import {
  boolLikeCheck,
  buildNodeArgs,
  isBoolLike,
  mergeBrowserVars,
  parseNodeArgs,
  splitBrowserVars,
  type ExtraArg,
} from './node-form.js';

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

function ExtraRows({
  rows,
  onChange,
  namePlaceholder,
  valuePlaceholder,
  addLabel,
}: {
  rows: ExtraArg[];
  onChange: (rows: ExtraArg[]) => void;
  namePlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
}) {
  const patch = (i: number, p: Partial<ExtraArg>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...p } : r)));
  return (
    <div className="oc-extra-rows">
      {rows.map((row, i) => (
        <div className="oc-kv-row" key={i}>
          <Input
            size="small"
            className="mono"
            value={row.name}
            placeholder={namePlaceholder}
            onChange={(v) => patch(i, { name: v })}
            aria-label={`${addLabel} 名称 ${i + 1}`}
          />
          <Input
            size="small"
            value={row.value}
            placeholder={valuePlaceholder}
            onChange={(v) => patch(i, { value: v })}
            aria-label={`${addLabel} 值 ${i + 1}`}
          />
          <Button
            size="small"
            theme="borderless"
            icon={<Trash2 size={14} />}
            onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
            aria-label={`删除${addLabel} ${i + 1}`}
          />
        </div>
      ))}
      <Button
        size="small"
        theme="borderless"
        icon={<Plus size={14} />}
        onClick={() => onChange([...rows, { name: '', value: '' }])}
      >
        {addLabel}
      </Button>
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
  const resource = resources.scripts.find((s) => s.name === node.config.script);
  const params = resource?.params ?? [];
  const parsed = useMemo(() => parseNodeArgs(params, node.config.args), [params, node.config.args]);
  const [extras, setExtras] = useState<ExtraArg[]>(parsed.extras);
  const emitted = useRef<string | null>(null);

  // 外部改写 args（如点「可用变量」追加 token）时，额外参数行跟着同步；
  // 自己 commit 回来的 args 不重置，否则刚点「添加参数」的空行会被立刻吞掉。
  useEffect(() => {
    const sig = JSON.stringify(node.config.args);
    if (emitted.current === sig) {
      emitted.current = null;
      return;
    }
    setExtras(parseNodeArgs(params, node.config.args).extras);
  }, [params, node.config.args]);

  const commit = (values: Record<string, string>, nextExtras: ExtraArg[]) => {
    const nextArgs = buildNodeArgs(params, values, nextExtras);
    emitted.current = JSON.stringify(nextArgs);
    setExtras(nextExtras);
    onChange({ config: { ...node.config, args: nextArgs } });
  };

  const setValue = (name: string, value: string) =>
    commit({ ...parsed.values, [name]: value }, extras);

  return (
    <>
      <div className="oc-field">
        <span className="muted">脚本资源</span>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={node.config.script}
          optionList={resources.scripts.map((s) => ({ value: s.name, label: s.name }))}
          onChange={(v) =>
            onChange({
              config: { ...node.config, script: String(v), args: [] },
            })
          }
        />
      </div>
      <div className="oc-field">
        <span className="muted">参数</span>
        {params.length > 0 ? (
          <div className="oc-param-grid">
            {params.map((p) => {
              const v = parsed.values[p.name] ?? '';
              const title = `${p.name}${p.desc ? ' · ' + p.desc : ''}`;
              return (
                <label key={p.name} className="oc-field" title={title}>
                  <span className="oc-param-label">
                    <span className="mono">{p.name}</span>
                    {p.desc && <span className="muted"> · {p.desc}</span>}
                  </span>
                  {p.type === 'boolean' ? (
                    <Switch
                      size="small"
                      checked={v === 'true'}
                      aria-label={p.name}
                      onChange={(checked) => setValue(p.name, checked ? 'true' : 'false')}
                    />
                  ) : p.type === 'select' ? (
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={v || undefined}
                      placeholder={p.default || '未设置'}
                      optionList={(p.options ?? []).map((o) => ({ value: o, label: o }))}
                      onChange={(nv) => setValue(p.name, String(nv ?? ''))}
                      aria-label={p.name}
                    />
                  ) : p.type === 'number' ? (
                    <InputNumber
                      size="small"
                      style={{ width: '100%' }}
                      value={v === '' ? undefined : Number(v)}
                      placeholder={p.default || '未设置'}
                      onChange={(nv) => setValue(p.name, nv === undefined || nv === null ? '' : String(nv))}
                      aria-label={p.name}
                    />
                  ) : (
                    <Input
                      size="small"
                      value={v}
                      placeholder={p.default || '未设置'}
                      onChange={(nv) => setValue(p.name, nv)}
                      aria-label={p.name}
                    />
                  )}
                </label>
              );
            })}
          </div>
        ) : (
          <div className="muted oc-hit">该脚本没有声明 @param 参数；可在下方添加额外参数。</div>
        )}
      </div>
      <div className="oc-field">
        <span className="muted">额外参数</span>
        <ExtraRows
          rows={extras}
          onChange={(next) => commit(parsed.values, next)}
          namePlaceholder="参数名（可留空）"
          valuePlaceholder="值"
          addLabel="添加参数"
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
      <div className="muted oc-hit">引用上游变量：在参数值里直接写 {'{{n1.token}}'}；下面「可用变量」可一键插入。</div>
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
  const resource = resources.browsers.find((b) => b.name === node.config.workflow);
  const declared = resource?.vars ?? {};
  const parsed = useMemo(() => splitBrowserVars(declared, node.config.vars), [declared, node.config.vars]);
  const [extras, setExtras] = useState<ExtraArg[]>(parsed.extras);
  const emitted = useRef<string | null>(null);

  useEffect(() => {
    const sig = JSON.stringify(node.config.vars);
    if (emitted.current === sig) {
      emitted.current = null;
      return;
    }
    setExtras(splitBrowserVars(declared, node.config.vars).extras);
  }, [declared, node.config.vars]);

  const commit = (values: Record<string, string>, nextExtras: ExtraArg[]) => {
    const nextVars = mergeBrowserVars(declared, values, nextExtras);
    emitted.current = JSON.stringify(nextVars);
    setExtras(nextExtras);
    onChange({ config: { ...node.config, vars: nextVars } });
  };

  const setValue = (key: string, value: string) =>
    commit({ ...parsed.values, [key]: value }, extras);

  return (
    <>
      <div className="oc-field">
        <span className="muted">浏览器资源</span>
        <Select
          size="small"
          style={{ width: '100%' }}
          value={node.config.workflow}
          optionList={resources.browsers.map((b) => ({ value: b.name, label: b.name }))}
          onChange={(v) =>
            onChange({
              config: { ...node.config, workflow: String(v), vars: {} },
            })
          }
        />
      </div>
      <div className="oc-field">
        <span className="muted">变量覆盖</span>
        {Object.keys(declared).length > 0 ? (
          <div className="oc-param-grid">
            {Object.entries(declared).map(([key, def]) => {
              const current = parsed.values[key] ?? '';
              if (isBoolLike(def)) {
                const checked = current !== '' ? boolLikeCheck(current) : boolLikeCheck(def);
                return (
                  <label key={key} className="oc-param-label-row" title={`${key}（默认 ${def || '空'}）`}>
                    <span className="mono">{key}</span>
                    <Switch
                      size="small"
                      checked={checked}
                      aria-label={key}
                      onChange={(c) => setValue(key, c ? '1' : '0')}
                    />
                  </label>
                );
              }
              return (
                <label key={key} className="oc-field" title={`${key}（默认 ${def || '空'}）`}>
                  <span className="oc-param-label mono">{key}</span>
                  <Input
                    size="small"
                    value={current}
                    placeholder={def || '（留空用默认）'}
                    onChange={(v) => setValue(key, v)}
                    aria-label={key}
                  />
                </label>
              );
            })}
          </div>
        ) : (
          <div className="muted oc-hit">
            {resource ? '该工作流没有声明 vars；可在下方添加额外变量。' : '选择工作流后显示声明的变量。'}
          </div>
        )}
      </div>
      <div className="oc-field">
        <span className="muted">额外变量</span>
        <ExtraRows
          rows={extras}
          onChange={(next) => commit(parsed.values, next)}
          namePlaceholder="变量名"
          valuePlaceholder="值"
          addLabel="添加变量"
        />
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
  const [rows, setRows] = useState<string[]>(() => node.outputs ?? []);
  const emitted = useRef<string | null>(null);

  useEffect(() => {
    const sig = JSON.stringify(node.outputs ?? []);
    if (emitted.current === sig) {
      emitted.current = null;
      return;
    }
    setRows(node.outputs ?? []);
  }, [node.outputs]);

  const commit = (next: string[]) => {
    setRows(next);
    const clean = next.map((s) => s.trim()).filter(Boolean);
    emitted.current = JSON.stringify(clean);
    onChange({ outputs: clean.length ? clean : undefined });
  };

  return (
    <div className="oc-field">
      <span className="muted">输出变量</span>
      {rows.map((name, i) => (
        <div className="oc-kv-row" key={i}>
          <Input
            size="small"
            className="mono"
            value={name}
            placeholder="变量名，如 token / url"
            onChange={(v) => commit(rows.map((r, idx) => (idx === i ? v : r)))}
            aria-label={`输出变量 ${i + 1}`}
          />
          <Button
            size="small"
            theme="borderless"
            icon={<Trash2 size={14} />}
            onClick={() => commit(rows.filter((_, idx) => idx !== i))}
            aria-label={`删除输出变量 ${i + 1}`}
          />
        </div>
      ))}
      <Button
        size="small"
        theme="borderless"
        icon={<Plus size={14} />}
        onClick={() => commit([...rows, ''])}
      >
        添加输出变量
      </Button>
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
