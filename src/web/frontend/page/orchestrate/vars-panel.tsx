// 流程级设置：描述 + 变量袋。
//
// 变量是编排里最容易「只有写 JSON 才能改」的一块：脚本参数、浏览器 vars 都靠
// {{name}} 取它，而内置的 cwd / project 又常常和用户自己的变量混着用。
// 所以面板给一个键值编辑器（值支持 {{其他变量}}，按声明顺序展开），
// 只读展示两个内置变量，避免用户误以为要自己声明 cwd。
//
// 键的改名在**失焦 / 回车**时提交：逐字提交会让「输入到一半的空键」把整行吞掉。
import { useState } from 'react';
import { Button, Input, Tooltip } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import type { Orchestration } from '../../../../core/orchestrate/schema.js';

interface Props {
  flow: Orchestration;
  onChange: (vars: Record<string, string>) => void;
}

export function FlowVarsEditor({ flow, onChange }: Props) {
  const entries = Object.entries(flow.vars);

  const setValue = (key: string, value: string) => {
    onChange({ ...flow.vars, [key]: value });
  };

  const rename = (oldKey: string, nextKey: string) => {
    const key = nextKey.trim();
    if (!key || key === oldKey || key in flow.vars) return;
    // 按原顺序重建，避免改名把变量顺序（=展开顺序）打乱。
    const next: Record<string, string> = {};
    for (const [k, v] of entries) next[k === oldKey ? key : k] = v;
    onChange(next);
  };

  const remove = (key: string) => {
    const next = { ...flow.vars };
    delete next[key];
    onChange(next);
  };

  const add = () => {
    let i = 1;
    while (`v${i}` in flow.vars) i += 1;
    onChange({ ...flow.vars, [`v${i}`]: '' });
  };

  return (
    <div className="oc-vars">
      <div className="oc-vars-head">
        <span className="muted">流程变量</span>
        <Tooltip title="脚本参数与浏览器 vars 里用 {{名字}} 引用">
          <span className="muted oc-help">?</span>
        </Tooltip>
        <Button size="small" type="text" icon={<PlusOutlined />} onClick={add}>
          添加
        </Button>
      </div>
      <div className="muted oc-vars-builtin mono">cwd / project（内置，自动注入）</div>
      {entries.map(([key, value]) => (
        <VarsRow
          key={key}
          name={key}
          value={value}
          onValue={(v) => setValue(key, v)}
          onRename={(v) => rename(key, v)}
          onRemove={() => remove(key)}
        />
      ))}
      {!entries.length && <div className="muted oc-vars-empty">（没有自定义变量）</div>}
    </div>
  );
}

function VarsRow({
  name,
  value,
  onValue,
  onRename,
  onRemove,
}: {
  name: string;
  value: string;
  onValue: (v: string) => void;
  onRename: (v: string) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const commit = () => {
    onRename(draft);
    setDraft(name);
  };
  return (
    <div className="oc-vars-row">
      <Input
        size="small"
        className="mono oc-vars-key"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onPressEnter={commit}
        aria-label="变量名"
      />
      <Input
        size="small"
        className="mono"
        value={value}
        placeholder="{{cwd}}/output"
        onChange={(e) => onValue(e.target.value)}
        aria-label={`变量 ${name} 的值`}
      />
      <Button size="small" type="text" icon={<DeleteOutlined />} onClick={onRemove} aria-label={`删除变量 ${name}`} />
    </div>
  );
}
