# A05 · 浏览器自动化编排（browser）

> SOP：把一段浏览器操作序列化成一个节点，跑完能继续接下一个节点。
> 用本机 Chrome（`channel: chrome`），不下载浏览器包；Playwright 按需加载。
> 流程写成 **YAML**（JSON 同样支持，同一份 schema / 同一个执行器）。

## 0. 什么时候用

| 场景 | 命令 |
| --- | --- |
| 看有哪些内置工作流 | `nx-nx browser list` |
| 只看结构对不对（不起浏览器） | `nx-nx browser validate --name <名>` |
| 看流程原文（YAML/JSON） | `nx-nx browser show --name <名>` |
| 干跑预览：插值后的步骤 | `nx-nx browser dry --name <名>` |
| 跑流程 | `nx-nx browser run --name <名>` 或 `--file <路径>` |
| B 站评论楼留证（展开 + 逐页翻页 + 每页截图） | `nx-nx browser comments <分享链接>` |
| B 站扫码登录并保存会话 | `nx-nx browser login` |
| 覆盖流程里的变量 | `nx-nx browser run --name <名> --set email=me@example.com` |
| 弹出窗口看每一步 | `nx-nx browser run --name <名> --headed` |
| 强制不弹窗口 | `nx-nx browser run --name <名> --headless` |
| 启动面板时定默认模式 | `nx-nx serve --headed` / `nx-nx serve --headless` |

`browser` 只有一条命令，`op` 是可选位置参数：`list` / `show` / `validate` / `dry` / `run` /
`login` / `comments`（缺省 `run`）。
面板「浏览器」页 = 同一份数据的可视化看板（步骤卡片 + 原文 + 运行结果）。

## 1. 工作流怎么串

`nodes` 是**有序数组**，按序执行；前一个节点把值写进变量袋，后一个用 `{{var}}` 读。

- `type: "browser"`：一次整段浏览器操作（登录/上传/点击都在这里面）。
- `type: "set"`：把 config 里的字面量写进变量袋，给后面节点用。
- `when`（节点或步骤上）：`{{var}}` 非空即执行；`{{var}} == value` / `!= value` 判定相等。

任一节点失败就停，报告里带失败步骤的详情。

## 2. 浏览器步骤（config.steps）

| action | 必填字段 | 作用 |
| --- | --- | --- |
| `open` | `url` | 导航 |
| `wait` | `selector` 或 `waitForMs` | 等元素出现/消失，或固定等待 |
| `fill` | `selector`, `value` | 填输入 |
| `click` | `selector` | 点击 |
| `upload` | `selector`, `files[]` | 直接给 `input[type=file]` 设文件（隐藏的也能设） |
| `select` | `selector`, `value` | 下拉选择 |
| `text` | `selector`, 可选 `as` | 读文本进变量 |
| `probe` | `selector`, 可选 `as` | 探测元素存在 → 变量写 `1`/`0`，配 `when` 做分支 |
| `fail` | 可选 `message` | 显式失败：把 `message` 作为可读错误终止流程（如缺少登录邮箱时快速报错） |
| `download` | `selector`, `path`；可选 `expect` | 点击并等真实 download 事件存到 `path`；`expect` 是期望文件名，不符即失败 |
| `paginate` | `selector`；可选 `contentSelector` / `screenshotSelector` / `path` / `max` / `settleMs` / `as` | 反复点「下一页」，等 `contentSelector` 内容确实变化后再截 `{{page}}` 编号的图；页数写入 `vars[as]` |
| `screenshot` / `snapshot` | `path`（截图），可选 `selector` | 记录页面快照 / 截图（给 `selector` 时只截该元素，可穿透 shadow DOM） |

选择器用 CSS；`button:has-text('转换')` 这类 Playwright 文本选择器也支持。
所有字符串字段都做 `{{var}}` 插值。

流程 `vars` 里的值如果恰好写成 `$ENV:NAME`，运行期取同名环境变量（未设置 → 空串）：
内置流程用它引用账号等个人信息，仓库里只留引用不留值。
`when` 可以用 `and` 连接条件，字面量支持成对引号：`"{{needsLogin}} == 1 and {{email}} == ''"`。
未登录需要邮箱而变量为空时，内置 rivexport 工作流用 `fail` 步骤直接终止并提示配置
`RIVEXPORT_EMAIL`，不再空填表单后耗到节点超时。

`download` 的 `expect` 用来区分「点了对的按钮」与「下载事件成功但内容是别人的」：
站点常有历史任务行，旧行的下载按钮同样可点；文件名不符时会在落盘前失败并清掉目标文件。

## 2.5 有头 / 无头模式

三处可设，优先级从高到低：

1. **单次命令**：`browser run --headed`（有头，弹出窗口）/ `--headless`（无头）。
   `browser dry` 也认这两个开关——预演就显示最终会用的模式。两者同时给直接报
   `INVALID_INPUT`。
2. **启动面板**：`nx-nx serve --headed` / `--headless`，写进本进程的
   `NX_NX_BROWSER_HEADLESS`，成为面板与所有 CLI 运行的默认值。
   启动横幅里的 `浏览器:` 一行会说明当前默认与来源。
3. **环境变量**：`NX_NX_BROWSER_HEADLESS=1` 无头 / `=0` 有头；值写错（如 `hl`）
   按「未设置」处理，不会被静默当成有头或无头。

流程节点里的 `headless` 是作者给该流程的默认值，上面三层都没给时才生效。
解析结果带 `modeSource`（`override` / `env` / `workflow` / `default`），
CLI 报告与面板看板都会标出来，例如 `无头（headless）（override）`。

面板「浏览器」页运行按钮左侧是「跟随默认 / 无头 / 有头」开关：只影响本面板的运行，
选择持久化在 localStorage；「跟随默认」的 tooltip 会显示服务端当前模式与来源。

## 3. 内置工作流示例：rivexport-convert / rivexport-dispatch（YAML）

这两个是编排案例 `rivexport`（A07）用到的浏览器节点资源：

- `rivexport-convert`：打开 <https://rivexport.ltd/> → `probe` 判断是否未登录 → 未登录则填邮箱并点「进入」 →
  等 `input[type=file][accept=".rev"]` 出现 → 上传 `{{revFile}}` →
  点 `button:has-text('转换')` 后**立即结束**（不等转换成功/失败，半自动/观察用）。
- `rivexport-dispatch`：在 convert 的基础上继续等**本次上传的那一行**出现文字为「下载」的按钮 →
  点击并触发下载到 `{{rivFile}}`（完整链，`nx-nx orchestrate run --name rivexport` 的节点 2）。
  队列会保留历史任务行（旧行也有「下载」），所以流程先等队列渲染完再上传，
  然后「转换」与「下载」都锁定 `.queue__body > .row-wrap:first-child`（最新一行）且该行
  `.row__name[title]` 为 `{{revName}}`（Playwright 文本伪类放进 `:has()` 不生效，用属性做纯 CSS 匹配），
  下载再用 `expect: "{{rivName}}"` 兜底。

```bash
nx-nx browser run --name rivexport-convert
# 换账号或换文件：
nx-nx browser run --name rivexport-convert --set email=other@example.com,revFile=./x.rev
```

登录态靠 `config.session`（相对名）保留在 `~/.nx-nx/browser/sessions/<session>/`，
下一次运行同样是这个 session 就无需重复登录。

## 3.5 B 站评论楼截图留证（`browser comments`）

给一个带 `comment_root_id` 或 `#reply<id>` 的 B 站评论分享链接，一条命令把整栋评论楼
展开、逐页翻完并每页截屏，作为讨论留证：

```bash
nx-nx browser comments 'https://www.bilibili.com/video/BV1CJUVz2EVj?comment_on=1&comment_root_id=327530264672&share_tag=s_i#reply327530264672'
# 指定输出目录与会话名：
nx-nx browser comments --url '<分享链接>' --out D:/tmp/bili-evidence --session bili
```

- 目标评论楼 = `#feed` 第一项（分享链接里的 `comment_root_id` 让 B 站把它置顶并高亮）。
  评论区是 open shadow DOM（`bili-comments` → `bili-comment-thread-renderer` →
  `bili-comment-replies-renderer`），Playwright 的 CSS 选择器能穿透，无需改 driver 选择器语法。
- 流程 `bilibili-comments.yaml`：打开链接 → `probe` 登录遮罩 `#limit-mask` →
  点「点击查看」展开全部回复 → `paginate` 点「下一页」，等回复列表文本指纹变化后截整个评论楼 →
  写 `manifest.json`（URL / rootId / 页数 / 截图清单）。
- `paginate` 不是按固定毫秒数翻页，而是按 `contentSelector` 的实际内容变化判定换页；
  到最后一页「下一页」按钮消失即停，最多 `max` 页（默认 200）。
- 产物默认在 `output/bilibili-<rootId>/`：`context-full.png`（整页上下文）+
  `thread-page-01.png … thread-page-11.png`（每页整个评论楼）+ `manifest.json`。
- **登录态持久化**：会话 `bili` 落在 `~/.nx-nx/browser/sessions/bili/`，
  与用户正在用的 ego 浏览器 profile 隔离。
  - 无头模式未登录 → 立即失败并提示下一步，不空等；
  - `nx-nx browser login --headed`（或 `browser comments <链接> --headed`）打开真实窗口，
    扫码登录后 `#limit-mask` 消失即完成；之后所有 `browser comments` 直接复用该会话，
    不需要重复登录。
  - `--session <名>` 可把登录态分到不同用户目录。

## 4. 写自己的流程（YAML / JSON）

复制 `assets/browser/workflows/rivexport-convert.yaml` 改字段，或新建文件。

**完整形态**（多个节点 / set 节点 / 条件节点）：

```yaml
version: 1
name: my-flow
description: 示例
vars:
  site: https://example.com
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
          url: "{{site}}"
        - action: probe
          selector: 'form.login-form input'
          as: needsLogin
        - action: fill
          selector: 'form.login-form input'
          value: "{{email}}"
          when: "{{needsLogin}} == 1"
        - action: click
          selector: "button:has-text('提交')"
```

**步骤简写**（单个 browser 节点的糖）：顶层写 `steps` 与 `session` / `headless` / `channel` /
`timeout`；省略 `version` 视为 1，节点 id 默认 `main`：

```yaml
name: quick
description: 打开一个页面
session: demo
steps:
  - action: open
    url: https://example.com
  - action: click
    selector: "button:has-text('开始')"
```

**YAML 书写注意**：

- 以 `{{` 开头的标量会被 YAML 当成 flow mapping → 模板变量和 `when` 必须加引号：
  `url: "{{site}}"`、`when: "{{needsLogin}} == 1"`。
- 含引号 / 冒号的选择器用引号包住：`'input[type="file"][accept=".rev"]'`、
  `"button:has-text('转换')"`。
- 字段类型不符由 schema 直接报错（带字段路径），不做静默转换。

然后：

```bash
nx-nx browser validate --file ./my-flow.yaml
nx-nx browser dry --file ./my-flow.yaml        # 看插值后的步骤
nx-nx browser run --file ./my-flow.yaml
```

## 5. 设计取舍

- 扁平节点序列而非 DAG：够用且序列化/回放简单；复杂分支用 `when` + `probe`。
- YAML 只是同一份 Workflow 契约的第二种序列化（解析后走同一张 zod schema + 同一个执行器），
  不会和 JSON 分叉。JSON / YAML 文件同名冲突会直接报错，不静默跳过。
- 模式优先级写死在 `src/core/browser/mode.ts` 一处（override > env > workflow > default）：
  否则「启动时设了有头、流程里写着头无」这类组合早晚出现两种解释。
- Playwright 是**可选运行依赖**：缺依赖时只在这一步报可操作的错，不影响 nx-nx 其他命令。
- 步骤形状参照 agent-browser 的 flow JSON（action + selector + value）；YAML 步骤流写法参考
  midscene（`tasks[].flow[]`）；插值参照 ruflo 的 `{{var}}`。
  注意：Playwright 核心本身没有 YAML 流程格式（它的 YAML 是 playwright-cli 的快照文件）。
- 面板看板：`src/web/frontend/page/browser/view.tsx`（左列表 / 中步骤看板 / 右原文）。
