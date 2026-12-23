# 2026-12-23 · 用 nx-nx 的 Playwright 在本机完成 npm trust：可行性调研

## 需求

任务正文：「先调研能不能以后每次开始包库绑定关系的时候，使用 nxnx 的 playwright，在我本机完成 trust 操作」。

即：把「给包绑定 Trusted Publisher」这一步自动化，由 nx-nx 现有的 browser 模块（Playwright）在本机完成，
不要再每次手工去 npmjs.com 页面点。

## 结论

**现成的 nx-nx Playwright 模块不能闭环 `npm trust`，卡在 TTY。** 另有一条前置阻断：本机 npm 没有 `trust` 命令。

要让 Playwright 参与，只能先补 TTY（`runScript` 加 `stdio: 'inherit'` 或引入 node-pty），
或绕开 CLI 直接打 registry 的 trust 端点（等于自实现 `npm trust` 的 API 契约）。

## 证据一：本机 npm 没有 trust 子命令

- 本机 `node v22.23.2` / `npm 10.9.8`（Volta 管理，镜像目录 `~/AppData/Local/Volta/tools/image/npm/` 下只有 `10.9.8` 与 `8.5.0`）。
- `npm@10.9.8/lib/commands/` 里**没有** `trust/`（只有 `access.js`、`token.js` 等）。
- `npm trust` 要求 **npm ≥ 11.15.0**。已核 `npm@11.21.3` 与 `npm@12.2.3` 都带
  `lib/commands/trust/{index,github,gitlab,circleci,list,revoke}.js`。
  `npm@11.21.3` 的 `engines` 是 `^20.17.0 || >=22.9.0`，本机 node 满足 —— 升级 npm 无 node 阻碍。
- registry 上 `npm` 的 dist-tags：`latest = 12.2.3`，`next-11 = 11.21.3`。

## 证据二：2FA 握手被 TTY 硬绑

`npm@11.21.3` 源码（unpkg 实读）：

1. `lib/utils/auth.js` 的 `otplease`：

   ```js
   const otplease = async (npm, opts, fn) => {
     try { return await fn(opts) }
     catch (err) {
       if (!process.stdin.isTTY || !process.stdout.isTTY) { throw err }
       // web otp: err.code === 'EOTP' && err.body.authUrl && err.body.doneUrl
       //   → webAuthOpener(createOpener(npm, 'Authenticate your account at'), authUrl, doneUrl, opts)
       // classic otp: → read.otp('This operation requires a one-time password.\nEnter OTP:')
       throw err
     }
   }
   ```

   `trust-cmd.js` 的 `createConfig` / `list.js` / `revoke.js` 全部走 `otplease`。
   → **非 TTY 时第一道 2FA 直接抛错：不开浏览器、不打印确认页、也不提示输入 OTP。**

2. `lib/utils/open-url.js` 的 `openUrlPrompt`：非 TTY 或 `browser === false` 时只 `outputMsg` 打印 URL 后 `return`，
   不等待、也不打开。打开动作走 `npm config get browser`（默认 `true` → 交给系统默认浏览器）。
   → 这就是方案 B 的挂钩点（`npm config set browser "<命令>"`）。

3. `lib/trust-cmd.js` 的 `createConfig`：`POST /-/package/<escapedName>/trust`，body 为
   `{ type: 'github', claims: { repository, workflow_ref: { file }, environment? }, permissions: [...] }`，
   `permissions` 取 `createPackage`（`--allow-publish`）/ `createStagedPackage`（`--allow-stage-publish`）。
   → 这是方案 C 的 API 契约。

## 证据三：nx-nx 两条执行路径都给不了 TTY

- **script 节点**：`src/core/script/service.ts:211` 的 `spawn(process.execPath, argv, { cwd, env })`
  **没有 `stdio`**，默认走管道 → 子进程 `stdin/stdout.isTTY` 均为 false。
- **browser 节点**：`src/core/browser/driver.ts:119` 只 `launchPersistentContext`（Playwright），
  不会 spawn 任何外部命令 —— 进程内没有任何「跑 npm trust」的入口。
- 全仓无 `node-pty` / `conpty`（`grep -rniE "node-pty|pty\.|createTerminal|conpty"` 只命中 `isTTY` 判断）。
- 编排执行器（`src/core/orchestrate/executor.ts`）确实能把 script 的 stdout 以 `key=value` / JSON 传给下游
  browser 节点（`extractScriptOutputs` + `{{节点id.变量名}}`），但**传值不改变子进程没有 TTY 这一事实**。

→ 结论：从 nx-nx 里跑 `npm trust`，第一次 2FA 挑战就会以 `E401`/`EOTP` 失败，Playwright 根本插不上手。

## 可行方案

| 方案 | 做法 | 代价 | 判断 |
| --- | --- | --- | --- |
| **A 零改造（推荐先做）** | 终端里循环 `npm trust github <pkg> --file <wf.yml> [--repo owner/repo] --allow-publish -y`；第一次弹系统浏览器确认 2FA，页面勾 **skip 2FA for the next 5 minutes**，窗口内后续命令免 2FA | 每 5 分钟窗口人工点一次；官方建议每条间隔 2s | 立刻可用，不改代码 |
| **B Playwright 接管那一次确认** | `npm config set browser "<包装命令>"`，包装命令把 `authUrl` 交给 nx-nx browser 工作流（持久 session 存 npmjs.com 登录态）自动点确认 | **必须先补 TTY**（`runScript` 加 `stdio: 'inherit'`，或引入 node-pty）；且仍需人工过一次账号 2FA | 待改造项，本轮未做 |
| **C 绕开 CLI** | 在已登录的浏览器页面内直接 `POST /-/package/<esc>/trust`，body 见上文 | 等于自实现 `npm trust` 的 API 契约，npm 改契约就跟着坏 | 兜底，不建议长期依赖 |

三条路线都绕不开**账号级 2FA 的人工一次确认**（npm 侧要求 2FA 已开启，且 GAT bypass-2FA token 不被接受）。

## 范围盘点：jokelx 名下到底要绑几个包

对 `D:/DevProjects/my/github` 下 12 个 nx 仓做了只读盘点（`npm view <pkg> maintainers`，公开读取，无需登录）：

| 包 | npm 维护者 | 仓库目录 | 发布 workflow | 需要绑定？ |
| --- | --- | --- | --- | --- |
| `nx-kn` | **jokelx** | nx-kn | `npm-publish.yml` | ✅ `--repo On-DevPlan/nx-kn` |
| `nx-ft` | **jokelx** | nx-se | `npm-publish.yml` | ✅ `--repo On-DevPlan/nx-ft` |
| `nx-ce` | **jokelx** | nx-ce | `npm-publish.yml` | ✅ **必须显式 `--repo`**（`package.json` 无 `repository` 字段，GitHub owner 待确认） |
| `nx-bt` | **jokelx** | nx-cd | `release.yml`（**刻意不发 npm**，只传 GitHub Release 附件） | ❌ 无需绑定 |
| `nx-as` / `nx-kv` / `nx-sk` / `nx-rp` / `nx-rh` / `nx-rh-rs` + 平台包（`linux-x64-gnu` / `linux-x64-musl` / `darwin-arm64` / `darwin-x64`） | flowot | 对应各仓 | 各 `npm-publish.yml` / `release-nx-rh-rs.yml` | ❌ 非 jokelx |
| `nx-pn` 系 `@flowot/nx-pn{,-core,-client,-host,-web,-storage,-storage-json,-storage-sqlite,-storage-domain}`（10 个） | flowot | nx-pn | `npm-publish.yml`（单 job 循环发 10 个 tarball） | ❌ 非 jokelx |
| `api-audit` | iosahil（第三方） | nx-pn | `npm-publish.yml` | ❌ 非 jokelx |
| `nx-zz` | — | nx-zz-paper | `npm-publish.yml` | registry 上 **404**（尚未发布） |
| `nx-dm` | — | nx-dm | `release.yml`（已零 token OIDC） | registry 上 **404** |

→ **jokelx 实际只有 3 个包要绑**，不是 #12 估的「约 80 个」（那是 flowot 全量）。

## 绑定时要注意的两处文档矛盾

- `npm trust` 文档：「目前 registry **一个包只支持一个** trust 配置，已存在时创建会报错，
  替换需 `npm trust list` 取 id → `npm trust revoke --id <id>` → 重建」。
- trusted-publishers 文档：「每个包**最多可同时配置 10 个** trusted publisher」。
- 两者矛盾。nx-as 这类有两条发布 workflow（`release.yml` 自动 + `npm-publish.yml` 手动）时需先实测。
  jokelx 三仓都只有一条 `npm-publish.yml`，不受影响（`--file npm-publish.yml` 即可）。

## CI 侧现状（下一轮待改造，本轮未动任何文件）

| 仓 | `id-token: write` | `NODE_AUTH_TOKEN` | node-version | `--provenance` | Trusted Publishing 硬条件 |
| --- | --- | --- | --- | --- | --- |
| nx-kn | ✅ | 仍引用 `secrets.NPM_TOKEN` | 22 | ✅ | Node ≥ 22.14 ✅（22 是浮动主版本，实际取最新 22.x） |
| nx-se（nx-ft） | ✅ | 仍引用 `secrets.NPM_TOKEN` | 22 | ✅ | 同上 |
| nx-ce | ❌ | 仍引用 `secrets.NPM_TOKEN` | **20** | ❌（`npm publish --access public`） | **不满足**：缺 `id-token: write`、Node < 22.14、npm 需 ≥ 11.5.1 |

零 token OIDC 模板见 `D:/DevProjects/my/github/nx-dm/.github/workflows/release.yml`：
`permissions: { contents: read, id-token: write }`、node 24、**不设 `registry-url`**、
publish 步骤 `NODE_AUTH_TOKEN: ''`（注释明确：残留 `.npmrc` / 令牌会覆盖 OIDC 通道并让报错看起来像旧令牌问题）。

## 本轮验证

- 本仓 `git status` 干净，HEAD `fef3917`，分支 `joke-lx/nxkv-nx-nx-13`，worktree `nxkv-nx-nx-13`：**零改动、零提交**。
- `npm whoami` 返回 `401 Unauthorized`（与「token 全失效」一致）；未对 npm 账号做任何写操作。
- 结论全部来自 `npm@11.21.3` / `npm@12.2.3` 源码与官方文档实读，未凭印象推断。
