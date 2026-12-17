// 编排域：把「脚本」和「浏览器工作流」当成画布节点资源，连成单链一次跑完。
//
// - core/orchestrate：schema（单链约束）/ 存储（一个编排一个 JSON）/ 执行器
// - 本模块：action（list / resources / show / validate / save / remove / run）
// - 面板「编排」页：资源面板 + 画布 + 节点配置，参考 coze 工作流编辑器的三栏形态
//
// 装配：action 清单由 `pnpm gen` 扫 actions/ 生成，本文件一行都不用改。
import { defineModule } from '../../runtime/types/module.js';
import { ACTIONS } from './actions/_manifest.generated.js';

export default defineModule({
  id: 'orchestrate',
  title: '编排',
  order: 50,
  actions: ACTIONS,
});
