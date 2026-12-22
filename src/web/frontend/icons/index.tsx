// 面板图标统一出口：图标本体是 icons/*.svg（独立文件、线框风格、currentColor），
// 这里只做汇总与尺寸包装。导航项、操作按钮都从这里取，不再在各页面散写 SVG。
import actionAdd from './action-add.svg?raw';
import actionBack from './action-back.svg?raw';
import actionClose from './action-close.svg?raw';
import actionDrag from './action-drag.svg?raw';
import actionListTree from './action-listtree.svg?raw';
import actionPlay from './action-play.svg?raw';
import actionRefresh from './action-refresh.svg?raw';
import actionSave from './action-save.svg?raw';
import actionSearch from './action-search.svg?raw';
import actionSettings from './action-settings.svg?raw';
import actionTrash from './action-trash.svg?raw';
import actionUndo from './action-undo.svg?raw';
import actionZap from './action-zap.svg?raw';
import navBrowser from './nav-browser.svg?raw';
import navCreate from './nav-create.svg?raw';
import navOrchestrate from './nav-orchestrate.svg?raw';
import navScripts from './nav-scripts.svg?raw';
import navTemplates from './nav-templates.svg?raw';
import panelClose from './panel-close.svg?raw';
import panelOpen from './panel-open.svg?raw';

const ICONS = {
  'nav-create': navCreate,
  'nav-templates': navTemplates,
  'nav-scripts': navScripts,
  'nav-browser': navBrowser,
  'nav-orchestrate': navOrchestrate,
  'panel-close': panelClose,
  'panel-open': panelOpen,
  'action-add': actionAdd,
  'action-back': actionBack,
  'action-close': actionClose,
  'action-drag': actionDrag,
  'action-listtree': actionListTree,
  'action-play': actionPlay,
  'action-refresh': actionRefresh,
  'action-save': actionSave,
  'action-search': actionSearch,
  'action-settings': actionSettings,
  'action-trash': actionTrash,
  'action-undo': actionUndo,
  'action-zap': actionZap,
} as const;

export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export function Icon({ name, size = 16, className }: IconProps) {
  return (
    <span
      className={'icon' + (className ? ' ' + className : '')}
      style={{ width: size, height: size }}
      aria-hidden
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}
