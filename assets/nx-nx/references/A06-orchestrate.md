# A06 · 工作流编排（orchestrate）

> 目标：把「先跑脚本、再跑一段浏览器自动化、再跑脚本」串成一条命令。
> 画布参考 coze 工作流编辑器的三栏形态（资源面板 / 画布 / 节点配置），
> 但执行语义刻意保持最简单：**单链**，一条命令从头跑到尾。

## 0. 什么时候用

| 场景 | 命令 |
| --- | --- |
| 看有哪些编排（用户编排 + 内置案例） | `nx-nx orchestrate list [--q 词] [--cursor 游标] [--limit N]` |
| 看有哪些节点资源 | `nx-nx orchestrate resources` |
| 看流程原文 | `nx-nx orchestrate show --name <名>` |
| 只校验结构与链路 | `nx-nx orchestrate validate --name <名>` |
| 新建 / 覆盖保存 | `nx-nx orchestrate save --name <名> --file flow.json`（或 `--text '<JSON>'`） |
| 运行 | `nx-nx orchestrate run --name <名>` |
| 删除（进回收箱，可撤销） | `nx-nx orchestrate remove --name <名>` |
| 从回收箱恢复 | `nx-nx orchestrate restore --trash <id>`（或 `--name <名>` 取最近一条） |

面板「编排」页 = 同一份数据的画布：左侧编排列表 + 资源面板，中间画布，右侧节点配置。
四栏合成一块工作台，栏与栏之间是可拖的 1px 分隔线：拖动改列宽（双击/Home 复位，
键盘 ←/→ 微调），宽度按页面记在浏览器 localStorage，窄屏自动上下堆叠。

## 1. 节点 = 资源引用

| 节点类型 | 资源来自 | 配置 |
| --- | --- | --- |
| `script` | `assets/scripts/*.mjs`（`kind: long`，不含 `.shared` 面板与 `.short` 沙箱片段） | `script`（名字）、`args[]`（逐个 token，不经 shell）、`panel`（可选共享面板） |
| `browser` | `assets/browser/workflows/*.yaml\|json` | `workflow`（名字）、`vars`（覆盖该工作流 vars）、`headless`（可选，覆盖有头/无头） |

**资源不复制进编排**：脚本或工作流改了，编排下次运行自动用新版。
编排文件里只有「用哪个资源 + 放在画布哪里 + 参数」。

## 1.5 内置业务案例（数据，不是模块）

随包分发一组**业务案例**：`assets/orchestrate/cases/<name>.json`，就是普通的编排 JSON，
没有专属模块代码。目前有 `rivexport`（脚本构建 `.rev` → 浏览器上传/转换/下载 `.riv` →
脚本校验产物，见 A07）。

- `orchestrate list` 把它们列在用户编排之后并标 `[内置案例]`；面板里带「内置案例」标签。
- `show` / `validate` / `run` 按名字查找：用户目录 `$NX_NX_HOME/orchestrations/<name>.json`
  优先，找不到再回退到内置案例。
- 同名 `save` 会写入用户目录（生成你的副本，内置案例仍只读）；删除用户副本后又回退到内置。
- 内置案例本身不可 `remove`（报「内置案例不可删除」）。

## 1.6 流程变量与内置变量

编排可带流程级 `vars`，节点里的脚本参数与浏览器 `vars` 都用 `{{name}}` 插值：

```json
{
  "vars": {
    "outDir": "{{cwd}}/output",
    "revFile": "{{outDir}}/{{project}}.rev",
    "revName": "{{project}}.rev",
    "email": "$ENV:RIVEXPORT_EMAIL"
  },
  "nodes": [
    { "id": "n1", "type": "script", "config": { "script": "rivexport-build",
      "args": ["--project={{cwd}}", "--out-dir={{outDir}}"] } },
    { "id": "n2", "type": "browser", "config": { "workflow": "rivexport-dispatch",
      "vars": { "revFile": "{{revFile}}", "revName": "{{revName}}" } } }
  ]
}
```

- 内置变量：`cwd`（本次运行的当前目录，正斜杠）、`project`（cwd 的目录名）。
- `vars` 按声明顺序展开：后面的项可以引用前面的项（`revFile` 引用 `outDir`）。
- 因此同一份编排在任意目录都能跑；`{{cwd}}` 在 `orchestrate run` 的 cwd 上解析。
- 某个变量的值恰好写成 `$ENV:NAME` 时，运行期取进程环境变量（未设置 → 空串）。
  内置案例用它引用账号之类的个人信息，避免把值写进随包分发的数据。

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
一个编排一个文件，方便备份、进 git、手改。内置业务案例在 `assets/orchestrate/cases/`。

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
4. 拖线：按住节点两侧圆点拖到另一个节点的圆点即可连线（从输入或输出端口起拖都行）。
   节点已连好时拖线不会报「已有出边」，而是把目标节点挪到源节点后面重排单链
   （例：`n1 → n2 → n3` 上把 n1 输出拖到 n3 输入，得到 `n1 → n3 → n2`）；
   也可以直接拖已有连线的任一端改接，拖到空白处松手则原线保留；
   点中连线后按 Delete 删除该边；
5. 「保存」后刷新不丢；「运行」会先保存再执行，节点卡上直接显示成功/失败与耗时，
   长输出贴在画布底部。

删除中间节点会自动把前后节点重接（A → X → B 变成 A → B），保持单链。

## 5. 设计取舍

- **单链而不是 DAG**：执行器是一条命令一次子进程，DAG 会立刻逼出调度器、并发、
  变量作用域一整套东西；真实需求里「分支」几乎都能写进脚本。
- **资源引用而不是内联**：编排是「编排」，不该把 YAML 步骤再抄一遍；
  引用让资源成为唯一真相源（与 coze 的「插件/工作流作为节点」同一个思路）。
- 存储用独立 JSON 文件而不是通用 store：编排是用户资产，冲突粒度应该是单条。
