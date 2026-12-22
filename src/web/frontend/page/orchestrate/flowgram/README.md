# FlowGram 适配层

这里是把 coze-studio 图工作台底座（见 `../coze-src/` 的字节级复制）适配到本仓的落地代码，
与 `coze-src/` 的「原样复制、不编译」不同，本目录参与构建。

| 文件 | 复制来源（coze-studio frontend/） | 本地适配 |
| --- | --- | --- |
| `index.ts` | `packages/common/flowgram-adapter/free-layout-editor/src/index.ts` | 收拢 FlowGram 1.0.16 实际出口（不再逐个引 0.1.28 子包），补 minimap / snap 插件出口 |
| `registries.ts` | `packages/workflow/playground/src/node-registries/{start,end}/node-registry.ts` | 只注册本仓 script / browser 两类节点，`defaultPorts` 沿用 coze 的 `[{type:'input'},{type:'output'}]` |
| `node-render.tsx` | `packages/workflow/playground/src/components/node-render/node-render-new/*` + `custom-port/index.tsx` | 节点卡读 `CanvasViewContext` 的 nx-nx flow，不再依赖 coze 表单/全局状态；端口用 FlowGram 1.0.16 的 `WorkflowPortRender` |
| `toolbar.tsx` | `packages/workflow/playground/src/components/toolbar/components/{container,tools,zoom,minimap}.tsx` | coze-design → Semi UI + lucide 图标；缩放调 `usePlaygroundTools`，小地图用 `MinimapRender` |
| `canvas.tsx` | `packages/workflow/render/src/workflow-render-provider.tsx` + playground container 的装配思路 | `FreeLayoutEditor` 直接作为底座；flow prop ↔ FlowGram 文档双向同步；双向端口拖线与拖线改接走 `core/orchestrate/graph.ts` 的 `relinkError` / `relinkEdge`（单链重排）；`canDeleteLine` 防止拖线落空误删；事件驱动增删边/节点/移动 |

适配后保留的交互：缩放 / 平移 / 小地图（minimap-plugin）、网格吸附（free-snap-plugin，12px）、
双向端口拖线（输出→输入、输入→输出均可）、拖已有连线改接、Delete 删节点与边、
节点拖动落点回写 flow 坐标、外部整理布局与加节点同步进画布。
空画布与有节点时分别显示操作提示；拖线校验提示浮在画布卡右上角，不顶动画布。
框架调研与取舍见 `plan/2026-12-22-画布拖线框架调研.md`。
