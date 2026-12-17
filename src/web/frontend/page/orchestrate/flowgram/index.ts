// FlowGram 适配层：从 coze-studio 的 `@flowgram-adapter/free-layout-editor`
// （coze-src/flowgram-adapter/free-layout-editor/index.ts）适配到 FlowGram 1.0.16。
//
// coze 原来锁 0.1.28 的一长串子包（core / document / form / renderer / ...），
// 1.0.16 已把这些收拢进 `@flowgram.ai/free-layout-editor` 与 `@flowgram.ai/editor`，
// 这里只保留本工作台实际用到的出口，避免前端到处散落包名。
import 'reflect-metadata';

export {
  FreeLayoutEditor,
  FreeLayoutEditorProvider,
  WorkflowNodeRenderer,
  WorkflowPortRender,
  useClientContext,
  useNodeRender,
  usePlaygroundTools,
  useCurrentEntity,
  useService,
  usePlayground,
  PositionData,
  TransformData,
  FlowNodeRenderData,
  SelectionService,
  WorkflowContentChangeType,
  type WorkflowJSON,
  type WorkflowNodeJSON,
  type WorkflowNodeRegistry,
  type WorkflowNodeRenderProps,
  type WorkflowNodeEntity,
  type WorkflowPortEntity,
  type WorkflowLineEntity,
  type WorkflowContentChangeEvent,
  type FreeLayoutPluginContext,
  type PlaygroundTools,
} from '@flowgram.ai/free-layout-editor';

export {
  FlowMinimapService,
  MinimapRender,
  createMinimapPlugin,
} from '@flowgram.ai/minimap-plugin';

export { createFreeSnapPlugin } from '@flowgram.ai/free-snap-plugin';
