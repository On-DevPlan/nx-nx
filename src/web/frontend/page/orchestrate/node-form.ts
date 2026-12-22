// 编排节点配置的纯表单模型（无 React、无 node 侧依赖）：
//   - 脚本节点：args token 列表 ←→ 按 @param 声明分好的表单值 + 额外参数行
//   - 浏览器节点：vars 覆盖对象 ←→ 声明变量的表单值 + 额外变量行
//
// 节点落盘格式不变（还是 config.args / config.vars），表单只是把它摆成网页控件；
// 没动过的参数不写 token，脚本/工作流自身的默认值继续生效。
import type { ScriptParam } from '../../../../core/script/params.js';

export interface ExtraArg {
  name: string;
  value: string;
}

function flagName(token: string): string | null {
  if (!token.startsWith('--') || token.length <= 2) return null;
  return token.slice(2);
}

/** 把节点 args 拆成「声明参数的值」与「额外参数行」。 */
export function parseNodeArgs(
  params: ScriptParam[],
  args: string[],
): { values: Record<string, string>; extras: ExtraArg[] } {
  const values: Record<string, string> = {};
  const extras: ExtraArg[] = [];
  const byName = new Map(params.map((p) => [p.name, p]));

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    const raw = flagName(token);
    if (raw === null) {
      if (token) extras.push({ name: '', value: token });
      continue;
    }
    const eq = raw.indexOf('=');
    const name = eq >= 0 ? raw.slice(0, eq) : raw;
    const inline = eq >= 0 ? raw.slice(eq + 1) : undefined;
    const param = byName.get(name);
    if (param) {
      if (param.type === 'boolean') {
        values[name] = inline === undefined ? 'true' : inline;
      } else if (inline !== undefined) {
        values[name] = inline;
      } else if (i + 1 < args.length && flagName(args[i + 1]!) === null) {
        // 兼容 `--name value` 这种老式写法；下个 token 不是 flag 才吃掉它
        i += 1;
        values[name] = args[i]!;
      } else {
        values[name] = '';
      }
      continue;
    }
    if (inline !== undefined) extras.push({ name, value: inline });
    else extras.push({ name, value: '' });
  }
  return { values, extras };
}

/** 表单值 + 额外参数行 → 节点 args token 数组（空值不写 token）。 */
export function buildNodeArgs(
  params: ScriptParam[],
  values: Record<string, string>,
  extras: ExtraArg[],
): string[] {
  const out: string[] = [];
  for (const p of params) {
    const v = values[p.name];
    if (v === undefined || v === '') continue;
    if (p.type === 'boolean') {
      if (v === 'true') out.push(`--${p.name}`);
      continue;
    }
    out.push(`--${p.name}=${v}`);
  }
  for (const raw of extras) {
    const name = raw.name.trim().replace(/^-+/, '');
    const value = raw.value;
    if (!name) {
      if (value.trim()) out.push(value);
    } else if (value === '') {
      out.push(`--${name}`);
    } else {
      out.push(`--${name}=${value}`);
    }
  }
  return out;
}

/** 声明过的变量名集合（浏览器节点用）。 */
export function splitBrowserVars(
  declared: Record<string, string>,
  overrides: Record<string, string>,
): { values: Record<string, string>; extras: ExtraArg[] } {
  const values: Record<string, string> = {};
  const extras: ExtraArg[] = [];
  for (const key of Object.keys(declared)) {
    if (key in overrides) values[key] = overrides[key]!;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in declared)) extras.push({ name: key, value });
  }
  return { values, extras };
}

/** 声明变量表单值 + 额外变量行 → config.vars（空值不覆盖，保留工作流默认）。 */
export function mergeBrowserVars(
  declared: Record<string, string>,
  values: Record<string, string>,
  extras: ExtraArg[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(declared)) {
    const v = values[key];
    if (v !== undefined && v !== '') out[key] = v;
  }
  for (const row of extras) {
    const name = row.name.trim();
    if (name) out[name] = row.value;
  }
  return out;
}

/** 变量默认值看起来像布尔（1/0/true/false/yes/no/on/off）时，渲染成开关。 */
export function boolLikeCheck(value: string): boolean {
  const v = value.trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(v);
}

export function isBoolLike(value: string): boolean {
  const v = value.trim().toLowerCase();
  return ['1', '0', 'true', 'false', 'yes', 'no', 'on', 'off'].includes(v);
}
