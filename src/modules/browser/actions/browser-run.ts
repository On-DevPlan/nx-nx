// browser —— 浏览器自动化编排入口（一条 action，子命令由 <op> 分流）。
//
// 为什么合成一条 action：本项目的 defineModules 类型层要对全部 action 做
// 编译期查重/路由歧义检查，action 一多就撞 TS 实例化预算（实测加两条就报
// "Type instantiation is excessively deep"）。把域内的 list/show/validate/run
// 收进一条命令的子操作，既保住能力，又不把类型开销推过阈值。
//
//   browser list
//   browser show   [--name x | --file p]
//   browser validate [--name x | --file p]
//   browser dry    [--name x | --file p] [--set k=v ...] [--headed | --headless]
//   browser run    [--name x | --file p] [--set k=v ...] [--headed | --headless]
//
// 模式优先级：--headed/--headless > NX_NX_BROWSER_HEADLESS > 流程节点 headless > 默认无头。
import { defineAction } from '../../../runtime/types/action.js';
import { badInput } from '../../../core/errors/index.js';
import * as service from '../service.js';

export default defineAction({
  id: 'browser.run',
  cli: ['browser'],
  http: ['POST', '/api/browser'],
  summary: '浏览器自动化：list / show / validate / dry / run（YAML/JSON 节点串联编排）',
  args: [
    {
      name: 'op',
      desc: '子操作：list | show | validate | dry | run（缺省 run）',
      required: false,
    },
  ],
  flags: {
    name: { type: 'string', hint: '内置 workflow 名（browser list 查看）' },
    file: { type: 'string', hint: '任意 workflow 文件路径（.yaml/.yml/.json，优先于 --name）' },
    set: {
      type: 'array',
      hint: '覆盖流程变量，可重复或逗号分隔：--set email=a@b.com',
    },
    headed: {
      type: 'boolean',
      hint: '有头模式：弹出真实浏览器窗口（便于观察/调试），覆盖 env 与流程设置',
    },
    headless: {
      type: 'boolean',
      hint: '无头模式：不弹窗口，覆盖 env 与流程设置',
    },
  },
})(
  (ctx) => {
    if (ctx.headed && ctx.headless) throw badInput('--headed 与 --headless 只能二选一');
    // 只看 true 不够：HTTP/面板会把「有头」传成 headless:false，false 是有效信息。
    const headless =
      ctx.headless === true || ctx.headed === false
        ? true
        : ctx.headed === true || ctx.headless === false
          ? false
          : undefined;
    return service.dispatch(ctx.op, {
      name: ctx.name,
      file: ctx.file,
      set: ctx.set,
      headless,
    });
  },
  (r) => service.render(r),
);
