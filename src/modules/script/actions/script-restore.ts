// script.restore —— 从回收箱恢复被删除的脚本
//
// 删除改为可撤销：delete 把源码与 manifest 条目快照进回收箱，本 action 按
// 回收箱 id（或脚本名最近一条）写回原位置；目标已存在时拒绝，不覆盖。
import { defineAction } from '../../../runtime/types/action.js';
import * as service from '../../../core/script/service.js';

export default defineAction({
  id: 'script.restore',
  cli: ['script', 'restore'],
  http: ['POST', '/api/scripts/restore'],
  summary: '从回收箱恢复脚本（按回收箱 id 或名字取最近一条）',
  flags: {
    trash: { type: 'string', hint: '回收箱记录 id（delete 返回的 trashId）' },
    name: { type: 'string', hint: '脚本名：取该脚本最近一条回收箱记录' },
  },
})(
  (ctx) => service.restoreScript({ trash: ctx.trash, name: ctx.name }),
  (r) => `已恢复: ${r.path}（回收箱记录 ${r.trash}）`
);
