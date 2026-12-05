// 向导编排：解析已有参数 → 只问缺的 → 回看/修改 → 确认 → 生成可复跑命令。
//
// 流程只返回**最终 token 数组**，不执行命令：执行仍走 cli.ts 的正常通道
// （同一份 applySpec、同一个 run、同一个 render）。于是「屏幕上显示的那条命令」
// 与「实际执行的那条命令」是同一份 token，不存在两处各拼一遍的可能。
//
// 顺序上有一处是 nx-nx 特有的：先问静态字段，再问数据驱动字段。
// `template create` 要先知道 id，才能去读那个模板的选项表——倒过来就问不出来。
import { APP_NAME } from '../../core/paths.js';
import { booleanFlagNames, cliPathsOf } from '../spec.js';
import { mapPositionals, scanTokens } from '../args.js';
import { fieldsOf } from '../fields.js';
import type { ArgEntry, ActionShape, FlagSpec } from '../types/action.js';
import type { FieldDesc, WizardSpec } from '../types/field.js';
import {
  editableFields,
  questionFor,
  questionsFor,
  shortHint,
  validateFor,
  type WizardQuestion,
} from './plan.js';
import { buildTokens, renderCommand, renderReview, reviewEntries } from './render.js';
import type { Prompts } from './prompts.js';

/** 向导认的命令形状：只取它真正需要的字段，BUILTINS 与模块 action 都满足。 */
export interface WizardCommand {
  id: string;
  cli?: ActionShape['cli'];
  args?: readonly ArgEntry[];
  flags?: Record<string, FlagSpec>;
  wizard?: WizardSpec;
}

export interface WizardOutcome {
  status: 'resolved' | 'cancelled' | 'print-only';
  /** resolved 时有效：最终 token（位置参数在前、flag 在后）。 */
  tokens: string[];
  /** 最终参数值（回看与调试用）。 */
  values: Record<string, unknown>;
}

/** 命令的主路径（如 ['template','create']）。 */
export function pathOf(cmd: WizardCommand): string[] {
  const paths = cliPathsOf(cmd as never);
  return paths[0] ? [...paths[0]] : [];
}

/** 解析 tail 得到「已给值」与「已给名字集合」——向导与 cli.ts 共用同一份扫描器。 */
function readGiven(cmd: WizardCommand, tail: readonly string[]): {
  values: Record<string, unknown>;
  provided: Set<string>;
} {
  const { positionals, flags } = scanTokens(tail, booleanFlagNames(cmd as never));
  const values: Record<string, unknown> = { ...mapPositionals(positionals, cmd), ...flags };
  const provided = new Set(Object.keys(values).filter((k) => values[k] !== undefined));
  return { values, provided };
}

/**
 * 走一遍向导，把命令解析到「可以执行」为止。
 *
 * 取消（Ctrl+C）返回 status='cancelled'，由调用方决定退出码——向导自己不吞。
 */
export async function resolveWithWizard(
  cmd: WizardCommand,
  tail: readonly string[],
  prompts: Prompts,
): Promise<WizardOutcome> {
  const { values, provided } = readGiven(cmd, tail);
  const asked = new Set<string>();
  const pending = questionsFor(fieldsOf(cmd), provided, cmd.wizard);
  const dynamic = cmd.wizard?.fields;

  // 参数齐备且没有动态字段可问：什么都不问，直接出 token。
  // 向导是「缺什么问什么」，不是「每次都走一遍表单」。
  if (!pending.length && !dynamic) {
    return { status: 'resolved', tokens: buildTokens(fieldsOf(cmd), values), values };
  }

  prompts.intro(`${APP_NAME} 向导 · ${pathOf(cmd).join(' ')}`);

  if (!(await askAll(prompts, pending, values, asked))) return cancelled(prompts);

  let fields = fieldsOf(cmd);
  if (dynamic) {
    // 动态字段在静态字段之后取：template create 要先拿到 id 才能读选项表。
    const extra = await dynamic({ ...values });
    const known = new Set(fields.map((f) => f.name));
    const added = extra.filter((f) => !known.has(f.name));
    fields = [...fields, ...added];
    if (!(await askAll(prompts, questionsFor(added, provided, cmd.wizard), values, asked))) {
      return cancelled(prompts);
    }
  }

  return reviewLoop(prompts, cmd, fields, values, provided, asked);
}

/** 逐题问；用户取消时返回 false，由调用方统一收尾。 */
async function askAll(
  prompts: Prompts,
  questions: readonly WizardQuestion[],
  values: Record<string, unknown>,
  asked: Set<string>,
): Promise<boolean> {
  for (const q of questions) {
    const v = await askField(prompts, q);
    if (prompts.isCancel(v)) return false;
    values[q.field.name] = v;
    asked.add(q.field.name);
  }
  return true;
}

/** 回看 → 修改 → 执行/只看命令/取消。 */
async function reviewLoop(
  prompts: Prompts,
  cmd: WizardCommand,
  fields: readonly FieldDesc[],
  values: Record<string, unknown>,
  provided: ReadonlySet<string>,
  asked: Set<string>,
): Promise<WizardOutcome> {
  let printOnly = false;

  for (;;) {
    prompts.note(renderReview(reviewEntries(fields, values, asked)), '参数确认');
    const choice = await prompts.select({
      message: '下一步？',
      options: [
        { value: 'run', label: '执行', hint: '按生成的那条命令运行' },
        { value: 'edit', label: '修改某项' },
        { value: 'print', label: '只看命令', hint: '打印出来，不执行' },
        { value: 'cancel', label: '取消' },
      ],
    });
    if (prompts.isCancel(choice) || choice === 'cancel') return cancelled(prompts);
    if (choice === 'print') {
      printOnly = true;
      break;
    }
    if (choice !== 'edit') break;

    const editable = editableFields(fields, provided, [...asked]);
    const target = await prompts.select({
      message: '改哪一项？',
      options: editable.map((f) => ({ value: f.name, label: f.name, hint: shortHint(f.hint) })),
    });
    if (prompts.isCancel(target)) return cancelled(prompts);

    const field = editable.find((f) => f.name === target);
    if (!field) continue;
    const v = await askField(prompts, questionFor(field, values[field.name]));
    if (prompts.isCancel(v)) return cancelled(prompts);
    values[field.name] = v;
    asked.add(field.name);
  }

  const tokens = buildTokens(fields, values);
  const command = renderCommand(pathOf(cmd), tokens);
  if (printOnly) {
    prompts.outro('命令（未执行）：' + command);
    return { status: 'print-only', tokens, values };
  }
  prompts.outro('将执行：' + command);
  return { status: 'resolved', tokens, values };
}

function cancelled(prompts: Prompts): WizardOutcome {
  prompts.outro('已取消（未执行任何操作）');
  return { status: 'cancelled', tokens: [], values: {} };
}

/** 按字段形状选一种问法：枚举给候选，布尔问是否，其余给输入框。 */
async function askField(prompts: Prompts, q: WizardQuestion): Promise<unknown> {
  const f = q.field;

  if (q.options?.length) {
    const initial = q.initial !== undefined && q.options.some((o) => o.value === q.initial) ? q.initial : undefined;
    return prompts.select({ message: q.message, options: q.options, initialValue: initial });
  }
  if (f.kind === 'boolean') {
    return prompts.confirm({ message: q.message, initialValue: q.initial === undefined ? true : q.initial === 'true' });
  }
  return prompts.text({
    message: q.message,
    placeholder: q.placeholder,
    initialValue: q.initial,
    validate: validateFor(f),
  });
}

/**
 * 缺哪些参数——非交互环境报错、以及缺参指路都用它。
 *
 * 与 resolveWithWizard 共用 questionsFor：非交互时报的「缺哪些」与向导会「问哪些」
 * 必须一致，否则会出现「说有缺失、进去却一个都不问」。
 */
export async function missingFields(cmd: WizardCommand, tail: readonly string[]): Promise<string[]> {
  try {
    const { values, provided } = readGiven(cmd, tail);
    const fields = fieldsOf(cmd);
    const out = questionsFor(fields, provided, cmd.wizard).map((q) => q.field.name);
    if (cmd.wizard?.fields) {
      // 模板还没选定（缺 id）时取不到选项表：静态缺失已经够用，不必让指路本身报错。
      let extra: readonly FieldDesc[] = [];
      try {
        extra = await cmd.wizard.fields({ ...values });
      } catch {
        extra = [];
      }
      const known = new Set(fields.map((f) => f.name));
      out.push(
        ...questionsFor(extra.filter((f) => !known.has(f.name)), provided, cmd.wizard).map((q) => q.field.name),
      );
    }
    return out;
  } catch {
    return [];
  }
}
