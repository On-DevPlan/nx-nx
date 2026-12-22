// 脚本参数表单：把 `@param` 声明渲染成对应控件（文本 / 数字 / 开关 / 下拉）。
//
// 界面原则：用户填的是**值**，不是命令行 token。
//   --port 18999 这种 CLI 形态是给终端用的；Web 上让人手打「--」开头的串，
//   既莫名其妙（这不是 shell），也容易和真实值里的短横线撞车。
//   所以标签只显示参数名与说明，token 拼装交给 paramTokens（core/script/params.ts）。
//
// 没声明参数的脚本退回「自定义参数」的 名字 + 值 两栏——仍然按「值」的方式给
// （比如 "D:\proj"），不要求用户懂 -- 语法。
//
// 组件库：Semi UI + lucide 图标，与编排页同一套工作台风格。
import { Input, InputNumber, Select, Switch } from '@douyinfe/semi-ui';
import type { ScriptParam } from '../../../../core/script/params.js';

interface Props {
  params: ScriptParam[];
  values: Record<string, string>;
  onValue: (name: string, value: string) => void;
  customName: string;
  onCustomName: (v: string) => void;
  customValue: string;
  onCustomValue: (v: string) => void;
}

export function ParamsForm({
  params,
  values,
  onValue,
  customName,
  onCustomName,
  customValue,
  onCustomValue,
}: Props) {
  return (
    <div className="script-params">
      <div className="script-form-head">
        <span className="script-form-title">参数</span>
        <span className="muted">
          {params.length > 0 ? `${params.length} 个声明参数 · 留空用脚本默认值` : '该脚本未声明 @param；可填自定义参数'}
        </span>
      </div>
      {params.length > 0 && (
        <div className="param-grid">
          {params.map((p) => {
            const v = values[p.name] ?? '';
            const id = `script-param-${p.name}`;
            return (
              <div key={p.name} className="param-field">
                <label className="param-label" htmlFor={id} title={p.desc || p.name}>
                  <span className="param-name mono">{p.name}</span>
                  {p.default !== '' && <span className="param-default muted">默认 {p.default}</span>}
                </label>
                {p.type === 'boolean' ? (
                  <Switch
                    size="small"
                    id={id}
                    checked={v === 'true'}
                    onChange={(c) => onValue(p.name, c ? 'true' : 'false')}
                    aria-label={p.name}
                  />
                ) : p.type === 'select' ? (
                  <Select
                    size="small"
                    id={id}
                    value={v || undefined}
                    placeholder={p.default || '请选择'}
                    onChange={(nv) => onValue(p.name, String(nv ?? ''))}
                    optionList={(p.options ?? []).map((o) => ({ value: o, label: o }))}
                    style={{ width: '100%' }}
                    aria-label={p.name}
                  />
                ) : p.type === 'number' ? (
                  <InputNumber
                    size="small"
                    id={id}
                    value={v === '' ? undefined : Number(v)}
                    placeholder={p.default || '请输入数字'}
                    onChange={(nv) => onValue(p.name, nv === '' || nv === undefined || nv === null ? '' : String(nv))}
                    style={{ width: '100%' }}
                    aria-label={p.name}
                  />
                ) : (
                  <Input
                    size="small"
                    id={id}
                    value={v}
                    placeholder={p.default || '请输入'}
                    onChange={(nv) => onValue(p.name, nv)}
                    spellCheck={false}
                    aria-label={p.name}
                  />
                )}
                {p.desc && <span className="param-desc muted">{p.desc}</span>}
              </div>
            );
          })}
        </div>
      )}
      {/* 自定义参数：名字 + 值两段，用户不必知道脚本内部的 flag 语法。
          名字留空 = 位置参数；填名字 = 传给脚本的同名参数。 */}
      <div className="script-args">
        <Input
          size="small"
          value={customName}
          onChange={(v) => onCustomName(v)}
          placeholder="参数名（可留空）"
          aria-label="自定义参数名"
          style={{ width: 160 }}
        />
        <Input
          size="small"
          value={customValue}
          onChange={(v) => onCustomValue(v)}
          placeholder={params.length ? '额外值（可留空）' : '参数值，例如 D:\\proj'}
          spellCheck={false}
          aria-label="自定义参数值"
        />
      </div>
    </div>
  );
}
