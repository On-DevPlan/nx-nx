// script.list —— 列出随包分发的脚本与用法
//
// 一条 action 一个文件：声明（id/cli/http/summary）、契约（zod schema）与实现同文件。
// 模块 index.ts 不手工列举 action——清单由 `pnpm gen:actions` 生成。
//
// 响应保留 `scripts` 字段（既有客户端 / CLI 直接读它），另附 total / nextCursor
// 供面板做筛选与游标分页；不传 limit 时 items 就是全量。
import { defineAction } from '../../../runtime/types/action.js';
import * as service from '../../../core/script/service.js';

export default defineAction({
  id: 'script.list',
  cli: ['script', 'list'],
  http: ['GET', '/api/scripts'],
  summary: '列出随包分发的脚本与用法',
  flags: {
    q: { type: 'string', hint: '按名字 / 描述 / 用法过滤' },
    cursor: { type: 'string', hint: '上一页返回的 nextCursor' },
    limit: { type: 'number', hint: '每页条数（不传 = 全部）' },
  },
})(
  (ctx) => {
    const page = service.queryScripts({ q: ctx.q, cursor: ctx.cursor, limit: ctx.limit });
    return { scripts: page.items, total: page.total, nextCursor: page.nextCursor };
  },
  (r) => {
    if (!r.scripts.length) return '（暂无内置脚本）';
    const lines = ['内置脚本:'];
    for (const s of r.scripts) {
      lines.push(`  ${s.name}${s.description ? '  ·  ' + s.description : ''}`);
      if (s.usage) lines.push(`      ${s.usage}`);
    }
    const rest = Math.max(0, r.total - r.scripts.length);
    if (r.nextCursor && rest > 0) lines.push(`  还有 ${rest} 条；加 --cursor=${r.nextCursor} 继续`);
    lines.push('', '内置全局函数清单: nx-nx script aliases');
    return lines.join('\n');
  }
);
