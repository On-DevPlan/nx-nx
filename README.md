# nx-nx — nx-xx 项目生成器

**通用项目模板生成管理器**：输入两个字母，生成一个开箱可用的 CLI + Web 面板项目。

`server-cli-web` 骨架（serve 驱动 CLI 与 Web 面板、CLI 与 API 同源、编译期类型安全、带发版流水线）
是它的第一个模板，**不是唯一模板**——任何满足模板契约的目录都能被
list / describe / preview / create 四条路径一致地处理。

## 快速开始

```bash
pnpm install && pnpm start        # 起面板（可视化创建）
# 或纯 CLI：
node bin/nx-nx.mjs template list
node bin/nx-nx.mjs template describe server-cli-web
node bin/nx-nx.mjs template create server-cli-web --letters zz --dir ../nx-zz
node bin/nx-nx.mjs template create server-cli-web --letters zz --dir ../nx-zz-api --no-web   # 只要 server + CLI
cd ../nx-zz && pnpm install && pnpm start
```

## 已有模板

| 模板 | 作用 |
| --- | --- |
| `server-cli-web` | serve 驱动的 CLI + Web 面板骨架（TS）：CLI 与 API 同源、编译期类型安全、带发版流水线；`--no-web` 可只生成 server + CLI |
| `mono-gf` | GoFrame + React + nginx + PostgreSQL 的全栈 mono-repo 骨架 |
| `std-a-lang` | `a_{语言}` 命名空间骨架（sdk / proj / res / doc 四象限），可一次铺多个语言 |
| `js-controller` | 给已有项目补的本地启动编排：`node main.js` 起 mvn server → JS 探活 → 跑 client → 一轮一目录归档；产物落在 `<项目>/.tool/js-controller`，零依赖 |

`js-controller` 是「工具层」，不是完整项目骨架——它专门兜住企业内网里 agent
进程管理能力不可用的场景。它只有一个顶层目录 `.tool/js-controller`，属于 overlay
模板：**直接在现有项目根生成**，不要求空目录，也不会动项目里别的文件。

```bash
cd ../my-app
nx-nx template create js-controller
cd .tool/js-controller && node scripts/init.js && node main.js --list && node main.js
```

若 `.tool/js-controller` 已存在同名文件，生成器会整体拒绝而不是覆盖；更新请先删掉该子目录。

## 命令

| 命令 | 说明 |
| --- | --- |
| `nx-nx serve [--port N] [--no-open]` | 启动可视化创建面板（端口被占时自动处理，见下） |
| `nx-nx template list [--json]` | 列出全部模板（坏模板列出错误而不中断） |
| `nx-nx template describe <id>` | 查看模板说明与全部可选项 |
| `nx-nx template preview <id> [--选项 值...]` | 预览将生成的文件清单（不写盘） |
| `nx-nx template create <id> [--选项 值...] [--dir <path>]` | 生成项目（必填项因模板而异，见 `template describe <id>`） |
| `nx-nx template ports` | 探测本机空闲端口 |
| `nx-nx template check-dir --dir <path>` | 检查目标目录是否可用 |
| `nx-nx routes [--json]` | CLI ↔ HTTP 路由对照表 |
| `nx-nx script list [--q 关键字] [--cursor 游标] [--limit N]` | 列出随包分发的内置脚本与用法（支持筛选与游标分页） |
| `nx-nx script aliases` | 列出脚本里可直接调用的内置全局函数（别名模块） |
| `nx-nx script read <脚本名>` | 读取脚本源码 |
| `nx-nx script save <脚本名> --content <全文>` | 保存脚本源码（先写临时文件再改名） |
| `nx-nx script create --name <名> [--description ...]` | 新建脚本并登记到 manifest |
| `nx-nx script delete <脚本名>` | 把脚本移入回收箱（`trash/scripts/`）并从 manifest 移除，可 `script restore` 撤销 |
| `nx-nx script restore [--trash <id>] [--name <名>]` | 从回收箱恢复脚本（按 id 或名字取最近一条；目标已存在时拒绝） |
| `nx-nx script run <脚本名\|路径> [--参数 值...] [--panel <面板>]` | 跑内置脚本或任意 `.mjs` 脚本（可先装载共享面板，变量堆随结果返回） |
| `nx-nx js sandbox <名\|--code 片段> [--panel 面板] [--args a,b]` | 在沙箱（QuickJS 虚拟机）里跑短脚本：无 fs / 无网络，产出变量堆 |
| `nx-nx js runs [--limit N]` | 最近的短脚本运行台账 |
| `nx-nx browser [op] [--name <名>\|--file <路径>] [--set k=v] [--headed\|--headless]` | 浏览器自动化：list / show / validate / dry / run / login / comments（YAML 步骤流程编排，可切有头/无头） |
| `nx-nx browser comments <B站评论分享链接> [--out <目录>] [--session <会话>]` | 展开目标评论楼 → 逐页翻页 → 每页截屏留证；未登录时 `--headed` 扫码一次，后续复用登录态 |
| `nx-nx orchestrate [op] [--name <名>] [--text <JSON>\|--file <路径>]` | 工作流编排：list / resources / show / validate / save / remove / restore / run（脚本 + 浏览器节点连成单链；含内置业务案例 `rivexport`；删除进回收箱可恢复） |

所有命令支持 `--json`（机器可读）与 `--store <path>`（覆盖存储路径）。

### 记不住命令时：三级 help

```bash
nx-nx help                  # 有哪些模块、怎么往下钻（同 nx-nx --help）
nx-nx help template         # 该模块的命令签名（同 nx-nx template --help）
nx-nx help template create  # 单条命令的参数/选项表（同 nx-nx template create --help）
nx-nx help --all            # 全表，供 grep 或一次性浏览
```

`help` 与 `--help` 同义；`<模块> --help` / `<命令> --help` 与上面对应两层等价。
**`server-cli-web` 模板生成的 CLI 走同一套**——`{{name}} help`、`{{name}} help home`、
`{{name}} greet --help` 都能用，加 action 时只写声明，帮助自动跟上。

三层全部由 action 声明派生，命令增删后帮助自动跟上，不存在需要同步的文档。

列表层只给签名（`nx-nx template create <id> [选项]`），必填 flag 直接进签名
（`nx-nx script create --name <name>`）——完整 usage 带 hint，一条 `script create`
就能把整张表撑到 150 列。参数说明只在第三层展开一次。

### 记不住参数时：`--wizard`

```bash
nx-nx template create --wizard          # 等价写法：nx-nx wizard template create
```

解析已给的参数 → **只问必填且没给的** → 回看/修改 → 确认 → 打印可复跑命令 → 执行。
问题来源是命令自己的入参声明，所以加一条命令不用另写引导代码；
`template create` 连模板选项都现取（`letters` 这类必填项会被问到）。

- 非交互环境（管道 / CI）**不提问**，只报缺哪些参数——agent 不会被挂死；
- 与 `--json` 互斥（向导要终端，结构化输出请直接传参）；
- 确认页可选「只看命令」，打印出来不执行。

## 内置脚本（别名模块）

一次性小脚本不值得单开一个项目——写段 `.mjs` 就能跑，**内置全局函数直接可用**：

```bash
nx-nx script list                     # 内置脚本清单
nx-nx script aliases                  # 内置全局函数清单
nx-nx script run sync-nx-skills --root D:\code\a_js\proj
```

**Web 面板的「脚本」页**与这些命令同源：左侧选脚本（按「长脚本 / 短脚本 / 共享面板」分区），
中间 CodeMirror 编辑源码（Ctrl/Cmd+S 保存），右侧看输出（ANSI 着色 · 虚拟滚动）、
变量堆、内置函数与运行台账；运行前自动保存当前编辑内容。`nx-nx serve` 后进左侧「脚本」。

**边界**：`script list / read / save / create / delete` 只管全局脚本模块（`assets/scripts/`）。

### 长脚本与短脚本（两条执行通道）

同一份 assets/scripts/ 目录，按后缀分流，谁走哪条路一眼可辨：

| 角色 | 后缀 | 在哪跑 | 能用什么 |
|---|---|---|---|
| 长脚本 | `*.mjs` | Node 子进程 | fs / 网络 / 面板里的 async 函数 |
| 短脚本 | `*.short.mjs` | **沙箱**（QuickJS wasm） | 只有 `log / args / set / heap / panel / use / call`，无 fs、无网络，有超时与内存上限 |
| 共享面板 | `*.shared.mjs` | 不作入口 | 只声明：常量、函数、隐藏 `__tests`；被长脚本自动装载，或被沙箱注入 |

```bash
# 沙箱跑短脚本：装 demo.shared 面板，传参数
nx-nx js sandbox demo-batch --panel demo.shared --args '[3]'

# 直接跑一段片段（验算、转换、试逻辑），不用建文件
nx-nx js sandbox --code 'set("sum", [1,2,3].reduce((a,b)=>a+b,0))'

# 每次运行都记台账：时间 / 耗时 / 产出键 / 错误
nx-nx js runs --limit 10
```

沙箱里的变量堆以 JSON 返回：能序列化的给值，Map / Set / 函数只报类型
（不泄露地址与句柄）。沙箱用 [quickjs-emscripten](https://github.com/justjake/quickjs-emscripten)
实现——真虚拟机，不是 `node:vm` 那种可逃逸的隔离。

脚本里能直接用的内置全局函数（裸名调用，完整清单见 `nx-nx script aliases`）：

| 组 | 函数 |
| --- | --- |
| 文件 | `readText` `writeText` `readJson` `writeJson` `exists` `isDir` `isFile` `mkdirp` `removePath` `copyTree` `listDir` `listEntries` `walk` `findFiles` |
| 进程 | `run(cmd, args)` `sh(cmdLine)` `which(bin)` |
| 系统 | `homeDir` `tmpDir` `cwd` `absPath` `env` `setEnv` `sleep` `now` `parseArgs` |
| 输出 | `log` `ok` `warn` `fail` `heading` `table` |

内置脚本还有 `rivexport-build`（把 rive 项目构建成 `.rev`）与 `rivexport-check`（校验
`output/` 里的 `.rev` + `.riv`），它们是编排案例 `rivexport` 的脚本节点。

内置脚本 `sync-nx-skills`：把一批 nx 项目的随包 skill 强制覆盖安装到本机 skill 目录
（模板固定 → skill 文档改完，一条命令全量刷新）。**自己装，不借各项目的 bin**——
规则是确定的，直接按规则做：源 `<项目>/assets/<skill>/` → 目标 `<安装目录>/<skill>/`，
目标目录先删后拷（强制覆盖），`hooks.json` 与 `install/` 这类安装期资产不随安装走，
文本里的 `{{PROJECT_ROOT}}` / `{{NX_NX_ROOT}}` 渲染成项目根全路径。整个脚本是纯文件
操作，不起额外子进程。

### 解耦是怎么做到的

```
assets/scripts/
├─ aliases.mjs        内置全局函数（别名模块）——只用 node: 内置，零项目依赖
├─ lib/               文件 / 进程 / 系统 / 输出 四组原语
├─ _runner.mjs        解释器入口：注入全局函数 → 导入脚本
├─ manifest.json      脚本清单
└─ <name>.mjs         具体脚本
```

- 别名模块**不 import 任何 nx-nx 源码** → 整个目录可整体搬到别的项目；
- 脚本只许用「内置全局函数 + node: 内置」，不许再 import 内部模块 → 脚本与项目
  之间只有这一份契约，改项目不会连带改脚本；
- 脚本跑在**自己的子进程**里：全局副作用与崩溃都被关在那个进程里。

## 写一个新模板

```
templates/<模板id>/
├─ template.json   元数据：id / name / namePrefix / options[] / nextSteps[]
├─ hooks.mjs       （可选）动态选项 / 生成前后钩子
├─ README.md       （可选）describe 面板会展示
└─ files/          模板文件树，路径与文本内容可用 {{var}}
```

### template.json

```json
{
  "id": "my-template",
  "name": "人类可读名",
  "description": "一句话",
  "namePrefix": "nx-",
  "options": [
    { "name": "letters", "type": "letters", "required": true, "label": "项目字母" },
    { "name": "scheme", "type": "enum", "values": ["a", "b"], "default": "a" }
  ],
  "nextSteps": ["cd {{name}} && pnpm install"]
}
```

选项类型：`string` / `number` / `boolean` / `enum` / `letters`。
`letters` 是 nx 家族约定（1~5 位小写字母），自动派生 `{{name}}` / `{{title}}` / `{{envPrefix}}`。

### hooks.mjs

默认导出 `{ options?, beforeGenerate?, skipFiles?, afterGenerate? }`，皆可选、可 async：

- `options(ctx)` → 追加/覆盖选项定义（值域依赖运行环境时用，如探测空闲端口）
- `beforeGenerate(vars, ctx)` → 返回 vars 补丁（生成前补默认值）
- `skipFiles(vars, ctx)` → 返回要**整棵跳过**的模板相对路径（如 `src/web`），按「等于该项或落在其目录下」匹配。
  预览与生成共用这份清单，所以 `--dry-run` 看到的文件就是最终产物
- `afterGenerate(targetDir, vars, ctx)` → 产出二进制产物（如 logo；返回 `{note}` 展示）

`ctx` 提供 `probePort(port)` / `probePorts({start, count})`。

布尔选项在 CLI 上支持 `--web=false` 与 `--no-web` 两种写法（后者由 `collectOptions` 归一到前者）。

### 变量

占位符 `{{var}}` 出现在文件**路径**与**文本内容**两处；二进制文件按字节原样复制。
GitHub Actions 的 `${{ ... }}` 语法不会被误替换（`[\w-]+` 不匹配空格与点号，有测试钉住）。

文本内容还支持**条件块**（路径不支持，路径请用 `skipFiles`）：

```
{{#if web}}这段只在 web 为真时出现{{/if}}
{{#unless web}}这段只在 web 为假时出现{{/unless}}
```

条件块可嵌套、必须成对；引用了未声明的变量会直接报错（而不是静默当作「假」）。
`skipFiles` 负责「整棵文件不要」，条件块负责「文件里某几行改口」——两者配合，
一个模板就能带多种形态的产物。

## 面板（serve）

三栏：左选模板 → 中按 option schema 自动生成表单 → 右 logo 实时预览 + 文件树预览。
模板加一个选项，面板自动多一个控件——面板不写死任何模板字段。

端口被占时不报错，直接按「上面跑的是谁」分两种情况处理：

- 上面已经是本项目的面板 → 不重复启动，直接打开浏览器指向它；
- 上面是别的服务（或探测不出来）→ 顺延到下一个空闲端口，起自己的面板。

两种情况都会打开浏览器。想关掉自动开浏览器：`NX_SERVE_NO_OPEN=1`（所有 nx-xx 项目
共用的同一个环境变量）或 `--no-open`（只影响这一次）。

`pnpm dev` 也走同一套口径：后端端口被自己的面板占着就复用（不再起第二个 serve），
被别的服务占着就顺延到下一个空闲端口——**vite 的代理目标会跟着后端实际监听的端口走**，
不会出现「dev 前端连到占用那个端口的别人」。两种情况都会把浏览器指到 dev 地址。

## 开发

```bash
pnpm test        # lint + build + smoke + unit
pnpm dev         # vite + serve 双进程
pnpm gen         # 重新生成 action 清单（改了 action 声明后跑）
```

### 分层（eslint 强制）

```
core/     零业务（paths / errors / templates / generate / store / git / terminal）
modules/  功能域：actions/<名>.ts 一条 action 一个文件 + service.ts 业务
runtime/  装配：cli / api / server / registry / spec
web/      React 壳（视图全部在这里，一个 .tsx 都不许留在 modules/ 下）
```

模块之间禁止互相依赖。**否定式 glob 在 eslint 9 里实测失效**（详见 eslint.config.js
注释），因此用「枚举 + 一致性测试」：新增模块必须登记 `eslint.config.js`，
`tests/unit/lint-enumeration.test.mjs` 会在漏登时直接红。

### 前后端彻底分离

**后端 `src/modules/` 下不允许出现 `.tsx`/`.jsx`**——视图全在 `src/web/frontend/page/<域>/`。
这条规矩破不得：视图一旦躺在后端目录里，就会顺手 `import '../../core/xxx'` 的**值**，
node: 内置模块被 Vite 打进浏览器包；反过来后端又会 import 前端组件，形成环。

守它的不是 lint（lint 只能拦住「引了 react」，拦不住「一个纯 tsx 文件」），而是
`tests/unit/layering.test.mjs` 的五条断言：后端无视图文件、后端不 import 前端、
前端不**值**导入后端、core 不依赖上层、前端注册表指向的文件真实存在。

### action 自动生成规范

**一条 action 一个文件**：`src/modules/<域>/actions/<名>.ts` 里同时写声明
（`id` / `cli` / `http` / `summary`）、契约（zod schema）与实现。
模块的 `index.ts` 只做装配，action 清单由脚本生成：

```bash
pnpm gen:actions     # 扫 src/modules/*/actions/*.ts → actions/_manifest.generated.ts
```

于是「加一条 action」= **新建一个文件 + 跑一次生成**，模块 `index.ts` 一行都不用改。
清单用 `as const` 保留字面量元组形状——注册表的编译期查重（重复 id / CLI 路径 / 路由）
依赖它，丢了就只剩运行时兜底。

改了声明忘了跑 `pnpm gen`？`tests/unit/gen-freshness.test.mjs` 会**现场重生成一遍再逐字比对**，
当场红。测试不写盘，差异只报告不污染工作区。

配套的还有 `tests/unit/registry-consistency.test.mjs`：action ↔ CLI ↔ HTTP ↔ 前端视图
四方一致（每条 action 都有 CLI、CLI 路径能被运行器解析回自己、路由唯一且无歧义、
视图调用的 `/api` 路径都有对应路由）。

### zod 的导入规范

- 值：`import { z } from 'zod'`
- 只要类型：`import type { z, ZodType } from 'zod'`
- 命名空间导入（`import * as z`）被 lint 禁止——拿不到类型推导

### logo 生成（模板自带 tools/logo-gen）

零依赖 JS（SVG 真实字体 + PNG 点阵 + ICO 容器），17 套撞色方案（7 套经典 + 10 套现代撞色）。
**点阵 PNG 只适合 1~3 个字母**——5 字母会明显像素化；SVG 无此限制。
不预置二进制 logo：每次生成实时产出，杜绝「图与项目名对不上」的漂移。

## 明确不做

- 不做 git init / gh repo create / npm 发布——生成器只落盘 + 给出下一步命令
- 不迁移存量 nx-xx 仓库
- 不做布局组件——共享 tokens 与原子类，布局随项目

## git 模块：企业级 git 工作流（交互式 + 直连）

把 `gitlike`（Go 版企业 git 编排工具）的设计整体迁到 TypeScript，并给它一套
**渐进式交互终端**：能推导的参数不问，只问需要人拍板的。

```bash
nx-nx git i              # 进入交互模式（真 TTY 下才有菜单；管道里降级为只读快照）
nx-nx git i prfeat       # 预选操作，直接从这一步开始
nx-nx git status         # 当前分支 / 进行中的操作 / 冲突 / 未提交改动
nx-nx git operations     # 全部操作 + 什么时候用 + 等价命令
nx-nx git prfeat --name login
nx-nx git abort --force  # 有冲突时必须显式 --force（见下）
```

### 交互模式：渐进式

`nx-nx git i` 进的是**菜单**，不是一份说明文字：

1. **选操作** —— 按分组折叠的搜索列表（日常 / 分支 / 冲突 / 迁移 / 历史），
   打字过滤，↑↓ 移动，**回车直接选中**；右侧详情写着「什么时候用」与等价命令。
2. **逐项补参数** —— 只问需要人拍板的：
   - 能从仓库现状推导出来的（当前分支、唯一可选项）**自动采用**，并告诉你采用了什么；
   - 选哪个分支 / 选哪些文件才真的问你（长列表走可搜索的多选）。
3. **确认** —— 展示「即将执行」与等价 CLI 命令；危险操作必须**原样敲出确认文字**
   （`cleanup-history` 要敲「我了解风险，确认清理」，`force-push` 要敲 `FORCE-PUSH`）。
4. **执行** —— spinner + 分步日志 + 结果。

两条入口跑的是**同一个实现**（`src/modules/git/ops/`），所以交互与直连不会跑偏。

### 十一个操作

| 操作 | 什么时候用 |
| --- | --- |
| `status` | 不确定该用哪个操作时，先看这里 |
| `prfeat` | 要开特性分支，但想让「开发分支」与「PR 分支」分开 |
| `cherry-pick` | 别的分支里有你要的提交，想单独拿一个过来 |
| `abort` | merge / rebase 冲突了，想回到操作之前的状态 |
| `resolve-conflicts` | 冲突文件不多，想批量选一边（ours / theirs） |
| `migrate-workspace` | 改动**还没提交**，想搬到别的分支继续写 |
| `migrate-with-memory` | 目标分支**已经有内容**，别让源分支覆盖掉它 |
| `extract-commits` | AI 提交了一串 commit，想抽到 feat 分支、让主分支历史保持干净 |
| `purge-files` | 仓库混进了 docx/mp4/exe 这类大文件，想从历史里彻底抹掉（**危险**） |
| `cleanup-history` | 抹掉历史内容但保留提交形状（**危险**） |
| `force-push` | 本地分支改名并覆盖远端同名分支（**危险**） |

三个「迁移」操作动的东西不同，别混：

- `migrate-workspace` 搬的是**工作区**：源分支的改动整体落到目标分支；
  目标分支已存在且分叉时，改动以「未提交」形态落地。
- `migrate-with-memory` 从 **merge-base**（共同祖先）建新分支 —— 目标分支已有的内容
  天然保留，再按目标分支的文件清单过滤暂存区，不覆盖它。
- `extract-commits` 搬的是**已提交的 commit**：抽到 `feat-<名字>` 保留原始历史，
  主分支 squash 成 1 个 commit（AI 提交一串时不污染主分支历史）。

### purge-files：把大文件从历史里抹掉

删掉工作区那一份 docx 没用——它还留在历史里（每个 commit 各存一份 blob），
仓库体积一直下不来。`purge-files` 把它从**创建点往后的整段历史**里删掉：

```bash
# 1) 只扫描：列出快照里匹配正则的文件与大小，历史一个字都不动
nx-nx git purge-files --pattern '\.(docx|mp4|exe)$'

# 2) 真删：选中文件后重写历史（危险操作，必须显式 --force）
nx-nx git purge-files --pattern '\.(docx|mp4|exe)$' --files 'demo.docx,clip.mp4' --force --push
```

交互式（`nx-nx git i` → 选「从历史里清除文件」）的流程是：
**填快照 commit（默认 HEAD）→ 填正则 → 看清单（文件 + 体积）→ 勾选要清除的文件
→ 三个开关 → 敲 `PURGE-HISTORY` 确认 → 执行**。

要点：

- **重写范围按「文件的创建点」算**，不是按 HEAD —— 文件是 10 个提交之前加进来的，
  只重写 HEAD 那一个提交等于没删。
- **改名链自动展开**：文件被改名过（`assets/sk-thesis/x.docx` → `assets/nx-sk/x.docx`）时，
  旧路径也会一起清掉——否则同一个 blob 还挂在老路径下，照样能下到。
- **默认连 tag 一起重写**（`--scope all`）：文件常常还挂在老 tag 的树里，
  只改当前分支的话，从 `raw/<tag>/<路径>` 照样能下到。`--scope branch` 只改当前分支。
- **提交标题 / 作者 / 时间不变**，只有 hash 会变；其它文件与提交原样保留。
- 因清除文件而变空的提交会被剪掉（`--keep-empty` 可保留）。
- 目标文件在工作区那份也会一起消失；`--gc`（默认开）才会真正释放磁盘空间。
- **验证逐个 ref 复查**：重写完会把所有分支与标签的树挨个查一遍，
  确认没有 ref 还挂着目标文件。
- `--push` 会把分支**与标签**一起强推到远端。
- 重写前强制备份 `.git`，每阶段失败都把备份路径带出来。

> ⚠️ 强推后，GitHub 仍会保留「分支上一版顶端」一小段时间（keep-around 引用），
> 按旧 SHA 直取仍可能下到文件；彻底清除需要联系 GitHub Support 清缓存视图，
> 或等 GitHub 自然 GC。

### 事务安全（照搬 gitlike 的契约，不打折）

- **有冲突时禁止自动中止**：`git abort` 先打印「GIT 操作中止指南」（操作摘要、冲突文件、
  风险、检查清单、验证步骤、替代方案），`--yes` 也不行，必须显式 `--force`。
- **混合冲突类型拒绝统一策略**：UU + DD 同时存在时只给类型说明文档，不动任何文件。
- **危险操作有 `.git` 兜底**：`cleanup-history` / `purge-files` 执行前强制备份 `.git`，
  每阶段失败都把备份路径带出来。
- **强制推送先备份分支**：本地目的分支会被备份成 `<branch>-bak-HHMMSS`。
- **重写历史必须显式表态**：直连 CLI 时 `purge-files` 不带 `--force` 就只列清单、
  不动历史；交互式走「敲确认文字」那一关。

git 模块是 **CLI 优先**：改分支结构、重写历史这类动作不做成面板上的「一键按钮」，
只有 `GET /api/git/status` 与 `GET /api/git/operations` 两个只读端点。

## 浏览器自动化（`browser`）

把「打开站点 → 登录 → 上传文件 → 点按钮」这样的整段操作序列化成一个编排节点：
工作流是**有序节点列表**，其中 `type: "browser"` 的节点内是一串可序列化的浏览器步骤。
节点之间用 `{{var}}` 插值 + 共享变量袋传递值；Playwright 按需懒加载（可选依赖），
不下载浏览器包，用本机 Chrome（`channel: chrome`）。

流程用 **YAML** 表示最顺手（JSON 同样支持，两种文件走同一张 schema、同一个执行器）：
`assets/browser/workflows/<name>.yaml`（或 `.yml` / `.json`），也可用 `--file` 跑任意文件。

```bash
nx-nx browser list                                   # 列出内置工作流（名字 / 格式 / 节点步数）
nx-nx browser validate --name rivexport-convert      # 只校验结构，不打开浏览器
nx-nx browser show --name rivexport-convert          # 查看 YAML/JSON 原文
nx-nx browser dry --name rivexport-convert           # 干跑预览：插值后的步骤，不启动浏览器
nx-nx browser run --name rivexport-convert           # 执行（默认子操作）
nx-nx browser run --file ./my-flow.yaml --set email=me@example.com
nx-nx browser run --name rivexport-convert --headed  # 有头：弹出窗口，看得见每一步
```

**有头 / 无头模式**（三处可设，优先级从高到低）：

| 位置 | 写法 | 作用范围 |
| --- | --- | --- |
| 单次命令 | `browser run --headed` / `--headless` | 这一次运行（`dry` 也认，预演即显示最终模式） |
| 启动面板 | `nx-nx serve --headed` / `--headless` | 本面板进程内的默认模式 |
| 环境变量 | `NX_NX_BROWSER_HEADLESS=1`（无头）/ `=0`（有头） | 当前终端 / CI 里的全部运行 |

流程 YAML 里的 `config.headless` 是**作者给该流程的默认值**，上面三者没写时才生效；
最终使用哪个模式会写进报告（`无头（override）`、`有头（env）` 这种），面板步骤看板同样标出来。

内置流程 `rivexport-convert` / `rivexport-dispatch`（YAML）是编排案例 `rivexport` 的浏览器节点资源：
打开 <https://rivexport.ltd/>，未登录时用邮箱登录，上传 `{{revFile}}` 并点击「转换」；
`convert` 只到点击，`dispatch` 继续等任务行出现「下载」按钮并下载 `.riv` 到 `{{rivFile}}`。
登录态靠 `session` 指定的持久化用户目录保留（落在 `~/.nx-nx/browser/sessions/`）。

**面板「浏览器」页**是这份 YAML 的可视化看板：左侧工作流列表，中间「步骤看板」
（节点 → 按序排列的步骤卡片：动作、说明、选择器/值、条件徽标、运行结果），右侧 YAML 原文；
「运行」按钮直接跑当前流程并把成功/失败/跳过贴回对应步骤卡片。
运行按钮左侧有**模式开关**「跟随默认 / 无头 / 有头」：只影响本面板里的运行，
选择落在 localStorage（刷新不丢），「跟随默认」会显示服务端当前用的是有头还是无头。

workflow YAML 结构（详见 `assets/browser/workflows/rivexport-convert.yaml`）：

```yaml
version: 1
name: my-flow
vars:
  email: me@example.com
nodes:
  - id: one
    type: browser
    config:
      session: my-session
      headless: true
      channel: chrome
      timeout: 30000
      steps:
        - action: open
          url: https://example.com
        - action: probe
          selector: 'form.login-form input'
          as: needsLogin
        - action: fill
          selector: 'form.login-form input'
          value: "{{email}}"
          when: "{{needsLogin}} == 1"
        - action: upload
          selector: 'input[type=file]'
          files: ["./a.rev"]
        - action: click
          selector: "button:has-text('转换')"
```

**YAML 书写注意**：以 `{{` 开头的标量会被 YAML 当成 flow mapping，所以模板变量和 `when`
条件必须加引号（`url: "{{site}}"`、`when: "{{needsLogin}} == 1"`）；含引号/冒号的选择器
用单引号或双引号包住。字段类型不符由 schema 直接报错，不做静默转换。

也支持**步骤简写**（单个 browser 节点的糖）：顶层直接写 `steps` 与 `session` / `headless` /
`channel` / `timeout`，省略 `version` 视为 1，节点 id 默认 `main`：

```yaml
name: quick
steps:
  - action: open
    url: https://example.com
```

步骤动作：`open` / `wait` / `fill` / `click` / `upload` / `select` / `text`（读文本入变量）/
`probe`（探测选择器存在入变量）/ `snapshot` / `screenshot`。
节点类型：`browser`（整段浏览器操作）/ `set`（把值写入变量袋）。
`when` 支持 `{{var}}`（非空即执行）与 `{{var}} == value` / `!= value`。

设计参考（本机已克隆）：YAML 步骤流的写法参考 midscene（`tasks[].flow[]`、单键步骤；
Playwright 核心本身没有 YAML 流程格式，其 YAML 只是 playwright-cli 的无障碍快照）、
agent-browser 的 flow 步骤序列化、stagehand 的 observe→act 结构、ruflo 的 `{{var}}`
插值与顺序执行循环。
## 工作流编排（`orchestrate`）

把 **脚本** 与 **浏览器自动化工作流** 当成画布上的两类节点资源，按连线串成一条命令：

```bash
nx-nx orchestrate resources                     # 可用节点资源：脚本 / 浏览器工作流
nx-nx orchestrate validate --name <名>          # 只校验链路（单链、无环、无孤立节点）
nx-nx orchestrate run --name <名>               # 依次运行节点；失败即中止
```

面板「编排」页参考 coze 的编辑器形态：左「编排列表 + 资源面板」，中「画布」（节点可拖、
SVG 连线），右「节点配置」（脚本参数 / 浏览器变量覆盖 / 有头无头）。新建 → 点资源 `+`
加节点 → 保存 → 运行；节点状态与耗时贴在画布上。

一个编排就是一个 JSON 文件：`$NX_NX_HOME/orchestrations/<name>.json`（默认 `~/.nx-nx/`）。
节点只**引用**资源（脚本名 / 工作流名），不复制实现——资源改了，下次运行自动生效。
执行器只支持**单链**：分支/并行请写进脚本。编排可带流程级 `vars`（`{{name}}` 插值到脚本参数与
浏览器 vars），内置 `{{cwd}}` / `{{project}}` 两个变量。

随包还带一组**内置业务案例**（`assets/orchestrate/cases/<name>.json`，纯数据不是模块）：
`orchestrate list` 并列显示并标 `[内置案例]`，`run` 可直接跑；同名 `save` 生成用户副本，
内置案例本身不可删除。详细契约见 `assets/nx-nx/references/A06-orchestrate.md`。

## 业务案例：Rive 项目一键分发（`rivexport`）

「脚本 + 浏览器 + 编排」底座上的一个内置业务案例，不是独立模块。在 rive 项目目录里执行：

```bash
nx-nx orchestrate run --name rivexport
```

编排是单链 3 节点：`rivexport-build` 脚本（`rive <cwd> --rev=<cwd>/output/<项目名>.rev`，需要
`rive login` 登录态）→ `rivexport-dispatch` 浏览器工作流（未登录填邮箱进入 → 上传 → 点转换 →
等结果 → 下载 `.riv`）→ `rivexport-check` 脚本（确认 `output/` 里 `.rev` 与 `.riv` 都在且非空）。
跑完 `<cwd>/output/` 里同时有 `<项目名>.rev` 与 `<项目名>.riv`。面板「编排」页选中内置案例
`rivexport` 也能直接看/改/运行。详见 `assets/nx-nx/references/A07-rivexport.md`。

