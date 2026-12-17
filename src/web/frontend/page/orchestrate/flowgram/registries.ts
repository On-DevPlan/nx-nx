// 节点注册表：从 coze-studio 的 node-registries/{start,end}/node-registry.ts
// （coze-src/workflow/playground/node-registries/...）适配而来。
//
// coze 按业务节点类型注册几十种节点；nx-nx 的编排节点只有 script / browser 两种，
// 都是「一进一出」的单链节点——端口配置沿用 coze 的 defaultPorts 写法，
// 但两端都开 input + output，连线的合法性由 core/orchestrate/graph.ts 判定。
import type { WorkflowNodeRegistry } from './index.js';

export const ORCH_NODE_REGISTRIES: WorkflowNodeRegistry[] = [
  {
    type: 'script',
    meta: {
      defaultPorts: [{ type: 'input' }, { type: 'output' }],
    },
  },
  {
    type: 'browser',
    meta: {
      defaultPorts: [{ type: 'input' }, { type: 'output' }],
    },
  },
];
