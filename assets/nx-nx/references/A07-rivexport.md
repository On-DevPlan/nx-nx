# A07 · 一条命令分发：rive 项目 → .rev → rivexport.ltd

> 场景：本机装了 rive CLI（`~/.rive/bin/rive`），想把当前项目快速 build 成 `.rev`，
> 再上传到 <https://rivexport.ltd/> 触发在线转换（无 rive 客户端的快速分发）。
> 做法：**CLI + 浏览器自动化**，一条命令串完。

## 0. 一条命令

```bash
# 当前目录就是 rive 项目：build → 上传 → 点「转换」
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
  ├─ 阶段 1  build   rive <项目目录> --rev=<输出.rev>
  │             （脚本编译 / 签名由 rive CLI 走服务端，需要 rive 登录态）
  └─ 阶段 2  upload  browser 工作流 rivexport-convert
                打开站点 → 探测是否未登录 → 需要时填邮箱 →
                等 input[type=file][accept=".rev"] → 上传 →
                等「转换」按钮 → 点击
```

设计要点：

- 两个阶段可以单独跑：**构建失败不会去开浏览器**；上传失败时 `.rev` 还在，重试上传不用重建。
- 上传阶段是 `browser` 模块的工作流资源（`assets/browser/workflows/rivexport-convert.yaml`），
  站点改版只改 YAML，不用动 TypeScript。
- 有头/无头与 `browser run` 同一套优先级：`--headed/--headless` > `NX_NX_BROWSER_HEADLESS` >
  工作流设置 > 无头。`--headed` 适合第一次登录时人工看一眼。

## 2. 配置（没有账号也不会猜）

`nx-nx rivexport config` 会打印每个值的**来源**。优先级：

| 值 | 命令行 | 环境变量 | 配置文件 `~/.nx-nx/rivexport.json` | 缺省 |
| --- | --- | --- | --- | --- |
| 项目目录 | `--project` | — | `project` | 当前目录 |
| `.rev` 输出 | `--rev` | — | `rev` | `~/.nx-nx/rivexport/exports/<项目名>.rev` |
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
- 上传阶段用本地假站（登录表单 → 文件输入 → 「转换」按钮）跑通了完整步骤，
  `/login`、`/upload`、`/convert` 三个请求都由页面真实发出。
- **未对 rivexport.ltd 真站执行上传**：本机没有该站登录态，附件里的账号信息也缺失。
  真站上传只差配一个邮箱/会话，步骤与假站一致；首次可用 `--headed` 观察登录是否通过。
- 转换结果（下载 `.riv`）不在本命令范围内：站点转换完成后的产物在网页上，
  后续如需自动下载，可在工作流里追加等待结果元素 + 下载步骤。
