// 节点卡渲染时需要的「展示态」：由画布父组件按当前 flow / 运行结果注入。
// FlowGram 的节点渲染走 portal，但仍在同一棵 React 树下，context 可以直达。
import { createContext } from 'react';
import type { Orchestration } from '../../../../../core/orchestrate/schema.js';
import type { NodeRun } from '../shared.js';

export interface CanvasViewState {
  flow: Orchestration;
  order: string[];
  runById: Map<string, NodeRun>;
}

export const CanvasViewContext = createContext<CanvasViewState | null>(null);
