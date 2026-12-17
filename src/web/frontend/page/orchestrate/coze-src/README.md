# coze-studio 图工作台底座（字节级复制源）

来源仓库：`D:\a_other\nxkvrepo\coze-studio`（frontend/），commit `fefb05ff`。
这里的文件按原路径结构**原样复制**（含 Apache-2.0 文件头），不参与编译与 lint；
适配后的代码在上一级 `flowgram/` 与 `orchestrate/*.tsx`。

| 本目录路径 | coze-studio 原路径 |
| --- | --- |
| `flowgram-adapter/common/index.ts` | `frontend/packages/common/flowgram-adapter/common/src/index.ts` |
| `flowgram-adapter/free-layout-editor/*` | `frontend/packages/common/flowgram-adapter/free-layout-editor/src/*` |
| `workflow/render/workflow-render-provider.tsx` | `frontend/packages/workflow/render/src/workflow-render-provider.tsx` |
| `workflow/render/workflow-loader.tsx` | `frontend/packages/workflow/render/src/workflow-loader.tsx` |
| `workflow/render/workflow-render-contribution.ts` | `frontend/packages/workflow/render/src/workflow-render-contribution.ts` |
| `workflow/playground/components/custom-port/index.tsx` | `frontend/packages/workflow/playground/src/components/custom-port/index.tsx` |
| `workflow/playground/components/line-add-button/*` | `frontend/packages/workflow/playground/src/components/line-add-button/*` |
| `workflow/playground/components/node-render/*` | `frontend/packages/workflow/playground/src/components/node-render/*` |
| `workflow/playground/components/node-side-sheet/index.tsx` | `frontend/packages/workflow/playground/src/components/node-side-sheet/index.tsx` |
| `workflow/playground/components/toolbar/components/*` | `frontend/packages/workflow/playground/src/components/toolbar/components/*` |
| `workflow/playground/components/node-panel/*` | `frontend/packages/workflow/playground/src/components/node-panel/*` |
| `workflow/playground/node-registries/{start,end}/node-registry.ts` | `frontend/packages/workflow/playground/src/node-registries/{start,end}/node-registry.ts` |

适配要点见 `../flowgram/` 各文件头部注释与本文件末尾表。
