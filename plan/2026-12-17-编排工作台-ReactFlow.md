# 2026-12-17 · 编排工作台：参照 coze，换掉手写画布

## 问题

「编排的图模块使用和 coze 相同的组件了吗？现在对脚本和浏览器自动化的编排还是感觉有些潦草，
多导入开源的工作台。」

结论：**之前没有**。上一版画布是手写 SVG（节点 div + 一条贝塞尔 + 鼠标拖动），
coze-studio 用的是另一套东西；这一轮把画布底座换成开源节点图组件 React Flow，
并把工作台缺的几块（端口连线、选择/删除、缩放平移、小地图、资源筛选、流程变量、运行结果带）补齐。

## coze-studio 到底用了什么（本机参考仓 `D:\a_other\nxkvrepo\coze-studio`）

| 层 | coze 的选择 | 证据 |
| --- | --- | --- |
| 画布引擎 | **FlowGram**（字节开源）`@flowgram.ai/free-layout-editor` 0.1.28 | `frontend/packages/common/flowgram-adapter/free-layout-editor/package.json` |
| 画布封装 | 自有 adapter：`@flowgram-adapter/free-layout-editor`，把插件（连线 / 小地图 / 吸附 / 历史 / 变量）装配起来 | 同上 dependencies 一长串 `@flowgram.ai/*-plugin` |
| UI 组件库 | **Semi UI**（`@douyinfe/semi-ui` ~2.72.3）+ `@coze-arch/coze-design` | `frontend/packages/workflow/playground/package.json` |
| 工作台结构 | `workflow/playground`（页面）＋ `workflow/nodes`（节点注册表）＋ `workflow/base`（数据）＋ `workflow/history`（撤销） | `frontend/packages/workflow/*` |

所以「和 coze 相同的组件」意味着 FlowGram + Semi UI。nx-nx 两个都没用：
antd 6 + 手写 SVG。

## 为什么没有直接搬 FlowGram

1. **运行时太重**：FlowGram 的 free-layout 编辑器依赖 `inversify` + `reflect-metadata`
   的 DI 容器和一整套插件；为了让 2 种节点（script / browser）的单链画布跑起来，
   要把 DI、节点渲染器、表单模型一起搬进 nx-nx 的面板。
2. **React 版本错位**：coze 锁的是 React 18（`~18.2.0`），本仓是 React 19。
   能跑不代表值得赌。
3. **语义不匹配**：FlowGram 是 DAG 工作流底座，本仓执行器刻意只做单链
   （见 `src/core/orchestrate/schema.ts` 顶部注释）。要分支就写脚本，不上调度器。

选 **React Flow（`@xyflow/react` 12.12.1，MIT）**：
它就是这个生态里的开源节点图标准件，React 19 可用，只提供「图 + 交互」，
执行语义仍归本仓。版本固定在 lockfile（受 24h 供应链策略约束，12.12.1 已发布一个多月）。

## 这一轮导入了什么

- **画布底座换成 React Flow**（`page/orchestrate/canvas.tsx`）：
  缩放 / 平移 / 小地图 / Controls / 背景网格 / 吸附 / 框选 / 从端口拖线 / 选中后 Delete。
- **四个端口按相对位置自动选边**：上下叠放走「底 → 顶」，左右并排走「右 → 左」，
  连线不会绕出去再绕回来（上一版竖直排列时正是这么绕的）。
- **编辑规则下沉到 core**（`src/core/orchestrate/graph.ts`）：连边 / 删边 / 删节点（A→X→B 接回 A→B）/
  移动夹紧 / 加节点自动接链尾 / 整理布局。画布与单测共用同一份单链约束，
  非法连接（重复、多条出入边、自连、成环）把原因交回画布用 Alert 显示。
- **资源面板**：加搜索框（名称 / 描述），脚本与浏览器两组照旧。
- **流程变量编辑器**（`vars-panel.tsx`）：键值行，值支持 `{{其他变量}}`，
  内置 `cwd / project` 只读提示；之前只能改 JSON。
- **运行结果带**（`run-panel.tsx`）：画布下方一行一个节点（状态 / 耗时 / stdout，失败默认展开），
  节点卡上只留状态点；替换上一版糊在画布底部的 `<pre>`。
- **整理布局按钮**：按链顺序竖直排开，乱拖之后一键归位。

## 刻意没做的

- 不引入 DAG / 分支 / 并行：执行器仍是一条命令一个子进程，单链是硬约束。
- 不做撤销栈（FlowGram 有 history 插件）；本轮先把「能连、能删、能看清、能重排」做扎实，
  撤销需要把 patchFlow 改成可回放的命令流，留待单独一轮。
- 没有搬到 Semi UI：面板统一 antd 6，混两套组件库的代价比收益大。

## 验证

- `pnpm test` 全绿：lint / typecheck / build / smoke / unit（299）/ spike（29）。
  新增 `tests/unit/orchestrate.test.mjs` 三条：连边约束、删点接链/移动/加节点、整理布局。
- `pnpm test:e2e` 8/8：新增「删边 → 拖端口重连 → 重复连线被拒 → 资源筛选 →
  变量改名并保存 → 刷新后仍在 → Delete 删节点」一条真实浏览器用例。
- 本机 Chrome 实测（1600×1000）：内置案例 rivexport 3 节点 2 连线；
  删边后 3 节点 1 连线；拖 n1 底部端口到 n2 顶部端口重连成功，链路 `n1 → n2 → n3`；
  重复连接弹出「连线已存在」；删 n2 后链路自动接成 `n1 → n3`；
  `sync-nx-skills --dry` 跑完结果带显示「✔ 运行完成 · 1 个节点 · 78ms」。
