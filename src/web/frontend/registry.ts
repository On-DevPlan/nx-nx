// 视图注册表。
//
// 新增面板 = 在这里登记一行 + 写一个 view。组件统一为 React 懒加载组件类型，
// 漏写 title/icon/component 立刻编译报错。
//
// 为什么每个视图要带 hint：侧栏只写四个字（「脚本」「模板」），
// 顶上那行小字才是「这个页面到底是干什么的」。新用户第一眼看的就是它。
//
// 图标用 lucide-react（开源 SVG 图标集，树摇友好）：不用 emoji、不自绘一次性
// 图标；同一套线条风格也让「收起成图标轨道」时仍然可读。
import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import { Blocks, FolderPlus, LayoutTemplate, SquareCode, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface ViewDef {
  id: string;
  title: string;
  /** 顶栏的一句话说明（这个页面解决什么问题） */
  hint: string;
  icon: LucideIcon;
  component: LazyExoticComponent<ComponentType>;
  /** 不从左侧导航出现：只能从父页面进入的二级页 */
  hiddenInNav?: boolean;
}

export const VIEWS: readonly ViewDef[] = [
  {
    id: 'create',
    title: '新建项目',
    hint: '从模板生成一个可直接运行的项目',
    icon: FolderPlus,
    component: lazy(() => import('./page/scaffold/view')),
  },
  {
    id: 'templates',
    title: '模板',
    hint: '本机可用的项目骨架与各自的选项',
    icon: LayoutTemplate,
    component: lazy(() => import('./page/scaffold/templates-view')),
  },
  {
    id: 'scripts',
    title: '脚本',
    hint: '长脚本走 Node、短脚本走沙箱；共享面板负责预置常量与函数',
    icon: SquareCode,
    component: lazy(() => import('./page/script/view')),
  },
  {
    id: 'browser',
    title: '浏览器',
    hint: '浏览器自动化：YAML 步骤流程看板、变量展开与运行',
    icon: Workflow,
    component: lazy(() => import('./page/browser/view')),
  },
  {
    id: 'orchestrate',
    title: '编排',
    hint: '把脚本与浏览器工作流作为节点资源，在画布上连成单链一次跑完',
    icon: Blocks,
    component: lazy(() => import('./page/orchestrate/view')),
  },
];
