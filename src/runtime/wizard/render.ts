// 向导的**渲染**：回看面板与「可复跑命令」。
//
// 两条硬要求：
// 1. 回看面板要让人一眼看出「每个参数最终是什么」——没给的也要显式标出来。
// 2. 生成的命令必须能直接粘回终端复跑。这条命令与实际执行的 token 是同一份，
//    不允许两处各拼一遍。
import { badInput } from '../../core/errors/index.js';
import { APP_NAME } from '../../core/paths.js';
import type { FieldDesc } from '../types/field.js';

/**
 * 免引号的字符集：这些字符在 cmd.exe 与 POSIX shell 里都不会被解释。
 * 集外的字符一律加双引号——`&` `;` `|` `>` `*` `$` 不加引号会让粘过去的命令
 * 跑出别的意思（`&` 甚至会把命令丢到后台）。
 *
 * 用 Unicode 属性：中文正文不是 shell 元字符，不该被无谓地加一对引号。
 */
const SAFE_ARG = /^[\p{L}\p{N}_@%+=:,./\\-]+$/u;

/** 给参数加引号：不在安全集里（含空白与元字符）就加双引号，空串给 ""。 */
export function quoteArg(value: string): string {
  if (value === '') return '""';
  if (SAFE_ARG.test(value)) return value;
  // 内层引号按 POSIX 规则转义。cmd.exe 不认这个转义（它没有转义机制），
  // 但值里带引号极少见；执行用的是 token 不是这串文本，所以不影响正确性。
  return '"' + value.replace(/"/g, '\\"') + '"';
}

/**
 * 由「字段 → 值」拼出最终 token 数组。
 *
 * 位置参数按声明顺序在前，其余作为 flag 在后。布尔 flag 单独成词（`--flag`），
 * 显式 false 走 `--flag=false`——后者不会被误读成「没给」。
 *
 * **回读保真**：拼出来的 token 必须能被同一个解析器解回同样的值。
 * 值以 `--` 开头时（脚本正文里写 `--flag` 很常见）会被当成 flag，
 * 所以 flag 值写成 `--name=value`；位置参数整体改用「flag 在前 + `--` 分隔 + 位置参数」。
 */
export function buildTokens(fields: readonly FieldDesc[], values: Record<string, unknown>): string[] {
  const positional: string[] = [];
  const missing: string[] = [];

  for (const f of fields.filter((x) => x.positional)) {
    const v = values[f.name];
    const list = f.rest ? (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]) : null;
    if (list) {
      if (list.length && missing.length) {
        throw badInput(`位置参数 <${missing.join('>, <')}> 缺失，无法生成等价命令（位置参数不能跳过）`);
      }
      positional.push(...list.map(String));
      continue;
    }
    if (v === undefined || v === null) {
      missing.push(f.name);
      continue;
    }
    // 位置参数不能跳过：前面的缺了、后面的有值，位置就对不上了。
    if (missing.length) {
      throw badInput(`位置参数 <${missing.join('>, <')}> 缺失，无法生成等价命令（位置参数不能跳过）`);
    }
    positional.push(String(v));
  }

  const flags: string[] = [];
  for (const f of fields.filter((x) => !x.positional)) {
    const v = values[f.name];
    if (v === undefined || v === null || v === '') continue;
    if (f.kind === 'boolean') {
      const s = typeof v === 'boolean' ? String(v) : String(v).toLowerCase();
      flags.push(s === 'false' || s === '0' || s === 'no' ? `--${f.name}=false` : `--${f.name}`);
      continue;
    }
    const s = f.kind === 'array' && Array.isArray(v) ? v.map(String).join(',') : String(v);
    if (s.startsWith('--')) {
      flags.push(`--${f.name}=${s}`);
      continue;
    }
    flags.push(`--${f.name}`, s);
  }

  // 位置参数以 -- 开头：解析器会把它当成 flag。用分隔符把它挡在 flag 后面。
  if (!positional.some((v) => v.startsWith('--'))) return [...positional, ...flags];
  return [...flags, '--', ...positional];
}

/** 最终命令串：`nx-nx <路径> <参数…>`，可直接粘回终端。 */
export function renderCommand(path: readonly string[], tokens: readonly string[]): string {
  return [APP_NAME, ...path, ...tokens.map(quoteArg)].join(' ');
}

/** 回看面板的一行：一个参数的最终值。 */
export interface ReviewEntry {
  name: string;
  value: string;
  /** 参数来源：命令行给的 / 向导问出来的 / 没给。 */
  source: 'given' | 'asked' | 'unset';
}

/** 回看面板：位置参数在前，其余按声明顺序；未设置的显式标出来。 */
export function reviewEntries(
  fields: readonly FieldDesc[],
  values: Record<string, unknown>,
  asked: ReadonlySet<string>,
): ReviewEntry[] {
  return fields.map((f) => {
    const v = values[f.name];
    const unset = v === undefined || v === null || v === '';
    return {
      name: f.name,
      value: unset ? '(未设置)' : Array.isArray(v) ? v.join(', ') : String(v),
      source: unset ? 'unset' : asked.has(f.name) ? 'asked' : 'given',
    };
  });
}

/** 回看面板文本。`·` 是命令行给的，`+` 是向导问出来的，空格是没给。 */
export function renderReview(entries: readonly ReviewEntry[]): string {
  if (!entries.length) return '（该命令没有参数）';
  const width = Math.max(...entries.map((e) => e.name.length));
  const mark: Record<ReviewEntry['source'], string> = { given: '·', asked: '+', unset: ' ' };
  return entries.map((e) => `${mark[e.source]} ${e.name.padEnd(width)}  ${e.value}`).join('\n');
}
