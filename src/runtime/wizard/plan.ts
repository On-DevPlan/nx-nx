// 向导的**计划**：该问什么、缺什么、怎么校验。
//
// 全部纯函数——不碰终端、不读 stdin。交互在 prompts.ts，编排在 index.ts。
// 计划完全由字段声明推导：声明里没有的东西，向导也问不出来。
//
// 取舍：向导只覆盖「必填且没给」这一层，语义判定（哪些参数真该由人给）交给
// 声明本身（`wizard.ask`）。不做「每次都走一遍表单」——那不是渐进，是重复劳动。
import type { FieldDesc, WizardHint } from '../types/field.js';

export type { WizardHint };

export interface WizardQuestion {
  field: FieldDesc;
  /** 提问正文：`标题 — 说明`。 */
  message: string;
  /** 输入框里的灰字提示。 */
  placeholder?: string;
  /** enum 字段的候选项。 */
  options?: { value: string; label: string }[];
  /** 修改已有值时的初值。 */
  initial?: string;
}

/** 说明太长时截一句：提问框放不下整段文档。 */
export function shortHint(hint: string | undefined): string | undefined {
  if (!hint) return undefined;
  const cut = hint.search(/[。；;]/);
  const head = cut > 0 ? hint.slice(0, cut) : hint;
  return head.length > 48 ? head.slice(0, 48) + '…' : head;
}

/** 提问标题：模板选项有 label（人话），flag 只有 name。 */
export function titleOf(field: FieldDesc): string {
  return field.label || field.name;
}

export function messageOf(field: FieldDesc): string {
  const hint = shortHint(field.hint);
  return hint ? `${titleOf(field)} — ${hint}` : titleOf(field);
}

/** enum 字段的候选项（声明里的 enum / values 就是权威）。 */
export function optionsOf(field: FieldDesc): { value: string; label: string }[] | undefined {
  if (field.kind !== 'enum' || !field.enumValues?.length) return undefined;
  return field.enumValues.map((v) => ({ value: v, label: v }));
}

/**
 * 该问的题：**必填**且用户还没给的字段。
 *
 * `hint` 是命令自己的开口：ask 里的字段即使不是必填也问；
 * skipIfProvided 里的字段给了就不问（有替代路径时不该再拦人）。
 */
export function questionsFor(
  fields: readonly FieldDesc[],
  provided: ReadonlySet<string>,
  hint?: WizardHint,
): WizardQuestion[] {
  const out: WizardQuestion[] = [];
  for (const f of fields) {
    if (provided.has(f.name)) continue;
    const hinted = hint?.ask?.includes(f.name) ?? false;
    if (!hinted && !f.required) continue;
    if (hinted && hint?.skipIfProvided?.some((n) => provided.has(n))) continue;
    out.push({
      field: f,
      message: messageOf(f),
      placeholder: shortHint(f.hint),
      options: optionsOf(f),
    });
  }
  return out;
}

/**
 * 可修改的字段：问过的 + 用户自己给过的。
 * 回看/修改这一步要让用户能改任何一项，而不只改刚问出来的那些。
 */
export function editableFields(
  fields: readonly FieldDesc[],
  provided: ReadonlySet<string>,
  asked: readonly string[],
): FieldDesc[] {
  const editable = new Set<string>([...provided, ...asked]);
  return fields.filter((f) => editable.has(f.name));
}

/** 按字段形状加校验：空值不算数，数字/正则各有各的规则。 */
export function validateFor(field: FieldDesc): (value: string | undefined) => string | undefined {
  return (value: string | undefined): string | undefined => {
    const v = String(value ?? '').trim();
    if (v === '') return '不能为空';
    if (field.kind === 'number' && !Number.isFinite(Number(v))) return '必须是数字';
    if (field.pattern && !new RegExp(field.pattern).test(v)) return `格式不对（要求匹配 ${field.pattern}）`;
    return undefined;
  };
}

/** 由字段与当前值拼出一道题（修改时用）。 */
export function questionFor(field: FieldDesc, current: unknown): WizardQuestion {
  return {
    field,
    message: messageOf(field),
    placeholder: shortHint(field.hint),
    options: optionsOf(field),
    initial: current === undefined || current === null ? undefined : String(current),
  };
}
