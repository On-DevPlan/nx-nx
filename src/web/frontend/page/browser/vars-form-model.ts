// 浏览器流程变量表单的纯逻辑：表单值 ←→ --set token 数组 / 布尔推断。
export const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

/** 布尔变量渲染成 Switch：1/true/yes/on → 开，其余（含空串）→ 关。 */
export function isTruthy(value: string): boolean {
  return TRUTHY.has(value.trim().toLowerCase());
}

/** 表单值 → --set 数组；空值跳过（空串 = 用流程默认值，不覆盖）。 */
export function setTokens(values: Record<string, string>): string[] {
  return Object.entries(values)
    .filter(([k, v]) => k.trim() && v !== '')
    .map(([k, v]) => `${k}=${v}`);
}

/** 默认值是 1/0/true/false/yes/no/on/off 的变量按布尔渲染成开关。 */
export function inferBoolVars(vars: Record<string, string>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(vars)) {
    const val = v.trim().toLowerCase();
    if (['1', '0', 'true', 'false', 'yes', 'no', 'on', 'off'].includes(val)) out[k] = isTruthy(v);
  }
  return out;
}
