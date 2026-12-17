// 通用 CLI 运行器：解析 argv → 匹配 action → 校验 → 执行 → 渲染。
//
// 改造前这里是一个 400 行的 switch，每条命令要在 BOOL_FLAGS / helpText / case /
// renderXxx 四处重复登记。现在命令表、help 文本、参数校验全部由 action 声明派生，
// 新增命令只需在所属模块的 actions 里加一条。
import { readFileSync } from 'node:fs';
import { APP_NAME, APP_TITLE, DEFAULT_PORT, storePathFromEnv } from '../core/paths.js';
import { toErrorPayload, exitCodeOf, badInput, specError, CODES } from '../core/errors/index.js';
import { ACTIONS, MODULES } from './registry.js';
import { cliPathsOf, flagSpecsOf, booleanFlagNames, applySpec } from './spec.js';
// 扫描器与向导层共用同一份：规则分叉会让「生成的命令」与「手敲的命令」解析出不同结果。
import { scanTokens, mapPositionals } from './args.js';
import {
  commandEntry,
  helpEntries,
  renderHelp,
  printCommandHelp,
  type CommandEntry,
} from './help.js';
import type { ActionShape, ArgEntry, FlagSpec, TransportMeta } from './types/action.js';
import { missingFields, type WizardCommand } from './wizard/index.js';

const VERSION = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

// 模块标题只服务 help 的展示层：命令表本身只带 module id，标题从注册表取，
// 避免每个 action 都抄一遍中文名。
const MODULE_TITLES: Record<string, string> = Object.fromEntries(
  MODULES.map((m) => [m.id as string, m.title as string]),
);
const entryOf = (c: AnyCommand): CommandEntry => commandEntry(c, MODULE_TITLES);
export { entryOf };

// 命令的统一结构（BUILTINS 与模块 action 的公共形状；字段按需可选）
interface AnyCommand {
  id: string;
  module?: string;
  cli?: ActionShape['cli'];
  http?: readonly [string, string] | null;
  summary?: string;
  args?: readonly ArgEntry[];
  flags?: Record<string, FlagSpec>;
  openFlags?: boolean;
  interactive?: { flow: string };
  run?: (ctx: Record<string, unknown>, meta?: TransportMeta) => unknown;
  render?: (result: unknown, ctx?: Record<string, unknown>) => unknown;
}

// ---- 平台命令：不属于任何功能域，不参与 action 表 ----
// 用与 action 相同的形状声明，好让参数解析与 help 生成保持同一套逻辑。
const BUILTINS: AnyCommand[] = [
  {
    id: 'serve',
    cli: ['serve'],
    summary: `启动 Web 面板（默认 :${DEFAULT_PORT}）`,
    flags: {
      port: { type: 'number', default: DEFAULT_PORT, hint: '监听端口' },
      'no-open': { type: 'boolean', hint: '不开浏览器（NX_SERVE_NO_OPEN=1 全局生效）' },
      headed: {
        type: 'boolean',
        hint: '浏览器自动化默认有头模式（弹窗可见）；等价 NX_NX_BROWSER_HEADLESS=0',
      },
      headless: {
        type: 'boolean',
        hint: '浏览器自动化默认无头模式；等价 NX_NX_BROWSER_HEADLESS=1',
      },
    },
    run: (ctx) =>
      cmdServe(ctx as { port?: number; 'no-open'?: boolean; headed?: boolean; headless?: boolean }),
  },
  {
    id: 'help',
    cli: ['help'],
    summary: '显示帮助：概览 / 模块 / 单条命令（--all 看全表）',
    // 主题声明成 rest：`help template create` 与 `help template.create` 都要认，
    // 单个位置参数接不住两段。
    args: [{ name: 'topic', required: false, rest: true, desc: '模块名 / 命令组 / 命令路径（如 template create）' }],
    flags: { all: { type: 'boolean', hint: '打印全部命令' } },
    // 走标准 action 形态：--json 时 emit 会序列化返回的条目，
    // 于是 `help --json` 输出的是可解析的命令表而非帮助文本
    run: (ctx) => helpEntries(ctx.topic, ALL_COMMANDS.map(entryOf)),
    render: (entries, ctx) => {
      const topic = Array.isArray(ctx?.topic) ? ctx.topic : ctx?.topic ? [String(ctx.topic)] : [];
      return renderHelp(entries as CommandEntry[], {
        all: ctx?.all === true,
        overview: topic.length === 0,
        label: topic.join(' ') || undefined,
        pool: ALL_COMMANDS.map(entryOf),
      });
    },
  },
  // render 让 `nx-nx version` 输出裸版本号（脚本里可 `V=$(nx-nx version)`），
  // 而 `--json` 仍走序列化，保持机器可读
  {
    id: 'version',
    cli: ['version'],
    summary: '显示版本',
    run: () => VERSION,
    render: (v) => v,
  },
];

export const ALL_COMMANDS: AnyCommand[] = [
  ...BUILTINS,
  ...(ACTIONS as unknown as AnyCommand[]),
];

// ---- 参数解析 ----

interface SplitGlobals {
  rest: string[];
  json: boolean;
  store?: string;
  wizard: boolean;
}

// 全局 flag 先摘掉：它们可以出现在 argv 任意位置，不属于任何 action 的声明。
function splitGlobals(argv: string[]): SplitGlobals {
  const rest: string[] = [];
  let json = false;
  let store: string | undefined;
  let wizard = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') {
      json = true;
      continue;
    }
    // --wizard：进交互式向导（缺什么问什么 → 回看 → 生成可复跑命令）。
    if (a === '--wizard') {
      wizard = true;
      continue;
    }
    if (a === '--store') {
      store = argv[++i];
      continue;
    }
    if (a.startsWith('--store=')) {
      store = a.slice('--store='.length);
      continue;
    }
    rest.push(a);
  }
  return { rest, json, store, wizard };
}

interface CommandHit {
  cmd: AnyCommand;
  path: string[];
  rest: string[];
}

// 匹配命令：把声明路径与 argv 前缀逐 token 比较，选最长匹配。
//
// 逐 token 比较（而非只取「开头连续的非 flag token」）是必需的——有些命令路径
// 本身就含 flag，例如 `skill install --list` 是「列出内置包」而非「安装」。
// 最长优先则让 ['skill','central','add'] 压过 ['skill','central']，子命令与别名因此共存。
export function resolveCommand(argv: string[]): CommandHit | null {
  let best: { cmd: AnyCommand; path: string[] } | null = null;
  let bestLen = -1;
  for (const cmd of ALL_COMMANDS) {
    for (const path of cliPathsOf(cmd as { cli: ActionShape['cli'] })) {
      if (path.length > argv.length || path.length <= bestLen) continue;
      if (path.every((seg, i) => seg === argv[i])) {
        best = { cmd, path };
        bestLen = path.length;
      }
    }
  }
  return best ? { ...best, rest: argv.slice(bestLen) } : null;
}

// 未知 flag 直接报错——`--fiile` 这类拼写错误应该立刻被指出来，而不是被静默忽略。
//
// 例外：声明了 openFlags 的 action 表示「可选项由数据驱动」（模板的 option
// schema），声明期无法枚举。这类 action 放行未知 flag，由 action 自己在 run 里
// 按 schema 取白名单——否则用户永远传不进模板选项。
function assertKnownFlags(flags: Record<string, unknown>, cmd: AnyCommand): void {
  if (cmd.openFlags) return;
  const known = new Set(flagSpecsOf(cmd).map((f) => f.name));
  for (const k of Object.keys(flags)) {
    if (!known.has(k)) throw badInput(`未知参数 --${k}（用法见 ${APP_NAME} help）`);
  }
}

// ---- 输出 ----

// render 拿到 (data, ctx)，可以是 async——有些渲染需要补一点上下文才能标注
// （例如候选清单要标出哪一项是「当前」），而 `--json` 必须保持纯数据的旧形状。
async function emit(cmd: AnyCommand, data: unknown, json: boolean, ctx: unknown): Promise<void> {
  // 无返回值的命令（help / serve 这类）不该打印任何东西：落进 JSON.stringify(undefined)
  // 会打出字面量 "undefined"，让 `help --json` 的 stdout 不再是合法 JSON。
  if (data === undefined && !cmd.render) return;

  if (json) {
    if (data === undefined) return;
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (cmd.render) {
    const text = await cmd.render(data, ctx as Record<string, unknown> | undefined);
    if (text !== undefined && text !== null && text !== '') console.log(text);
    return;
  }
  console.log(JSON.stringify(data, null, 2));
}

// 失败一律 exit 1；--json 下输出可解析的错误对象。
// 注意 error 保持字符串（历史契约），code 是新增字段——agent 可据此分支，
// 老消费方按字符串匹配「用法:」「未设置」「不存在」仍然可用。
function fail(err: unknown, json: boolean): void {
  const p = toErrorPayload(err);
  if (json) {
    const payload: Record<string, unknown> = { ok: false, error: p.message, code: p.code };
    if (p.details !== undefined) payload.details = p.details;
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.error('错误: ' + p.message);
  }
  process.exitCode = exitCodeOf(p.code);
}

async function cmdServe(ctx: {
  port?: number;
  'no-open'?: boolean;
  headed?: boolean;
  headless?: boolean;
}): Promise<void> {
  const { startServer } = await import('./server.js');
  const { openBrowser } = await import('../core/open.js');
  const { autoOpenEnabled, resolvePortConflict, describeOccupant } = await import('../core/serve-port.js');
  const { BROWSER_HEADLESS_ENV, modeLabel, resolveBrowserMode } = await import(
    '../core/browser/mode.js'
  );
  if (ctx.headed && ctx.headless) throw badInput('--headed 与 --headless 只能二选一');

  // 启动时设置的是**本面板进程内浏览器自动化的默认模式**：写进环境变量后，
  // 每次 browser run / 面板运行都会先看到它（优先级仍低于命令行/面板上的显式选择）。
  if (ctx.headed || ctx.headless) {
    process.env[BROWSER_HEADLESS_ENV] = ctx.headed ? '0' : '1';
  }
  const mode = resolveBrowserMode();
  const browserDefault =
    modeLabel(mode.headless) + (mode.source === 'env' ? `（${BROWSER_HEADLESS_ENV}）` : '（内置默认）');

  const host = '127.0.0.1';
  const desiredPort = ctx.port || DEFAULT_PORT;
  // --no-open 与 NX_SERVE_NO_OPEN 都看这里：后者是所有 nx-xx 项目共享的开关
  const canOpen = autoOpenEnabled(ctx['no-open']);

  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer({ port: desiredPort, host });
  } catch (err) {
    if (!err || (err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;

    // 端口被占：先问一句「上面跑的是不是我」。
    const decision = await resolvePortConflict(desiredPort, APP_NAME, host);

    if (decision.action === 'reuse') {
      // 自己的面板已经在跑：不重复启动，直接把浏览器指过去。
      const addr = `http://${host}:${desiredPort}`;
      console.log(APP_NAME + ' 已在运行：' + addr);
      console.log('直接打开浏览器（不重复启动）；如需重启请先停掉旧实例');
      if (ctx.headed || ctx.headless) {
        console.log('注意: --headed/--headless 只对本次新启动的实例生效；已在运行的实例仍用它自己的模式');
      }
      if (canOpen) openBrowser(addr);
      return;
    }

    // 别人占的：顺延到下一个空闲端口，再起自己的面板。
    console.log(
      `端口 ${desiredPort} 已被占用（占用者: ${describeOccupant(decision.occupant)}），改用 ${decision.port}`
    );
    server = await startServer({ port: decision.port, host });
  }

  const bound = server.address();
  const actualPort = typeof bound === 'object' && bound ? bound.port : desiredPort;
  const addr = `http://${host}:${actualPort}`;

  console.log(APP_NAME + ' · ' + APP_TITLE + ' v' + VERSION);
  console.log(`面板:   ${addr}`);
  console.log(`存储:   ${storePathFromEnv()}`);
  console.log(`浏览器: ${browserDefault}`);
  console.log('CLI:    ' + APP_NAME + ' help（每个按钮都有对应命令，agent 可加 --json）');
  console.log('按 Ctrl+C 停止');

  if (canOpen) openBrowser(addr);

  const shutdown = () => {
    console.log('\n正在停止...');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// ---- 主入口 ----

export async function runCli(argv: string[]): Promise<void> {
  const { rest, json, store, wizard } = splitGlobals(argv);
  if (store) process.env.NX_NX_STORE = store;

  // 两种入口等价：`nx-nx <命令> --wizard` 与 `nx-nx wizard <命令>`。
  // 前缀形式在解析命令**之前**摘掉——向导的目标是后面那整条命令，
  // 它的 flag 不能被目标命令的参数解析吃掉。
  let target = rest;
  let viaWizard = wizard;
  if (rest[0] === 'wizard') {
    viaWizard = true;
    target = rest.slice(1);
  }

  // `--help` 是求助 flag 而非命令参数：任意位置摘掉（顶层 / 组级 / 命令级三处入口）。
  // 与 `help [主题…]` 同义——`nx-nx template --help` ≡ `nx-nx help template`，
  // `nx-nx template create --help` ≡ `nx-nx help template create`。
  //
  // 只认 `--` 分隔符**之前**的 `--help`：之后是位置参数（脚本正文/参数里写
  // `--help` 很常见），把它当求助 flag 会让 `script run x -- --help` 跑成帮助。
  const sep = target.indexOf('--');
  const head = sep < 0 ? target : target.slice(0, sep);
  let wantHelp = false;
  let helpAll = false;

  // 只有「不是别的 flag 的值」的 --help 才是求助：`setting set --key --help` 里的
  // --help 是 --key 的值，按求助处理会让用户拿不到缺值报错。`--key=--help` 与
  // `-- --help` 本来就安全（前者不是独立 token，后者在分隔符之后）。
  const preHit = resolveCommand(target);
  const valueFlags = new Set(
    Object.entries(preHit?.cmd.flags ?? {})
      .filter(([, spec]) => (spec.type || 'string') !== 'boolean')
      .map(([name]) => name),
  );
  const isFlagValue = (i: number): boolean => {
    const prev = head[i - 1];
    if (prev === undefined || !prev.startsWith('--') || prev === '--' || prev.includes('=')) return false;
    return valueFlags.has(prev.slice(2));
  };
  const helpAt = head.findIndex((t, i) => t === '--help' && !isFlagValue(i));
  if (helpAt >= 0) {
    wantHelp = true;
    // `--all` 与 `--help` 组合（`template --help --all`）时是全表范围，不是主题词。
    const allAt = head.findIndex((t, i) => t === '--all' && !isFlagValue(i));
    helpAll = allAt >= 0;
    target = [...target.filter((t, i) => {
      if (i >= head.length) return true;
      if (i === helpAt) return false;
      if (helpAll && i === allAt) return false;
      return true;
    })];
  }
  // `nx-nx template help` 与 `nx-nx template --help` 同义：末尾的 help 只有在
  // 前面解析不出完整命令时才当求助词——否则 `greet help` 里的 help 是位置参数。
  // 例外：命中的命令**不收任何位置参数**时（version 这类），help 不可能是它的
  // 参数，按求助处理——`nx-nx version help` 与 `version --help` 同义。
  if (!wantHelp && target.length > 1 && target[target.length - 1] === 'help') {
    const hit = resolveCommand(target);
    const takesPositional = hit ? (hit.cmd.args || []).length > 0 : true;
    if (!hit || !takesPositional) {
      wantHelp = true;
      target = target.slice(0, -1);
    }
  }

  if (wantHelp) {
    // `nx-nx help template --help` 与 `nx-nx template --help` 同义：开头的 help
    // 是入口词而不是主题。单段 `help --help` 不剥——那是 help 命令自己的帮助。
    const topic = target.length >= 2 && target[0] === 'help' ? target.slice(1) : target;
    printHelpTopic(topic, json, helpAll);
    return;
  }

  const hit = resolveCommand(target);

  // 无参数、或只有全局 flag：显示帮助（与历史行为一致，退出码 0）
  if (!hit) {
    if (!target.length) {
      if (viaWizard) {
        fail(
          badInput(
            `用法: ${APP_NAME} <命令> --wizard —— 向导需要一个目标命令（如 ${APP_NAME} wizard template create）`,
          ),
          json,
        );
        return;
      }
      console.log(renderHelp(ALL_COMMANDS.map(entryOf), { overview: true }));
      return;
    }
    console.error(`未知命令: ${target.join(' ')}`);
    console.error('运行 ' + APP_NAME + ' help 查看用法');
    process.exitCode = 1;
    return;
  }

  const { cmd, rest: tail } = hit;

  try {
    // `--help` 已在上面统一处理；这里只剩正常执行。
    // 向导模式：先补齐参数，再走**完全相同的**执行通道（同一份 applySpec/run/render）。
    if (viaWizard) {
      await runWizard(cmd, tail, json);
      return;
    }

    const { positionals, flags } = scanTokens(tail, booleanFlagNames(cmd));
    assertKnownFlags(flags, cmd);
    const input = { ...mapPositionals(positionals, cmd), ...flags };
    const ctx = applySpec(cmd as unknown as ActionShape, input);

    // 交互式 action：真 TTY 下改走会话通道（接管 stdin 的 raw 模式），
    // 由功能域登记的流程渲染；--json / 管道 / CI 下不抢终端，
    // 继续走 run 的只读快照（行为可脚本化）。
    const flowName = (cmd as unknown as ActionShape).interactive?.flow;
    if (flowName && !json && process.stdin.isTTY === true && process.stdout.isTTY === true) {
      const { getFlow } = await import('../core/terminal/flows.js');
      const factory = getFlow(flowName);
      if (!factory) throw specError(`未登记的交互流程: ${flowName}`);
      const outcome = await factory(ctx as Record<string, unknown>);
      await emit(cmd, outcome?.data, json, ctx as Record<string, unknown>);
      return;
    }

    const data = await cmd.run?.(ctx as Record<string, unknown>, { transport: 'cli' });
    await emit(cmd, data, json, ctx as Record<string, unknown>);
  } catch (err) {
    fail(err, json);
    // 只提示、不改默认行为：脚本/agent 拿到的仍是原来那条错误，退出码不变。
    const hint = await wizardHintFor(err, cmd, tail, { json, viaWizard });
    if (hint) console.error(hint);
  }
}

// `--help` 的统一出口：主题空 = 概览；命中完整命令 = 单条详情；
// 否则按模块 / 命令组 / action id 过滤成列表。与 `help [主题…]` 走同一份渲染。
function printHelpTopic(target: readonly string[], json: boolean, all = false): void {
  const entries = ALL_COMMANDS.map(entryOf);
  if (!target.length) {
    console.log(renderHelp(entries, all ? { all: true } : { overview: true }));
    return;
  }
  try {
    // `--all` 时即使主题命中单条命令也给全表——用户已经明说要全表了。
    const hit = all ? null : resolveCommand([...target]);
    if (hit) {
      printCommandHelp(entryOf(hit.cmd), entries);
      return;
    }
    const label = target.join(' ');
    console.log(renderHelp(helpEntries(label, entries), { all, label, pool: entries }));
  } catch (err) {
    fail(err, json);
  }
}

/**
 * 缺参类失败时在交互终端里指一条路：同一组参数可以交给向导补齐。
 *
 * 条件收得很紧——`--json` 不掺 prose、已在向导里不指路、非 TTY 没有向导可用；
 * 而且必须真有可问的字段（与向导共用 questionsFor，不会指进空表单）。
 */
async function wizardHintFor(
  err: unknown,
  cmd: AnyCommand,
  tail: readonly string[],
  opts: { json: boolean; viaWizard: boolean },
): Promise<string | null> {
  if (opts.json || opts.viaWizard) return null;
  if (toErrorPayload(err).code !== CODES.INVALID_INPUT) return null;
  const { isInteractive } = await import('../core/terminal/prompts.js');
  if (!isInteractive()) return null;
  if (!(await missingFields(cmd as unknown as WizardCommand, tail)).length) return null;
  const path = cliPathsOf(cmd as unknown as ActionShape)[0]?.join(' ') ?? cmd.id;
  return `提示: 缺参数可交互补全 —— ${APP_NAME} ${path} --wizard`;
}

/**
 * 向导模式：缺什么问什么 → 回看/修改 → 确认 → 生成可复跑命令 → 执行。
 *
 * 两条铁律：
 * 1. **非交互环境绝不提问**（stdin 不是 TTY 就直接报缺哪些参数）——
 *    CLI 主要被 agent 驱动，提问会把 agent 会话挂死。
 * 2. 执行仍走正常通道：向导只负责把参数凑齐，校验与渲染一处都不重写。
 */
async function runWizard(cmd: AnyCommand, tail: string[], json: boolean): Promise<void> {
  if (json) throw badInput('向导模式与 --json 互斥：向导要交互式终端；要结构化输出请直接传参');

  // 只有**真要问**时才要求终端。参数齐备的命令（template list 这类）在 CI 里
  // 也该能跑——没问什么就不该拦。
  const { isInteractive } = await import('../core/terminal/prompts.js');
  const missing = isInteractive() ? [] : await missingFields(cmd as unknown as WizardCommand, tail);
  if (missing.length) {
    throw badInput(
      `向导模式需要交互式终端（stdin 不是 TTY）。缺失参数: ${missing.join('、')}；请显式传参。`,
    );
  }

  const { resolveWithWizard } = await import('./wizard/index.js');
  const { clackPrompts } = await import('./wizard/prompts.js');
  const outcome = await resolveWithWizard(cmd as unknown as WizardCommand, tail, clackPrompts);
  if (outcome.status === 'cancelled') {
    process.exitCode = 1;
    return;
  }
  if (outcome.status === 'print-only') return;

  // 生成的 token 就是执行用的 token：同一份输入、同一套校验、同一处渲染。
  const { positionals, flags } = scanTokens(outcome.tokens, booleanFlagNames(cmd));
  assertKnownFlags(flags, cmd);
  const input = { ...mapPositionals(positionals, cmd), ...flags };
  const ctx = applySpec(cmd as unknown as ActionShape, input);
  const data = await cmd.run?.(ctx as Record<string, unknown>, { transport: 'cli' });
  await emit(cmd, data, json, ctx as Record<string, unknown>);
}

// ---- 直接运行本文件时进入 CLI ----
// dev：`node --import tsx src/runtime/cli.ts ...`（改码即跑，无需构建）；
// prod：bin/nx-nx.mjs import runCli 自行调用，argv[1] 是 bin → 此处不重复执行。
// 被 import（库用法）时 import.meta.url 与 argv[1] 不同，不触发。
import { pathToFileURL } from 'node:url';

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runCli(process.argv.slice(2)).catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exitCode = 1;
  });
}
