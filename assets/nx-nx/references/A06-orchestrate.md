# A06 · 工作流编排（orchestrate）

> 目标：把「先跑脚本、再跑一段浏览器自动化、再跑脚本」串成一条命令。
> 画布参考 coze 工作流编辑器的三栏形态（资源面板 / 画布 / 节点配置），
> 但执行语义刻意保持最简单：**单链**，一条命令从头跑到尾。

## 0. 什么时候用

| 场景 | 命令 |
| --- | --- |
| 看有哪些编排 | `nx-nx orchestrate list` |
| 看有哪些节点资源 | `nx-nx orchestrate resources` |
| 看流程原文 | `nx-nx orchestrate show --name <名>` |
| 只校验结构与链路 | `nx-nx orchestrate validate --name <名>` |
| 新建 / 覆盖保存 | `nx-nx orchestrate save --name <名> --file flow.json`（或 `--text '<JSON>'`） |
| 运行 | `nx-nx orchestrate run --name <名>` |
| 删除 | `nx-nx orchestrate remove --name <名>` |

面板「编排」页 = 同一份数据的画布：左侧编排列表 + 资源面板，中间画布，右侧节点配置。

## 1. 节点 = 资源引用

| 节点类型 | 资源来自 | 配置 |
| --- | --- | --- |
| `script` | `assets/scripts/*.mjs`（`kind: long`，不含 `.shared` 面板与 `.short` 沙箱片段） | `script`（名字）、`args[]`（逐个 token，不经 shell）、`panel`（可选共享面板） |
| `browser` | `assets/browser/workflows/*.yaml\|json` | `workflow`（名字）、`vars`（覆盖该工作流 vars）、`headless`（可选，覆盖有头/无头） |

**资源不复制进编排**：脚本或工作流改了，编排下次运行自动用新版。
编排文件里只有「用哪个资源 + 放在画布哪里 + 参数」。

## 2. 数据结构

```json
{
  "version": 1,
  "name": "nightly",
  "description": "每晚同步 skill 后跑一遍导出",
  "nodes": [
    {
      "id": "n1",
      "type": "script",
      "title": "同步 skill",
      "x": 40, "y": 28,
      "config": { "script": "sync-nx-skills", "args": ["--root", "D:/proj", "--dry"] }
    },
    {
      "id": "n2",
      "type": "browser",
      "title": "上传 .rev",
      "x": 40, "y": 144,
      "config": { "workflow": "rivexport-convert", "vars": { "email": "me@example.com" } }
    }
  ],
  "edges": [{ "from": "n1", "to": "n2" }]
}
```

- `x` / `y` 只是画布坐标，**不参与**执行顺序；顺序由 `edges` 决定。
- 单链约束：每个节点最多一条入边、一条出边，无环，所有节点都要在主链上
  （空编排允许——新建后还没加节点）。违反时 `validate` / `save` 直接报错。
- 需要分支 / 并行：写进脚本里。画布不假装支持 DAG。

编排存放在数据目录：`$NX_NX_HOME/orchestrations/<name>.json`（默认 `~/.nx-nx/`）。
一个编排一个文件，方便备份、进 git、手改。

## 3. 执行语义

- 按链顺序逐个执行；**任一节点失败即中止**，后面的节点不跑。
- `script` 节点：在子进程里跑脚本，非 0 退出码算失败；stdout/stderr 截断后带回。
- `browser` 节点：复用 `browser` 模块的执行器（同一份 YAML/JSON 契约），
  因此 `headless` 的优先级与 `nx-nx browser run` 完全一致
  （节点显式 > `NX_NX_BROWSER_HEADLESS` > 工作流自身 > 无头）。
- 报告按节点给出状态、耗时与输出；CLI 失败退出码为 1，`--json` 给结构化结果。

## 4. 面板怎么用

1. 左栏「编排」里输入名字点「新建」；
2. 中栏「资源」里点资源右侧的 `+`，分别加成脚本节点 / 浏览器节点；
   新节点自动接在链尾（第一个节点之前不需要连线）；
3. 点节点在右栏改标题、脚本参数 / 变量覆盖 / 运行模式；节点卡头可拖动；
4. 「保存」后刷新不丢；「运行」会先保存再执行，节点卡上直接显示成功/失败与耗时，
   长输出贴在画布底部。

删除中间节点会自动把前后节点重接（A → X → B 变成 A → B），保持单链。

## 5. 设计取舍

- **单链而不是 DAG**：执行器是一条命令一次子进程，DAG 会立刻逼出调度器、并发、
  变量作用域一整套东西；真实需求里「分支」几乎都能写进脚本。
- **资源引用而不是内联**：编排是「编排」，不该把 YAML 步骤再抄一遍；
  引用让资源成为唯一真相源（与 coze 的「插件/工作流作为节点」同一个思路）。
- 存储用独立 JSON 文件而不是通用 store：编排是用户资产，冲突粒度应该是单条。
