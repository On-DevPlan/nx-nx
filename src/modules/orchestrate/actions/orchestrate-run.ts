// orchestrate —— 工作流编排：画布上的脚本节点 / 浏览器节点各是一条资源引用。
//
// 一条 action 带子操作（与 browser 同一套理由：action 数量会撞类型层预算）：
//   orchestrate list
//   orchestrate resources
//   orchestrate show   --name x
//   orchestrate validate --name x | --text <JSON>
//   orchestrate save   --name x --text <JSON> | --file flow.json
//   orchestrate remove --name x
//   orchestrate restore --trash <id> | --name x
//   orchestrate run    --name x
import { defineAction } from '../../../runtime/types/action.js';
import * as service from '../service.js';

export default defineAction({
  id: 'orchestrate.run',
  cli: ['orchestrate'],
  http: ['POST', '/api/orchestrate'],
  summary: '工作流编排：脚本 / 浏览器节点连成单链，list / resources / show / validate / save / remove / restore / run',
  args: [
    {
      name: 'op',
      desc: '子操作：list | resources | show | validate | save | remove | restore | run（缺省 list）',
      required: false,
    },
  ],
  flags: {
    name: { type: 'string', hint: '编排名（也是文件名；orchestrate list 查看）' },
    text: { type: 'string', hint: '编排正文 JSON（save / validate 用）' },
    file: { type: 'string', hint: '编排正文文件路径（save / validate 用，优先于 --text）' },
    q: { type: 'string', hint: 'list：按名字 / 描述过滤' },
    cursor: { type: 'string', hint: 'list：上一页返回的 nextCursor' },
    limit: { type: 'number', hint: 'list：每页条数（不传 = 全部）' },
    trash: { type: 'string', hint: 'restore：回收箱记录 id（delete/remove 返回）' },
  },
})(
  async (ctx, meta) => {
    const r = await service.dispatch(ctx.op, {
      name: ctx.name,
      text: ctx.text,
      file: ctx.file,
      q: ctx.q,
      cursor: ctx.cursor,
      limit: ctx.limit,
      trash: ctx.trash,
    });
    // CLI 里运行失败要体现在退出码上；常驻 serve 不能因此退出。
    if (r.op === 'run' && !r.ok && meta?.transport === 'cli') process.exitCode = 1;
    return r;
  },
  (r) => service.render(r),
);
