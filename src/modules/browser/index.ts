// 浏览器自动化域：把「打开站点 → 登录 → 上传 → 点击」这样的整段操作
// 作为一个编排节点（node.type = browser），节点内的步骤是可序列化的 JSON。
//
// - core/browser：schema / 编排执行器 / Playwright 驱动（懒加载，可选依赖）
// - 本模块：CLI action（list / show / validate / run），一条 action 一个文件
// - 内置流程在 assets/browser/workflows/*.json，也可 --file 跑任意流程
//
// 装配：action 清单由 `pnpm gen` 扫 actions/ 生成，本文件一行都不用改。
import { defineModule } from '../../runtime/types/module.js';
import { ACTIONS } from './actions/_manifest.generated.js';

export default defineModule({
  id: 'browser',
  title: '浏览器',
  order: 40,
  actions: ACTIONS,
});
