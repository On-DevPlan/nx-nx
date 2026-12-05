// 入参字段的统一描述：向导的**问题来源**。
//
// 三个来源归一到这里：action 的 args、action 的 flags、模板 template.json 的 OptionSpec。
// 向导只认这一种形状，于是「问什么」不必为每类命令写一套引导代码——
// 加一条命令、给模板加一个选项，向导自动跟上，不会漂移。
export type FieldKind = 'string' | 'number' | 'boolean' | 'array' | 'enum';

export interface FieldDesc {
  name: string;
  kind: FieldKind;
  /** 位置参数：按声明顺序消费 argv，不是 `--name`。 */
  positional?: boolean;
  /** 收集剩余全部位置参数（`args: [{ name, rest: true }]`）。 */
  rest?: boolean;
  /** 必填且没有默认值——向导只问这一类。 */
  required: boolean;
  /** 提问标题优先用它（模板选项的 label），没有才退回 name。 */
  label?: string;
  hint?: string;
  default?: unknown;
  enumValues?: readonly string[];
  /** 值格式约束（正则源码）。模板选项的 pattern 落在这里。 */
  pattern?: string;
}

/** 命令自己的开口：zod/flag 表达不了「不给就报错但有替代路径」这类语义。 */
export interface WizardHint {
  /** 即使不是必填也要问的字段。 */
  ask?: readonly string[];
  /** 给了其中任一个，就不问 ask 里的字段。 */
  skipIfProvided?: readonly string[];
}

/**
 * 数据驱动的额外字段：声明期不可枚举的那一类（模板选项来自 template.json）。
 *
 * 传入的 ctx 是「目前已经解析出来的值」——`template create` 正是靠它拿到 id，
 * 才能去读那个模板的选项。先问静态字段、再问动态字段，顺序不能倒。
 */
export interface WizardSpec extends WizardHint {
  fields?: (ctx: Record<string, unknown>) => readonly FieldDesc[] | Promise<readonly FieldDesc[]>;
}

