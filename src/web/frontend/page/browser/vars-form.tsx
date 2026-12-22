// 浏览器流程变量表单（antd 控件）：把 workflow.vars 的声明渲染成真实表单字段。
//
// 此前 dry 里的 vars 只是一串只读 Tag，想改变量只能去 CLI 敲 --set k=v。
// 现在每个声明过的变量都是普通表单项；没声明的变量给「名字 + 值」两栏。
// token 拼装与空值语义在 vars-form-model.ts（与 CLI parseSet 对接）。
import { Input, Switch, Tooltip } from 'antd';
import { useMemo, useState } from 'react';
import { inferBoolVars, isTruthy } from './vars-form-model.js';

interface Props {
  /** 流程声明的变量（show.workflow.vars） */
  vars: Record<string, string>;
  values: Record<string, string>;
  onValue: (name: string, value: string) => void;
}

export function VarForm({ vars, values, onValue }: Props) {
  const [customName, setCustomName] = useState('');
  const boolVars = useMemo(() => inferBoolVars(vars), [vars]);
  const keys = Object.keys(vars);

  return (
    <div className="bw-var-form">
      {keys.length > 0 && (
        <div className="bw-var-grid">
          {keys.map((k) => (
            <label key={k} className="bw-var-row">
              <Tooltip title={`流程默认值：${vars[k] || '（空）'}`}>
                <span className="bw-var-label mono">{k}</span>
              </Tooltip>
              {boolVars[k] ? (
                <Switch
                  size="small"
                  checked={isTruthy(values[k] ?? vars[k] ?? '')}
                  onChange={(checked) => onValue(k, checked ? '1' : '0')}
                  aria-label={`变量 ${k}`}
                />
              ) : (
                <Input
                  size="small"
                  value={values[k] ?? ''}
                  placeholder={vars[k] || '（留空用默认值）'}
                  onChange={(e) => onValue(k, e.target.value)}
                  aria-label={`变量 ${k}`}
                  spellCheck={false}
                />
              )}
            </label>
          ))}
        </div>
      )}
      <div className="bw-var-custom">
        <Input
          size="small"
          value={customName}
          placeholder="新增变量名"
          onChange={(e) => setCustomName(e.target.value)}
          aria-label="新增变量名"
        />
        <Input
          size="small"
          value={values[customName.trim()] ?? ''}
          placeholder="变量值"
          onChange={(e) => {
            const name = customName.trim();
            if (name) onValue(name, e.target.value);
          }}
          disabled={!customName.trim()}
          aria-label="新增变量值"
          spellCheck={false}
        />
      </div>
      {keys.length === 0 && (
        <span className="muted">这个流程没有声明变量；上面可以临时加一个名字和值。</span>
      )}
    </div>
  );
}
