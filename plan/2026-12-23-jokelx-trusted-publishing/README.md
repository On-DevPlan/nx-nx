# jokelx npm 包 → Trusted Publishing 逐仓盘点 + 改造补丁

> 目标：把 jokelx 名下所有 npm 包从「过期 token」迁移到 npm Trusted Publishing（GitHub OIDC，零 token）。
> 本文档是 nx-nx #14（round 3）的交付物，与 nx-dm 的零 token OIDC 模板、nx-ft 的生产实例对齐。
> 盘点日期：2026-12-23。

## 一、结论速览

- jokelx 名下 **13 个** npm 包（registry 实测）。
- 其中 **7 个**有 GitHub Actions 发包 workflow，**本轮全部绑定完成**（nx-ft 原有，其余 6 个新绑）。
- 其余 6 个没有发包 workflow（4 个 `@ondevplann/input-agent-*` 平台分包手动发 + `db-skill` + `nx-bt`），
  本轮不绑定（没有可绑的 workflow），见「遗留项」。

| 包 | 仓库 | workflow 文件 | npm 绑定 | GitHub 侧 |
| --- | --- | --- | --- | --- |
| `nx-ft` | `On-DevPlan/nx-ft` | `npm-publish.yml` | ✅ 原有 `86ea31b1` | 已零 token OIDC，无需改 |
| `nx-kn` | `On-DevPlan/nx-kn` | `npm-publish.yml` | ✅ 新绑 `744d1ce7` | 缺绑定 + 残留 token + CI 坏 |
| `nx-ce` | `On-DevPlan/nx-ce` | `npm-publish.yml` | ✅ 新绑 `a39f05d6` | 三项硬条件全缺 |
| `nx-rt` | `On-DevPlan/mn-rt` | `fuck-npm.yml` | ✅ 新绑 `ac92ccc8` | id-token/provenance 已有，缺 token 通道 |
| `je-cd` | `joke-lx/jc` | `npm-publish.yml` | ✅ 新绑 `d89b2639` | id-token/provenance 已有，缺 token 通道 |
| `msw-auto` | `joke-lx/msw-auto` | `publish.yml` | ✅ 新绑 `19b7d88f` | pnpm 8 不支持 OIDC，需升 pnpm |
| `@jokelx/nx-sx` | `On-DevPlan/nx-sx` | `npm-publish.yml` | ✅ 新绑 `c4c7f492` | 四缺 + 无 repository 字段 |

npm 绑定 id 都是 npm CLI 返回的原始值，可逐个 `npm trust list <pkg>` 复核。

## 二、逐包盘点

### 完整包清单（13 个，registry 实测）

| # | 包名 | 最新版本 | 有发包 workflow |
| --- | --- | --- | --- |
| 1 | `nx-ft` | 0.8.1 | ✅ |
| 2 | `nx-kn` | 0.4.8 | ✅ |
| 3 | `nx-ce` | 0.2.20 | ✅ |
| 4 | `nx-rt` | 0.9.7 | ✅ |
| 5 | `je-cd` | 0.4.0 | ✅ |
| 6 | `msw-auto` | 2.12.15 | ✅ |
| 7 | `@jokelx/nx-sx` | 0.1.6 | ✅ |
| 8 | `db-skill` | 1.0.2 | ❌（只有 `ci.yml`，无发布） |
| 9 | `nx-bt` | 0.1.0 | ⚠️（`release.yml` 只发 GitHub Release，npm publish 手动） |
| 10 | `@ondevplann/input-agent-win32-x64` | 0.7.10 | ❌（手动） |
| 11 | `@ondevplann/input-agent-linux-x64` | 0.7.10 | ❌（手动） |
| 12 | `@ondevplann/input-agent-darwin-x64` | 0.7.10 | ❌（手动） |
| 13 | `@ondevplann/input-agent-darwin-arm64` | 0.7.10 | ❌（手动） |

### 关键差异点（与 #13 调研不同处，均实测）

1. **nx-ft 已经是零 token OIDC 且已绑定** —— #13 说「nx-ft 要绑」是过期结论，本轮只核实、跳过。见 `nx-ft.md`。
2. **nx-kn 的 CI 现在是坏的**（`package.json` 缺 `packageManager`，`pnpm/action-setup@v4` 直接失败），
   与 npm 无关，但改造必须一并修。见 `nx-kn.md`。
3. **msw-auto 是唯一用 pnpm 发布的**，且 `pnpm/action-setup@v4 version: 8` —— pnpm 8 不支持 OIDC，
   必须升到 10.18+。见 `msw-auto.md`。
4. **@jokelx/nx-sx 的 package.json 没有 `repository` 字段**，`npm publish --provenance` 会失败，改造要补。见 `nx-sx.md`。
5. **msw-auto 的 `repository.url` 指向已 404 的 `msw-auto/msw-auto`**，实际仓库是 `joke-lx/msw-auto`，要改。见 `msw-auto.md`。
6. **nx-bt 的 `release.yml` 注释里已经写了要上 Trusted Publishing**，但目前 npm publish 仍手动（没有 CI 发布 job），
   本轮不绑（没有可绑的 npm 发布 workflow）。见「遗留项」。

## 三、逐仓补丁文件

| 包 | 补丁文件 | 状态 |
| --- | --- | --- |
| `nx-ft` | `nx-ft.md` | 无需改造（已零 token + 已绑定），仅核实记录 |
| `nx-kn` | `nx-kn.md` | 完整 workflow 补丁（含修 CI 坏点） |
| `nx-ce` | `nx-ce.md` | 完整 workflow 补丁 |
| `nx-rt` | `nx-rt.md` | 完整 workflow 补丁 |
| `je-cd` | `je-cd.md` | 完整 workflow 补丁 |
| `msw-auto` | `msw-auto.md` | 完整 workflow 补丁（pnpm 升 10.18+） |
| `@jokelx/nx-sx` | `nx-sx.md` | 完整 workflow 补丁 + package.json 补 repository |

每个补丁文件都是**可直接覆盖的完整 yml**，并含：现状表、改动清单、前置条件、npm 绑定结果、apply 步骤。

## 四、npm 侧绑定结果（本轮实测，逐包）

| 包 | 绑定 id | file | repository | permissions |
| --- | --- | --- | --- | --- |
| `nx-ft` | `86ea31b1-352f-4c43-8ac4-13f9e0abf162`（原有） | npm-publish.yml | On-DevPlan/nx-ft | publish, stage publish |
| `nx-kn` | `744d1ce7-b9a4-4c67-9c30-a2792ea14854`（新） | npm-publish.yml | On-DevPlan/nx-kn | publish, stage publish |
| `nx-ce` | `a39f05d6-5c57-4781-87c2-d4ed5a2efe4c`（新） | npm-publish.yml | On-DevPlan/nx-ce | publish, stage publish |
| `nx-rt` | `ac92ccc8-92db-4b95-bb8b-ae628aba499e`（新） | fuck-npm.yml | On-DevPlan/mn-rt | publish, stage publish |
| `msw-auto` | `19b7d88f-b6da-4c18-b505-9c782bc1f260`（新） | publish.yml | joke-lx/msw-auto | publish, stage publish |
| `je-cd` | `d89b2639-072e-49f3-8d2a-c5ba92adb49d`（新） | npm-publish.yml | joke-lx/jc | publish, stage publish |
| `@jokelx/nx-sx` | `c4c7f492-b88b-4608-9fc1-ab1f5d4b18d3`（新） | npm-publish.yml | On-DevPlan/nx-sx | publish, stage publish |

全部 7 个 **成功**，无失败。绑定方式：`npx -y npm@11.15.0 trust github <pkg> --file <wf> --repo <owner/repo> --allow-publish`，
在真 TTY 里跑（npm web-OTP 换票要求 stdin/stdout 都是 TTY），由主人逐条点 2FA 确认页。
`--allow-publish` 实际写入的 permissions 是 `publish, stage publish`（CLI 行为，与 nx-ft 原有记录一致）。

> 已守规矩：只做「添加 trusted publisher」，没有 publish、没有改包版本、没有 revoke 任何已有 publisher。

## 五、GitHub 侧前置条件核对

| 仓库 | id-token: write | default_workflow_permissions | Node | npm/pnpm | 结论 |
| --- | --- | --- | --- | --- | --- |
| On-DevPlan/nx-ft | ✅ 已有 | read | 24 | npm@latest（workflow 升） | 无需改 |
| On-DevPlan/nx-kn | ✅ 已有 | read | 22 | pnpm 10.33（补丁加）+ npm@latest | 补丁修 |
| On-DevPlan/nx-ce | ❌ 缺 | read | 20 | 自带 10.8 → 补丁升 | 补丁修 |
| On-DevPlan/mn-rt | ✅ 已有 | read | 20 | 自带 10.8 → 补丁升 | 补丁修 |
| joke-lx/jc | ✅ 已有 | **write** | 20 | 自带 10.8 → 补丁升 | 补丁修 |
| joke-lx/msw-auto | ✅ 已有（job 级） | read | 20 | pnpm 8 → 补丁升 10.18+ | 补丁修 |
| On-DevPlan/nx-sx | ❌ 缺 | read | 20 | 自带 10.8 → 补丁升 | 补丁修 |

- 所有 7 个仓库**都没有 GitHub environment**，绑定和 workflow 都**不要加 `--env`**。
- `joke-lx/jc` 的 `default_workflow_permissions = write`、`can_approve_pull_request_reviews = true` 与 org 仓不同，
  但 workflow 内显式 `id-token: write` 即可，不影响。
- 所有仓的 `NPM_TOKEN` secret 在改造后都不再被引用，可留可删（逐仓清单见各补丁文件）。

## 六、apply 步骤（统一）

1. **npm 侧绑定已全部完成**（上表），无需再绑。
2. 逐仓开分支，把对应补丁文件里的完整 yml 覆盖 `.github/workflows/<file>`（`package.json` 有额外改动的：
   nx-sx 补 `repository`、msw-auto 改 `repository.url`、nx-kn 补 `packageManager`）。
3. 合并后手动触发 workflow（`workflow_dispatch`），看「OIDC 预检」那步：
   `Successfully retrieved and set token` = 绑定生效；否则按它打印的 registry 答复排查。
4. 确认无误后删各仓 `NPM_TOKEN` secret（可选）。

## 七、遗留项（本轮不处理，需后续）

1. **`db-skill`**（`joke-lx/db-skill`，最新 1.0.2）：仓库只有 `ci.yml`，没有 npm 发布 workflow，
   所以没有可绑的 workflow。若要上 Trusted Publishing，得先给它加一个 `npm-publish.yml` 发布 job 再绑。
2. **`nx-bt`**（`On-DevPlan/nx-bt`，最新 0.1.0）：`release.yml` 只发 GitHub Release（`softprops/action-gh-release`），
   npm publish 目前是**手动**。文件注释已明确「要上 Trusted Publishing 就把 release job 换成 npm/cli@1 + id-token: write」，
   但这一步没做，本轮不绑。需要后续：加 npm 发布 job → 再 `npm trust github nx-bt`。
3. **`@ondevplann/input-agent-*`（4 个平台分包）**：rust 二进制，按 mn-rt 版本纪律手动发布，不在 CI 范围，
   本轮不处理（绑定它们需要各自的 workflow，目前没有）。
4. **本地检出与 GitHub main 不一致**：nx-se（nx-ft 旧名）本地检出是旧 workflow、nx-kn 本地检出脏且落后 main。
   判断状态只看 GitHub main，见各补丁文件「为什么本地检出看起来还没改」。

## 八、参考实现

- 零 token OIDC 模板：nx-dm 的 `release.yml`（node 24、`NODE_AUTH_TOKEN: ''`、无 registry-url、OIDC 预检）。
- 生产实例：`On-DevPlan/nx-ft` 的 `npm-publish.yml`（run `42064456462` 日志实测 OIDC 换票成功）。
