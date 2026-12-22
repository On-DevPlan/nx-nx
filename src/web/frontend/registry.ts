// 视图注册表。
//
// 新增面板 = 在这里登记一行 + 写一个 view。组件统一为 React 懒加载组件类型，
// 漏写 title/icon/component 立刻编译报错。
//
// 图标来自 src/web/frontend/icons/（独立 SVG 文件，统一线框风格）：
// 侧栏收起成图标轨道时仍可凭图标认出页面。
import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { IconName } from './icons/index.js';

export interface ViewDef {
  id: string;
  title: string;
  /** 顶栏的一句话说明（这个页面解决什么问题） */
  hint: string;
  icon: IconName;
  component: LazyExoticComponent<ComponentType>;
  /** 不从左侧导航出现：只能从父页面进入的二级页 */
  hiddenInNav?: boolean;
}

export const VIEWS: readonly ViewDef[] = [
  {
    id: 'create',
    title: '新建项目',
    hint: '从模板生成一个可直接运行的项目',
    icon: 'nav-create',
    component: lazy(() => import('./page/scaffold/view')),
  },
  {
    id: 'templates',
    title: '模板',
    hint: '本机可用的项目骨架与各自的选项',
    icon: 'nav-templates',
    component: lazy(() => import('./page/scaffold/templates-view')),
  },
  {
    id: 'scripts',
    title: '脚本',
    hint: '长脚本走 Node、短脚本走沙箱；共享面板负责预置常量与函数',
    icon: 'nav-scripts',
    component: lazy(() => import('./page/script/view')),
  },
  {
    id: 'browser',
    title: '浏览器',
    hint: '浏览器自动化：YAML 步骤流程看板、变量展开与运行',
    icon: 'nav-browser',
    component: lazy(() => import('./page/browser/view')),
  },
  {
    id: 'orchestrate',
    title: '编排',
    hint: '把脚本与浏览器工作流作为节点资源，在画布上连成单链一次跑完',
    icon: 'nav-orchestrate',
    component: lazy(() => import('./page/orchestrate/view')),
  },
  {
    id: 'settings',
    title: '设置',
    hint: '低频配置与数据目录：与高频操作页分开，从侧栏脚部进入',
    icon: 'action-settings',
    component: lazy(() => import('./page/settings/view')),
    hiddenInNav: true,
  },
];
