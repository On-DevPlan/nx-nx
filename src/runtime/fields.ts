// 字段归一化：把三种入参声明折成同一种 FieldDesc，供向导使用。
//
// 为什么需要这一层：nx-nx 的声明分两套——action 的 args/flags（命令行表面），
// 模板的 OptionSpec（数据驱动，声明期不可枚举）。向导若各认一套，
// 就要为每类命令写引导代码，加命令必然漏。折成一种形状后，加命令零成本。
//
// 这里只做「形状翻译」，不判断语义：哪些字段真的该问人，是 plan.ts 的事。
import { argSpecsOf, flagSpecsOf } from './spec.js';
import type { ArgEntry, FlagSpec } from './types/action.js';
import type { FieldDesc, FieldKind } from './types/field.js';
import { LETTERS_RE, type OptionSpec } from '../core/templates.js';

const KINDS: Record<string, FieldKind> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  array: 'array',
  enum: 'enum',
  letters: 'string',
};

/**
 * action 声明的字段：位置参数在前（按消费顺序），flag 在后。
 *
 * 同名去重是必要的：`git i` 既声明了位置参数 operation 又声明了同名 flag
 * （CLI 两种写法都收）。位置那份已覆盖语义，再列一遍向导会问两次同一个问题。
 */
export function fieldsOf(cmd: {
  args?: readonly ArgEntry[];
  flags?: Record<string, FlagSpec>;
}): FieldDesc[] {
  const out: FieldDesc[] = [];
  const seen = new Set<string>();

  for (const a of argSpecsOf(cmd)) {
    seen.add(a.name);
    out.push({
      name: a.name,
      kind: 'string',
      positional: true,
      rest: a.rest,
      required: a.required,
    });
  }

  for (const f of flagSpecsOf(cmd)) {
    if (seen.has(f.name)) continue;
    const enumValues = f.enum?.map(String);
    out.push({
      name: f.name,
      kind: enumValues?.length ? 'enum' : KINDS[f.type || 'string'] || 'string',
      // 有默认值的不问：默认值已经是「不给也能跑」，问它只会增加噪音。
      required: f.required === true && f.default === undefined,
      hint: f.hint,
      default: f.default,
      enumValues,
    });
  }

  return out;
}

/**
 * 模板选项 → 字段。template.json 的 OptionSpec 比 action flag 多两样东西：
 * label（人话标题）与 values（枚举候选），正好是提问最需要的。
 *
 * 必填判定与 core/templates.ts#resolveVars 对齐：有默认值就不算必填。
 */
export function optionFields(options: readonly OptionSpec[]): FieldDesc[] {
  return options.map((o) => {
    const type = o.type || 'string';
    return {
      name: o.name,
      kind: KINDS[type] || 'string',
      required: o.required === true && o.default === undefined && o.default !== null,
      label: o.label,
      hint: o.hint,
      default: o.default,
      enumValues: o.values,
      // letters 的格式约束来自 core 的同一份正则，避免向导与执行期两套规则。
      pattern: o.pattern ?? (type === 'letters' ? LETTERS_RE.source : undefined),
    };
  });
}
