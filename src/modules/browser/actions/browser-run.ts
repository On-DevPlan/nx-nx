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
//   browser dry    [--name x | --file p] [--set k=v ...]
//   browser run    [--name x | --file p] [--set k=v ...]
import { defineAction } from '../../../runtime/types/action.js';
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
  },
})(
  (ctx) => service.dispatch(ctx.op, { name: ctx.name, file: ctx.file, set: ctx.set }),
  (r) => service.render(r),
);
