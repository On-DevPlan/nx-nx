// CLI 参数扫描（纯函数）——cli.ts 与向导层共用同一份。
//
// 「布尔 flag 不吞下一个 token」「`--` 之后全是位置参数」这些规则一旦分叉，
// 向导生成的命令就会和手敲的命令解析出不同结果。所以扫描器只此一份，两边都从这里取。
//
// 这里只做「token → 具名输入」的映射，**不做归一化与校验**（那是 spec.ts 的 applySpec）：
// 向导要在校验之前先知道「用户已经给了哪些参数」，才好只问缺的那些。
import { badInput } from '../core/errors/index.js';
import { APP_NAME } from '../core/paths.js';
import { argSpecsOf } from './spec.js';

/** 「像 flag」的 token：`--` 后面还有字符。单独的 `--` 是分隔符，不是 flag。 */
export function looksLikeFlag(tok: string): boolean {
  return tok.startsWith('--') && tok.length > 2;
}

export interface ScanResult {
  positionals: string[];
  flags: Record<string, unknown>;
}

// 解析剩余 token。布尔 flag 不吞下一个 token —— 否则 `skill install --force demo`
// 会把 force 解析成字符串 'demo'，而 demo 本该是位置参数。
//
// `--` 是分隔符：之后的 token 一律当位置参数。向导生成的值可能以 `--` 开头
// （模板选项、脚本正文里写 `--flag` 都很常见），没有这条规则就回读不保真。
export function scanTokens(rest: readonly string[], bools: ReadonlySet<string>): ScanResult {
  const positionals: string[] = [];
  const flags: Record<string, unknown> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--') {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    if (!looksLikeFlag(a)) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    if (eq > 2) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
      continue;
    }
    const key = a.slice(2);
    const next = rest[i + 1];
    // `--` 也不当值：它是分隔符，吞掉它会让后面的位置参数错位。
    if (!bools.has(key) && next !== undefined && next !== '--' && !looksLikeFlag(next)) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { positionals, flags };
}

// 位置参数按声明顺序映射成具名输入；末尾声明 { rest: true } 的收集剩余全部
export function mapPositionals(
  positionals: readonly string[],
  cmd: { args?: readonly (string | { name: string; required?: boolean; rest?: boolean })[] },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let i = 0;
  for (const spec of argSpecsOf(cmd)) {
    if (spec.rest) {
      out[spec.name] = positionals.slice(i);
      i = positionals.length;
      break;
    }
    if (positionals[i] !== undefined) out[spec.name] = positionals[i];
    i++;
  }
  if (i < positionals.length) {
    throw badInput(`多余的参数: ${positionals.slice(i).join(' ')}（用法见 ${APP_NAME} help）`);
  }
  return out;
}
