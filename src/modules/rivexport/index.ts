// rivexport 域：一条命令完成「当前 rive 项目 → .rev → 上传 rivexport.ltd」。
//
// - core/rivexport：配置解析（cli/env/配置文件）、rive CLI 构建、浏览器上传
// - 本模块：action（dispatch / build / upload / config / doctor）
//
// 上传阶段复用 browser 模块的工作流资源 rivexport-convert，不在本模块里重写站点步骤。
import { defineModule } from '../../runtime/types/module.js';
import { ACTIONS } from './actions/_manifest.generated.js';

export default defineModule({
  id: 'rivexport',
  title: 'Rive 分发',
  order: 60,
  actions: ACTIONS,
});
