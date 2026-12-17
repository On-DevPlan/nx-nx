// 「有头 / 无头」模式的统一解析：同一个开关要能从三个地方来，且优先级别写死在一处。
//
// 为什么单独一层而不是直接读 config.headless：
//   - 启动时（`nx-nx serve --headed` / `browser run --headed`）要能临时改；
//   - 环境变量要让「这一台机器上跑的所有流程」都跟着变（CI 用无头、本机调试用有头）；
//   - 流程文件里的 headless 是作者给该流程的默认值，不该压过操作者当次的显式选择。
//
// 优先级（高 → 低）：显式 override > 环境变量 > 流程节点 config > 内置默认 true。
export const BROWSER_HEADLESS_ENV = 'NX_NX_BROWSER_HEADLESS';

export type ModeSource = 'override' | 'env' | 'workflow' | 'default';

export interface ResolvedMode {
  headless: boolean;
  /** 这个值最终来自哪一层——面板/预演要把它标出来，免得「我明明没选」说不清。 */
  source: ModeSource;
  envVar: string;
}

/** 解析一个「模式值」：布尔或 1/0/true/false/headless/headed。无法识别返回 undefined。 */
export function parseModeValue(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 0 ? false : raw === 1 ? true : undefined;
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (v === '') return undefined;
  // 环境变量语义是「headless?」：1/true 无头，0/false 有头。
  if (['1', 'true', 'yes', 'on', 'headless', '无头'].includes(v)) return true;
  if (['0', 'false', 'no', 'off', 'headed', '有头', '有界面'].includes(v)) return false;
  return undefined;
}

/** 从环境变量取 headless 默认值；未设置或值非法时返回 undefined（不让拼错把流程悄悄跑歪）。 */
export function envHeadless(env: NodeJS.ProcessEnv = process.env): boolean | undefined {
  return parseModeValue(env[BROWSER_HEADLESS_ENV]);
}

/**
 * 解析一次运行的最终模式。
 * @param override 命令行 `--headed/--headless` 或面板选择；不传表示没显式选。
 * @param workflow 流程节点里的 headless（schema 有默认 true，可能来自作者也可能来自默认）。
 * @param env      注入点仅测试用。
 */
export function resolveBrowserMode(
  opts: { override?: boolean; workflow?: boolean; env?: NodeJS.ProcessEnv } = {},
): ResolvedMode {
  const fromEnv = envHeadless(opts.env);
  if (opts.override !== undefined) return { headless: opts.override, source: 'override', envVar: BROWSER_HEADLESS_ENV };
  if (fromEnv !== undefined) return { headless: fromEnv, source: 'env', envVar: BROWSER_HEADLESS_ENV };
  if (opts.workflow !== undefined) return { headless: opts.workflow, source: 'workflow', envVar: BROWSER_HEADLESS_ENV };
  return { headless: true, source: 'default', envVar: BROWSER_HEADLESS_ENV };
}

/** 人话标签：CLI / 面板都用它，避免一处叫 headless 一处叫无界面。 */
export function modeLabel(headless: boolean): string {
  return headless ? '无头（headless）' : '有头（有界面）';
}
