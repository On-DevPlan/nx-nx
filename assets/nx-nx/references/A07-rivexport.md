# A07 · 一条命令分发：rive 项目 → .rev → rivexport.ltd

> 场景：本机装了 rive CLI（`~/.rive/bin/rive`），想把当前目录快速 build 成 `.rev`，
> 上传到 <https://rivexport.ltd/> 转换，再把运行时 `.riv` 下载回本地，一次拿到两个产物。
> 做法：**CLI + 浏览器自动化**，一条命令串完；浏览器在这里就是「脚本器」。

## 0. 一条命令

```bash
# 在 rive 项目目录里直接执行（cwd 就是默认输入）：
# build → 上传 → 转换 → 下载 .riv，产物落在 ./output/
nx-nx rivexport

# 指定项目 / 输出 / 邮箱 / 有头（第一次登录时看着点）
nx-nx rivexport --project D:/work/my.riv --rev D:/tmp/my.rev --email me@example.com --headed
```

其余子操作：

| 目的 | 命令 |
| --- | --- |
| 只构建 `.rev` | `nx-nx rivexport build` |
| 只上传已有 `.rev` | `nx-nx rivexport upload --rev <路径>` |
| 看每个配置项的值与来源 | `nx-nx rivexport config` |
| 自检（rive / Playwright / 会话 / 项目目录） | `nx-nx rivexport doctor` |

## 1. 它是怎么串的

```
nx-nx rivexport
  ├─ 阶段 1  build   rive <cwd> --rev=<cwd>/output/<项目名>.rev
  │             （脚本编译 / 签名由 rive CLI 走服务端，需要 rive 登录态）
  └─ 阶段 2  upload  browser 工作流 rivexport-dispatch
                打开站点 → 探测是否未登录 → 需要时填邮箱 →
                等 input[type=file][accept=".rev"] → 上传 →
                点「转换」→ 等任务行出现「下载」按钮 → 点它触发下载到 output/<项目名>.riv
```

跑完 `<cwd>/output/` 里就是两个文件：`<项目名>.rev`（可编辑源文件）与
`<项目名>.riv`（运行时产物，来自站点转换）。`--out-dir` 可以改产物目录；
`--rev` 单独指定 `.rev` 路径时，`.riv` 会跟它同目录同基名。

设计要点：

- 两个阶段可以单独跑：**构建失败不会去开浏览器**；上传失败时 `.rev` 还在，重试上传不用重建。
- 日志：CLI 在整条链结束后一次性输出每一步结果（构建耗时 / 每步成功失败 / 产物路径）。
- 会话变量插值：`session: "{{session}}"` 会先插值再落会话目录（修过一版把字面量当目录的坑）。
- 上传/转换/下载阶段是 `browser` 模块的工作流资源
  （`assets/browser/workflows/rivexport-dispatch.yaml`），站点改版只改 YAML，不用动 TypeScript。
  半自动只想提交时可用 `rivexport-convert`（只到点击转换）配合 `--workflow`。
- 有头/无头与 `browser run` 同一套优先级：`--headed/--headless` > `NX_NX_BROWSER_HEADLESS` >
  工作流设置 > 无头。`--headed` 适合第一次登录时人工看一眼。

## 2. 配置（没有账号也不会猜）

`nx-nx rivexport config` 会打印每个值的**来源**。优先级：

| 值 | 命令行 | 环境变量 | 配置文件 `~/.nx-nx/rivexport.json` | 缺省 |
| --- | --- | --- | --- | --- |
| 项目目录 | `--project` | — | `project` | 当前目录（cwd） |
| 产物目录 | `--out-dir` | — | `outDir` | `<项目>/output` |
| `.rev` 输出 | `--rev` | — | `rev` | `<产物目录>/<项目名>.rev`（`.riv` 同名） |
| 站点 | `--site` | — | `site` | `https://rivexport.ltd/` |
| 邮箱 | `--email` | `RIVEXPORT_EMAIL` | `email` | 工作流资源里的默认值 |
| 会话名 | `--session` | — | `session` | `rivexport` |
| rive CLI | `--rive-bin` | `RIVE_BIN` | `riveBin` | `~/.rive/bin/rive(.exe)`，否则 PATH |
| 模式 | `--headed` / `--headless` | `NX_NX_BROWSER_HEADLESS` | `headless` | 无头 |
| 构建超时 | `--timeout` | — | `timeoutMs` | 300000 |

```jsonc
// ~/.nx-nx/rivexport.json（可选）
{
  "email": "你在 RiveEdu 下单用的邮箱",
  "session": "rivexport",
  "rev": "D:/tmp/exports/current.rev"
}
```

**凭据边界**：本命令不接受密码参数，也不把邮箱写进仓库。站点用「RiveEdu 订单邮箱」直接进入，
登录态靠浏览器会话目录 `~/.nx-nx/browser/sessions/<会话名>/` 保留（`--headed` 手动登录一次即可）。
本机附件里的账号信息缺失时，请用上面任意一种方式自行补齐。

## 3. 常见失败与下一步

| 报错 | 含义 / 下一步 |
| --- | --- |
| `rive 退出码 N` + 提示 `rive login` | `.rev` 导出需要登录态：先 `rive login`（持久化，一次即可） |
| `没有生成 .rev` | rive 退出码 0 但没落盘：用 `--headed` / 手动跑一次看输出 |
| 卡在「等上传控件出现」 | 站点未登录且邮箱没配：`--email` / `RIVEXPORT_EMAIL` / 配置文件；或 `--headed` 手动登录 |
| 卡在「等转换按钮出现」 | 站点改版或上传未成功：`nx-nx browser dry --name rivexport-convert` 对照步骤 |
| `找不到 rive CLI` | `--rive-bin <路径>` 或 `RIVE_BIN` |

`nx-nx rivexport doctor` 一次把 rive 版本、Playwright、会话、项目目录、邮箱来源都列出来。

## 4. 实测与边界

- 构建阶段已在真机用 rive 1.14.1 跑通（`samples/hello_rive` → 6.4 KB `.rev`）。
- 全链路（build → 登录 → 上传 → 转换 → 下载）用本地假站跑通：`output/` 里同时出现
  `.rev`（6560 B）与 `.riv`（19 B），假站日志记录 `POST /login`、`POST /upload`、
  `POST /convert`、`GET /download` 四步。
- 真站行为依据站点前端代码核对：任务行状态 `uploaded → queued → processing → done`，
  `done` 后行内出现文字为「下载」的按钮；点击后前端先取 `GET /api/jobs/:id/download-url`，
  有直链就触发下载，否则 fetch blob 后用 `a[download]` 保存为同名 `.riv`。
  工作流等待并点击的就是这个「下载」按钮（`button:text-is('下载')`）。
- 若站点改版，改 `rivexport-dispatch.yaml` 的选择器即可，不用改代码；
  首次排查可用 `--headed` 看页面处于哪一步。
