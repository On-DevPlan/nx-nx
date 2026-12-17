// 画布工具条：适配自 coze-studio 的
//   toolbar/components/{container,tools,zoom,minimap}.tsx
// （coze-src/workflow/playground/components/toolbar/components/）。
//
// 本地适配：coze-design 的 Dropdown/Icon 换成 Semi UI Button/Tooltip + lucide 图标；
// 缩放直接调 FlowGram 的 usePlaygroundTools；小地图用 minimap-plugin 的 MinimapRender。
import { useState } from 'react';
import { Button, Tooltip } from '@douyinfe/semi-ui';
import { Map as MapIcon, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { FlowMinimapService, MinimapRender, useClientContext, usePlaygroundTools } from './index.js';

export function OcCanvasToolbar() {
  const tools = usePlaygroundTools();
  const ctx = useClientContext();
  const [showMinimap, setShowMinimap] = useState(true);
  const minimap = ctx.get(FlowMinimapService);

  return (
    <>
      <div className="oc-fg-toolbar" data-testid="oc-fg-toolbar">
        <Tooltip content="放大">
          <Button size="small" icon={<ZoomIn size={14} />} aria-label="放大" onClick={() => tools.zoomin()} />
        </Tooltip>
        <Tooltip content="缩小">
          <Button size="small" icon={<ZoomOut size={14} />} aria-label="缩小" onClick={() => tools.zoomout()} />
        </Tooltip>
        <Tooltip content="适应画布">
          <Button size="small" icon={<Maximize size={14} />} aria-label="适应画布" onClick={() => tools.fitView()} />
        </Tooltip>
        <Tooltip content={showMinimap ? '隐藏小地图' : '显示小地图'}>
          <Button
            size="small"
            type={showMinimap ? 'primary' : 'tertiary'}
            icon={<MapIcon size={14} />}
            aria-label="小地图"
            aria-pressed={showMinimap}
            onClick={() => setShowMinimap((v) => !v)}
          />
        </Tooltip>
      </div>
      {showMinimap && (
        <div className="oc-fg-minimap" data-testid="oc-fg-minimap">
          <MinimapRender
            service={minimap}
            panelStyles={{}}
            containerStyles={{
              position: 'absolute',
              right: 12,
              bottom: 12,
              width: 160,
              height: 100,
              zIndex: 21,
            }}
            inactiveStyle={{ opacity: 1, scale: 1, translateX: 0, translateY: 0 }}
          />
        </div>
      )}
    </>
  );
}
