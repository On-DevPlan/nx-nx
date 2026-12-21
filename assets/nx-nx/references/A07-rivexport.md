# A07 · 业务案例：rive 项目 → .rev → rivexport.ltd → .riv

> 场景：本机装了 rive CLI（`~/.rive/bin/rive`），想把当前目录快速 build 成 `.rev`，
> 上传到 <https://rivexport.ltd/> 转换，再把运行时 `.riv` 下载回本地，一次拿到两个产物。
>
> **它不是内置模块，而是「脚本 + 浏览器 + 编排」底座上的一个业务案例**：
> 三段能力都只是既有模块的资源数据，编排器按单链把它们串起来。

## 0. 一条命令

在 rive 项目目录里直接执行（cwd 就是默认输入）：

```bash
# 构建 .rev → 上传/转换/下载 .riv → 校验产物，结果落在 ./output/
nx-nx orchestrate run --name rivexport
```

面板里同样能跑：左侧进「编排」页 → 选中内置案例 `rivexport` → 点「运行」。
想改参数就改完点「保存」（会在 `~/.nx-nx/orchestrations/rivexport.json` 生成你的副本，
内置案例本身保持只读）；删除用户副本后又会回退到内置案例。

## 1. 案例由哪些数据组成

| 组成 | 文件 | 说明 |
| --- | --- | --- |
| 编排案例 | `assets/orchestrate/cases/rivexport.json` | 单链 `n1 → n2 → n3` + 流程变量，随包分发的内置案例 |
| 脚本资源 | `assets/scripts/rivexport-build.mjs` | 节点 1：调用 rive CLI 构建 `.rev` |
| 浏览器资源 | `assets/browser/workflows/rivexport-dispatch.yaml` | 节点 2：打开站点 → 登录 → 上传 → 转换 → 等结果 → 下载 `.riv` |
| 脚本资源 | `assets/scripts/rivexport-check.mjs` | 节点 3：确认 `output/` 里 `.rev` 与 `.riv` 都在且非空 |

```
nx-nx orchestrate run --name rivexport
  ├─ n1 script  rivexport-build     rive <cwd> --rev=<cwd>/output/<项目名>.rev
  ├─ n2 browser rivexport-dispatch  rivexport.ltd：打开 →（未登录填邮箱）→ 上传 .rev
  │                                 → 点「转换」→ 等任务行出现「下载」按钮 → 下载 .riv
  └─ n3 script  rivexport-check     校验 output/<项目名>.rev 与 .riv 存在且非空
```

案例里只放**流程变量与节点引用**，不复制实现：

```jsonc
// assets/orchestrate/cases/rivexport.json（节选）
{
  "version": 1,
  "name": "rivexport",
  "vars": {
    "outDir": "{{cwd}}/output",
    "revFile": "{{outDir}}/{{project}}.rev",
    "revName": "{{project}}.rev",
    "rivFile": "{{outDir}}/{{project}}.riv",
    "rivName": "{{project}}.riv"
  },
  "nodes": [
    { "id": "n1", "type": "script", "config": { "script": "rivexport-build",
      "args": ["--project={{cwd}}", "--out-dir={{outDir}}"] } },
    { "id": "n2", "type": "browser", "config": { "workflow": "rivexport-dispatch",
      "vars": { "revFile": "{{revFile}}", "revName": "{{revName}}",
                "rivFile": "{{rivFile}}", "rivName": "{{rivName}}" } } },
    { "id": "n3", "type": "script", "config": { "script": "rivexport-check",
      "args": ["--project={{cwd}}", "--out-dir={{outDir}}"] } }
  ],
  "edges": [{ "from": "n1", "to": "n2" }, { "from": "n2", "to": "n3" }]
}
```

- `{{cwd}}` / `{{project}}` 是编排器内置变量（当前目录、目录名），在任意 rive 项目目录都能直接跑。
- 跑完 `<cwd>/output/` 里就是两个文件：`<项目名>.rev`（可编辑源文件）与
  `<项目名>.riv`（运行时产物，来自站点转换）。
- 任一节点失败即中止：构建失败不会去开浏览器；上传/下载失败时 `.rev` 还在，
  可单独重跑浏览器节点（见下）。

## 2. 单独跑某一段（排查 / 半自动）

```bash
# 节点 1：只构建 .rev（默认项目 cwd、产物 <项目>/output）
nx-nx script run rivexport-build --project D:/work/cat-button

# 节点 2：只上传已有 .rev（变量覆盖 revFile/rivFile；--headed 看页面）
nx-nx browser run --name rivexport-dispatch \
  --set revFile=D:/work/cat-button/output/cat-button.rev,revName=cat-button.rev,rivFile=D:/work/cat-button/output/cat-button.riv,rivName=cat-button.riv \
  --headed

# 节点 3：校验产物
nx-nx script run rivexport-check --project D:/work/cat-button
```

- 半自动只想「提交转换」而不等下载：用工作流 `rivexport-convert`（9 步，只到点击转换）。
- 站点改版只改 `rivexport-dispatch.yaml` 的选择器；不用动任何 TypeScript 代码。
- 有头/无头与 `browser run` 同一套优先级：`--headed/--headless` > `NX_NX_BROWSER_HEADLESS` >
  工作流设置 > 无头。第一次登录时可在编排节点配置里把浏览器节点切「有头」看页面。

## 3. 配置（没有账号也不会猜）

**构建脚本**（`rivexport-build`）配置优先级：命令行 > 环境变量 > `~/.nx-nx/rivexport.json` > 缺省。

| 值 | 命令行 | 环境变量 | 配置文件 `~/.nx-nx/rivexport.json` | 缺省 |
| --- | --- | --- | --- | --- |
| 项目目录 | `--project` | — | `project` | 当前目录（cwd） |
| 产物目录 | `--out-dir` | — | `outDir` | `<项目>/output` |
| `.rev` 输出 | `--rev` | — | `rev` | `<产物目录>/<项目名>.rev` |
| rive CLI | `--rive-bin` | `RIVE_BIN` | `riveBin` | `~/.rive/bin/rive(.exe)`，否则 PATH |
| 构建超时 | `--timeout` | — | `timeoutMs` | 300000 |

**浏览器节点**（`rivexport-dispatch`）的变量在节点配置里（面板右侧「变量覆盖」或编排 JSON）：

| 变量 | 含义 | 缺省（工作流 vars） |
| --- | --- | --- |
| `site` | 上传站点 | `https://rivexport.ltd/` |
| `email` | RiveEdu 订单邮箱 | `$ENV:RIVEXPORT_EMAIL`（运行期取环境变量；仓库里不写账号） |
| `session` | 浏览器会话名（保留登录态） | `rivexport` |
| `revFile` / `rivFile` | 上传源 / 下载落盘路径 | 由案例流程变量按 cwd 算出 |
| `revName` / `rivName` | 本次任务行的文件名 / 期望下载名 | 由案例流程变量按 cwd 算出 |

**队列里会留历史任务行**：旧行也有「下载」按钮，只按 `button:text-is('下载')` 会点到旧行、
安静地下载到别人的产物。`rivexport-dispatch` 因此：
上传前先等队列列表渲染完（列表在页面加载后异步拉取）→ 上传后等**第一行**
（`.row-wrap:first-child`）的文件名 `.row__name[title]` 等于 `{{revName}}` 且出现「转换」→
点这一行的「转换」→ 等同一行出现「下载」按钮
（Playwright 的文本伪类不能放进 `:has()`，所以用 title 属性做纯 CSS 匹配）；
下载步骤再用 `expect: "{{rivName}}"` 校验站点给出的文件名，不符即失败并删掉目标路径。

**凭据边界**：不接受密码参数，也不提供账号密码配置；站点用「RiveEdu 订单邮箱」直接进入，
登录态靠浏览器会话目录 `~/.nx-nx/browser/sessions/<会话名>/` 保留（`--headed` 手动登录一次即可）。
邮箱通过环境变量提供（首次/换号时）：

```bash
# PowerShell
$env:RIVEXPORT_EMAIL = 'you@example.com'; nx-nx orchestrate run --name rivexport
# bash
RIVEXPORT_EMAIL=you@example.com nx-nx orchestrate run --name rivexport
```

## 4. 常见失败与下一步

| 报错 | 含义 / 下一步 |
| --- | --- |
| `rive 退出码 N` + 提示 `rive login` | `.rev` 导出需要登录态：先 `rive login`（持久化，一次即可） |
| `rive 退出码 0 但没有生成 .rev` | 用 `--headed` / 手动跑一次 `rive <项目> --rev=<路径>` 看输出 |
| 卡在「等上传控件出现」 | 站点未登录且邮箱不对：`RIVEXPORT_EMAIL` 为空时现在会在 `probe` 后的 `fail` 步骤立即报「未登录且邮箱为空」，不再空等 120 秒；设置环境变量，或切有头手动登录一次 |
| 卡在「等转换完成」 | 站点改版或上传未成功：`nx-nx browser dry --name rivexport-dispatch --set ...` 对照步骤 |
| `download 产物名不符` | 点到了队列里的旧任务行：确认 `revName` 与实际上传文件同名，且等待步骤锁定了第一行 |
| `缺少 .riv` / `.riv 是空文件` | 浏览器节点没真正下载到产物：看 n2 的步骤摘要，确认「下载」按钮出现；CLI `orchestrate run` 会展示浏览器节点的全部步骤（不再截到 12 行） |
| `找不到 rive CLI` | `--rive-bin <路径>` 或 `RIVE_BIN` |

## 5. 实测与边界

- 构建节点已在真机用 rive 1.14.1 跑通（`samples/hello_rive` → 6.4 KB `.rev`）。
- 全链路（build → 登录 → 上传 → 转换 → 下载 → 校验）在真站 `rivexport.ltd` 跑通：
  在 `D:\a_other\rive\cat-button` 执行 `nx-nx orchestrate run --name rivexport`，
  `output/` 产出 `cat-button.rev` 与 `cat-button.riv`（RIVE 魔数），n3 校验通过。
- 队列里已有 10 条历史任务行（其中 5 条同名 `cat-button.rev`）时复跑同一案例：
  「转换」与「下载」都锁定最新一行，下载到的是本次 `cat-button.riv`（RIVE 魔数，883.2 KB），
  不是旧行的 `countdown-timer.riv` / 旧 `cat-button.riv`；若锁定失效，`expect` 会在落盘前报
  「产物名不符」。
- 真站行为依据站点前端代码核对：任务行状态 `uploaded → queued → processing → done`，
  `done` 后行内出现文字为「下载」的按钮；点击后前端先取 `GET /api/jobs/:id/download-url`，
  有直链就触发下载，否则 fetch blob 后用 `a[download]` 保存为同名 `.riv`。
  工作流等待并点击的就是这一行里的「下载」按钮（`.row-wrap:first-child ... button:text-is('下载')`）。
