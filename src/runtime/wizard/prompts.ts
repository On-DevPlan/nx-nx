// 交互层：把 core/terminal/prompts 的 clack 封装收成一个可注入的接口。
//
// 接口存在的唯一理由是**可测**：真实交互需要 TTY，CI 里没有。
// 流程函数只认这个接口，测试注入假实现，于是「问什么、答什么、最后跑什么」
// 整套流程能在无终端环境里被断言——否则守门禁只能靠超时失败，等于没守。
import { confirm, intro, isCancel, note, outro, select, text } from '../../core/terminal/prompts.js';

export interface TextOptions {
  message: string;
  placeholder?: string;
  initialValue?: string;
  validate?: (value: string | undefined) => string | undefined;
}

export interface SelectOptions {
  message: string;
  options: { value: string; label: string; hint?: string }[];
  initialValue?: string;
}

export interface ConfirmOptions {
  message: string;
  initialValue?: boolean;
}

/** 向导用到的交互动作。返回 CANCEL 符号表示用户按了 Ctrl+C。 */
export interface Prompts {
  text(o: TextOptions): Promise<string | symbol>;
  select(o: SelectOptions): Promise<string | symbol>;
  confirm(o: ConfirmOptions): Promise<boolean | symbol>;
  isCancel(v: unknown): boolean;
  intro(title: string): void;
  outro(message: string): void;
  note(message: string, title?: string): void;
}

/** 真实实现：走项目统一的 clack 封装（text 的默认值参与校验等修复都在那里）。 */
export const clackPrompts: Prompts = {
  text: (o) => text(o),
  select: (o) => select(o),
  confirm: (o) => confirm(o),
  isCancel,
  intro: (m) => intro(m),
  outro: (m) => outro(m),
  note: (m, t) => note(m, t),
};
