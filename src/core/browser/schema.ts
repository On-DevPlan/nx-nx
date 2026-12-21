// 浏览器自动化的声明式契约：workflow = 有序的 node 列表，browser 节点的
// config.steps 又是一串可序列化的浏览器动作。
//
// 设计取舍（对齐 agent-browser / stagehand / ruflo 的本地参考）：
//   - 不建通用 DAG：node 是一个扁平有序数组，靠顺序 + 可选 when 串联；
//   - step 的结构就是 JSON 化的 CLI 动词（action + selector + value/files/url），
//     因此节点可从配置 / AI 输出里原样落盘，再交给执行器回放；
//   - 所有字符串都支持 {{var}} 插值，节点之间用一个共享变量袋传递值。
import { z } from 'zod';

// 一步浏览器动作。字段按 action 分流使用，但结构保持扁平——序列化友好。
export const browserStepSchema = z.object({
  action: z.enum([
    'open', // 导航到 url
    'wait', // 等待 selector 出现 / 消失，或 waitForMs
    'fill', // 填输入框：selector + value
    'click', // 点击：selector
    'upload', // 上传文件：selector（必须是 input[type=file]）+ files[]
    'select', // 下拉框：selector + value
    'text', // 读取文本：selector → 写入 vars[as]
    'snapshot', // 记录当前页面可访问性快照到报告
    'screenshot', // 截图到 path（可插值）；给 selector 则截该元素
    'download', // 点击 selector 触发下载并存到 path（等真实 download 事件）
    'probe', // 探测 selector 是否存在 → 写入 vars[as]（"1"/"0"），用于条件分支
    'fail', // 显式失败：把插值后的 message 作为步骤错误抛出（含诊断信息）
    'paginate', // 点击「下一页」翻页：等内容变化 → 逐页截图 → 写页数到 vars[as]
  ]),
  when: z.string().optional(), // 步骤级条件：不满足则跳过这一步（同节点级 when 语法）
  url: z.string().optional(),
  selector: z.string().optional(),
  value: z.string().optional(),
  files: z.array(z.string()).optional(),
  as: z.string().optional(), // text 动作把结果写进哪个变量
  waitFor: z.enum(['visible', 'hidden', 'attached', 'detached']).optional(),
  waitForMs: z.number().nonnegative().optional(),
  path: z.string().optional(), // screenshot / download / paginate 的落盘路径（paginate 支持 {{page}}）
  expect: z.string().optional(), // download：期望的文件名（站点给的 suggestedFilename），不符即失败
  label: z.string().optional(), // 报告里显示的名字
  timeout: z.number().positive().optional(), // 单步超时（毫秒）
  message: z.string().optional(), // fail 步骤的错误消息（支持 {{var}} 插值）
  // paginate：selector 是「下一页」按钮；contentSelector 用来判定翻页后内容确实变了；
  // screenshotSelector 给定时截该元素（如整个评论楼），否则截整页。
  contentSelector: z.string().optional(),
  screenshotSelector: z.string().optional(),
  max: z.number().int().positive().optional(), // 最多翻几页（含第 1 页），默认 200
  settleMs: z.number().nonnegative().optional(), // 每页内容变化后、截图前的稳定等待
});

// 一个节点：id 稳定、type 决定执行器、config 交给对应 handler。
export const workflowNodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  when: z.string().optional(), // 简单条件：{{var}} 存在 / 等于某值；缺省则总是执行
  config: z.record(z.string(), z.unknown()).default({}),
});

export const workflowSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  description: z.string().optional(),
  // 流程级变量：命令行 --set k=v 会覆盖这里的同名项。
  vars: z.record(z.string(), z.string()).default({}),
  nodes: z.array(workflowNodeSchema).min(1),
});

// browser 节点的 config：一个会话 + 该会话内的步骤序列。
export const browserNodeConfigSchema = z.object({
  steps: z.array(browserStepSchema).min(1),
  // 浏览器会话的持久化用户目录（相对路径 → 落在 NX_NX_HOME 下）；
  // 省略则用一次性的临时目录。登录态就靠它跨次运行保留。
  session: z.string().optional(),
  headless: z.boolean().default(true),
  channel: z.string().default('chrome'),
  timeout: z.number().positive().default(30000),
});

export type BrowserStep = z.output<typeof browserStepSchema>;
export type WorkflowNode = z.output<typeof workflowNodeSchema>;
export type Workflow = z.output<typeof workflowSchema>;
export type BrowserNodeConfig = z.output<typeof browserNodeConfigSchema>;

/**
 * 解析并校验一份 workflow。
 *
 * 两种形态（JSON / YAML 都走这里，产出同一份 Workflow 契约）：
 *   1) 完整形态：{ version, name, vars, nodes: [...] }
 *   2) 步骤简写：顶层给浏览器默认项 + steps（= 单个 browser 节点）；
 *      省略 version 视为 1，节点 id 取顶层 id（默认 main）。
 * 简写只是口感糖：归一后交给同一张 zod schema 校验，JSON/YAML 不会各长一套。
 */
export function parseWorkflow(input: unknown): Workflow {
  const raw = input as Record<string, unknown> | null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && !('nodes' in raw) && 'steps' in raw) {
    const config: Record<string, unknown> = { steps: raw.steps };
    for (const key of ['session', 'headless', 'channel', 'timeout']) {
      if (raw[key] !== undefined) config[key] = raw[key];
    }
    const normalized = {
      version: raw.version ?? 1,
      name: raw.name,
      description: raw.description,
      vars: raw.vars ?? {},
      nodes: [
        {
          id: typeof raw.id === 'string' && raw.id ? raw.id : 'main',
          type: 'browser',
          config,
        },
      ],
    };
    return workflowSchema.parse(normalized);
  }
  return workflowSchema.parse(input);
}

/** 解析 browser 节点的 config。 */
export function parseBrowserConfig(input: unknown): BrowserNodeConfig {
  return browserNodeConfigSchema.parse(input);
}

/**
 * 变量袋里的 `$ENV:NAME` 取进程环境变量（未设置 → 空字符串）。
 *
 * 为什么需要：内置工作流 / 编排案例是随包分发的数据，不能把账号之类的
 * 个人信息写进仓库；用一层显式引用把「值」留在运行环境里。只认整个值
 * 恰好是 `$ENV:NAME` 的写法，不做字符串内展开，避免把 env 意外拼进选择器。
 */
export function resolveEnvRefs(
  vars: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(vars)) {
    const m = /^\$ENV:([A-Za-z_][A-Za-z0-9_]*)$/.exec(value.trim());
    out[key] = m ? (env[m[1] as string] ?? '') : value;
  }
  return out;
}

/**
 * 把 {{name}} 替换为变量袋里的值；未定义的变量原样保留（便于排错）。
 * 只作用于字符串；递归进数组/对象，让 step.files 之类也能插值。
 */
export function interpolate<T>(value: T, vars: Record<string, string>): T {
  if (typeof value === 'string') {
    return value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (whole, key: string) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? (vars[key] as string) : whole,
    ) as T;
  }
  if (Array.isArray(value)) return value.map((v) => interpolate(v, vars)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = interpolate(v, vars);
    return out as T;
  }
  return value;
}

/**
 * when 条件：只支持两种够用的写法——
 *   "{{var}}"                 → 变量非空即执行
 *   "{{var}} == value"        → 相等（两边都先插值）
 *   可用 and 连接多个条件（如 "{{a}} == 1 and {{b}} == ''"）
 * 不满足就跳过该节点（不是错误）。
 */
export function evalWhen(when: string | undefined, vars: Record<string, string>): boolean {
  if (!when) return true;
  const expr = interpolate(when.trim(), vars);
  // 用两边带空格的哨兵分隔，避免空字符串条件被 \s+ 吞掉后变成 "=="。
  return expr.split(' and ').every((raw) => {
    const clause = raw.trim();
    const m = clause.match(/^(.*?)\s*(==|!=)\s*(.*)$/);
    if (!m) return clause.length > 0 && clause !== 'false' && clause !== '0';
    const left = stripQuotes((m[1] ?? '').trim());
    const right = stripQuotes((m[3] ?? '').trim());
    return m[2] === '==' ? left === right : left !== right;
  });
}

/** 条件里的字面量允许写成 'x' / "x"；去掉成对引号后 'x' 才等于 x、'' 才等于空串。 */
function stripQuotes(text: string): string {
  if (
    text.length >= 2 &&
    ((text[0] === "'" && text.at(-1) === "'") || (text[0] === '"' && text.at(-1) === '"'))
  ) {
    return text.slice(1, -1);
  }
  return text;
}
