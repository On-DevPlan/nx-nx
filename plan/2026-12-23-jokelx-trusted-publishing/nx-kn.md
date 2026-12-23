# nx-kn（npm 包 `nx-kn`）— Trusted Publishing 改造

- 仓库：`On-DevPlan/nx-kn`（公开，jokelx 是 admin）
- 包：`nx-kn`，npm 维护者 `jokelx <jokelx226129@gmail.com>`
- 改造对象：`.github/workflows/npm-publish.yml`（GitHub main @ `0ce1230`）
- 现状（实测）：`id-token: write` ✅、Node `22`（浮动，取最新 22.x）✅、
  但 **仍带 `registry-url` + 两处 `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`** ❌
- 结论：缺 npm 侧绑定 + 残留 token 通道。OIDC 换票会被残留 token 覆盖。

## 一、与 #13 调研不同的现场

1. **本仓 CI 现在整体是坏的，且原因与 npm 无关**：
   GitHub main 的 `package.json` **没有 `packageManager` 字段**，
   `pnpm/action-setup@v4` 直接报 `Error: No pnpm version is specified.`，
   所以 2026-12-23 的 `CI` 与 `Publish to npm` 两条流水线都在 **setup 阶段**就失败（run `51268556247`，head `0ce1230`）。
   → 改造必须同时补 `packageManager`，否则改完 OIDC 也跑不到发布那一步。
2. **本地检出 `D:\DevProjects\my\github\nx-kn` 是脏的且落后于 main**：
   本地 `package.json` 有 `packageManager: pnpm@10.33.0`、有 `test:pipeline` 脚本，
   但 GitHub main 的 `package.json` 两样都没有（scripts 只有 start/dev/dev:serve/link:local/unlink:local/
   gen:actions/gen:api/gen:dart/gen/build/typecheck/lint/test:smoke/test:unit/check:lines/test）。
   本地工作区还有未提交改动（`bin/kn.mjs`、`src/modules/kb/manage.jsx`、
   `src/web/frontend/components/ui.jsx`、`src/web/frontend/style/row.css`、`.tmp-f.txt`）。
   → **补丁以 GitHub main 为准，不要拿本地文件当基线。**
3. main 上的 `npm-publish.yml` **没有** `test:pipeline` 那一步（本地有），
   也没有 `NX_KN_PIPELINE_MODEL` 环境变量——#13 引用的版本是本地检出的。

## 二、目标 workflow（完整文件，可直接覆盖）

`.github/workflows/npm-publish.yml`：

```yaml
name: Publish to npm

# 发布通道：Trusted Publishing（GitHub OIDC，零 token）
#   npm 已限制「绕过 2FA 的 token」直接发布；替代方案是在 npmjs.com 给包配 Trusted Publisher。
#   一次性绑定（需要 npm 账号 2FA）：
#     npx -y npm@11.15.0 trust github nx-kn --file npm-publish.yml --repo On-DevPlan/nx-kn --allow-publish
#   配好后本流水线不需要任何 NPM_TOKEN 秘密。
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write   # 打 tag 需要
  id-token: write   # Trusted Publishing 换票需要（OIDC）

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          token: ${{ secrets.GITHUB_TOKEN }}

      - uses: pnpm/action-setup@v4
        with:
          # main 的 package.json 没有 packageManager，action-setup 会直接失败；
          # 这里显式给版本止血。要根治请在 package.json 里补 "packageManager": "pnpm@10.33.0"。
          version: 10.33.0

      - uses: actions/setup-node@v4
        with:
          # 不设 registry-url：它会生成带 _authToken 的 .npmrc，残留令牌会覆盖 OIDC 通道，
          # 报错看起来仍像旧令牌问题，误导排查方向。
          node-version: '22'
          cache: 'pnpm'

      - run: pnpm install --frozen-lockfile

      # 先装召回引擎：冒烟与全链路流水线都要它，装上才是「与真实机器一致」的条件
      - name: 安装召回引擎 zg
        run: npm install -g @zvec/zvec-grep@0.2.2

      - run: pnpm run build
      - run: pnpm test

      - name: 读版本号
        id: pkg
        run: |
          echo "name=$(node -p "require('./package.json').name")" >> $GITHUB_OUTPUT
          echo "version=$(node -p "require('./package.json').version")" >> $GITHUB_OUTPUT
          echo "tag=v$(node -p "require('./package.json').version")" >> $GITHUB_OUTPUT

      - name: 已存在则跳过（幂等）
        id: check
        run: |
          if git rev-parse "${{ steps.pkg.outputs.tag }}" >/dev/null 2>&1; then
            echo "tag_exists=true" >> $GITHUB_OUTPUT
          else
            echo "tag_exists=false" >> $GITHUB_OUTPUT
          fi
          if npm view ${{ steps.pkg.outputs.name }}@${{ steps.pkg.outputs.version }} version >/dev/null 2>&1; then
            echo "published=true" >> $GITHUB_OUTPUT
          else
            echo "published=false" >> $GITHUB_OUTPUT
          fi

      - name: 打 tag
        if: steps.check.outputs.tag_exists == 'false'
        run: |
          git config user.name  "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git tag -a "${{ steps.pkg.outputs.tag }}" -m "Release ${{ steps.pkg.outputs.tag }}"
          git push origin "${{ steps.pkg.outputs.tag }}"

      - name: 升级 npm（Trusted Publishing 需 npm ≥ 11.5.1）
        # Node 22 自带 npm 10.9.x，不满足要求，必须显式升级。
        run: npm install -g npm@latest

      - name: OIDC 预检（Trusted Publishing；不打印令牌本体）
        # 让 npm 自己走一遍 publish 的取票路径：--dry-run 不落盘、不发布，但 oidc() 照常执行。
        # npm 的 OIDC 换票失败是「静默」的（lib/utils/oidc.js 把异常全 catch 掉，只在 verbose 记一行），
        # 面上只剩 ENEEDAUTH，所以这里用 verbose 把 registry 的真实答复留下来。
        run: |
          set -u
          if [ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ] || [ -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]; then
            echo "::error::OIDC 环境缺失（检查 permissions: id-token: write）"
            exit 1
          fi

          OUT=$(npm publish --dry-run --provenance --access public --loglevel verbose 2>&1 || true)
          echo "$OUT" | grep -E 'npm (notice|verbose) (oidc|publish)|npm error' | sed 's/^/  /' | head -40

          if echo "$OUT" | grep -q 'Successfully retrieved and set token'; then
            echo "npm OIDC 换票: 成功 —— trusted publisher 已生效"
            exit 0
          fi

          REASON=$(echo "$OUT" | grep -oE 'Failed token exchange request with body message: .*' | head -1)
          if [ -z "$REASON" ]; then
            REASON=$(echo "$OUT" | grep -oE 'oidc [^ ]*(Failed|Skipped).*' | head -1)
          fi
          if [ -z "$REASON" ]; then
            REASON=$(echo "$OUT" | grep -m1 -E '^npm error' || echo "取票前就失败了，未见 oidc 相关日志")
          fi

          if [ "${{ github.event_name }}" = "workflow_dispatch" ] || [ "${{ steps.check.outputs.published }}" = "false" ]; then
            echo "::error::npm OIDC 换票失败：${REASON}"
            echo "::error::真发布必然同样失败。先给 ${{ steps.pkg.outputs.name }} 配 Trusted Publisher（见本文件头部注释），再重跑本工作流。"
            exit 1
          fi
          echo "::warning::npm OIDC 换票失败：${REASON} —— 本次版本已发布，不阻断；但下次发版会失败，需先配好 Trusted Publisher"

      - name: 发布（OIDC，无 token）
        if: steps.check.outputs.published == 'false'
        run: npm publish --provenance --access public --loglevel verbose
```

## 三、改动清单（相对 GitHub main `0ce1230`）

| 位置 | 原 | 改后 | 为什么 |
| --- | --- | --- | --- |
| `on:` | 只有 `push: branches: [main]` | 加 `workflow_dispatch:` | 绑定完不必等下次发版，手动触发跑一次 OIDC 预检就能验证 |
| `pnpm/action-setup@v4` | 无 `with:` | `version: 10.33.0` | main 缺 `packageManager`，现在 setup 就失败 |
| `setup-node` | `registry-url: 'https://registry.npmjs.org'` | 删除 | 它写出的 `.npmrc` 带 `_authToken` 槽位，残留令牌会覆盖 OIDC 通道 |
| 「已存在则跳过」 | `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` | 删除整段 `env` | 幂等检查是公开读，不需要认证 |
| 发布步骤 | `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` | 删除整段 `env` | Trusted Publishing 零 token 的核心 |
| 新增 | — | 升级 npm + OIDC 预检 | Node 22 自带 npm 10.9.x，低于 11.5.1；预检让失败原因一眼可辨 |

**没有改**的：触发条件（仍是 push main）、tag 逻辑、测试步骤、`contents: write`
（打 tag 需要，`GITHUB_TOKEN` 默认权限是 read，`contents: write` 必须显式保留）。

## 四、前置条件

1. **npm 侧绑定**（需要 npm 账号 2FA，一次性）：
   ```
   npx -y npm@11.15.0 trust github nx-kn --file npm-publish.yml --repo On-DevPlan/nx-kn --allow-publish
   ```
   - `--file` 只填**文件名**（`npm-publish.yml`），不是路径；`--repo` 用 `owner/repo`。
   - 本仓没有 GitHub environment，**不要加 `--env`**。
   - 本机 npm 10.9.8 没有 `trust` 子命令，必须 `npx npm@11.15.0`（或更新）。
   - 必须在**真 TTY** 里跑：npm 的 web-OTP 换票要求 `process.stdin.isTTY && process.stdout.isTTY`，
     管道 / CI 里第一次 2FA 挑战就直接抛 `EOTP`。
2. **GitHub 侧**：已满足。实测 `default_workflow_permissions = read`、
   `can_approve_pull_request_reviews = false`；workflow 内显式写了 `id-token: write`，与默认权限无关。
   仓库 secret `NPM_TOKEN`（2026-12-11 更新）改造后不再被引用，可留可删。
3. **Node / npm**：Node ≥ 22.14（本仓 `node-version: '22'` 是浮动主版本，取最新 22.x ✅）；
   npm ≥ 11.5.1 → 由 workflow 里 `npm install -g npm@latest` 保证。
4. **packageManager**（强烈建议）：在 `package.json` 补
   `"packageManager": "pnpm@10.33.0"`，与 `ci.yml` 保持一致；否则 `ci.yml` 那条流水线
   仍会因同一个原因失败（`ci.yml` 用的也是无 `with` 的 `pnpm/action-setup@v4`）。

## 五、apply

1. 在 `On-DevPlan/nx-kn` 开分支，把第二节的 yml 覆盖 `.github/workflows/npm-publish.yml`。
2. 同时给 `package.json` 补 `packageManager`（见上）。
3. 先完成 npm 侧绑定（第四节 1），否则预检会硬失败。
4. 手动触发 `Publish to npm`（workflow_dispatch），看「OIDC 预检」那步的结论：
   `Successfully retrieved and set token` = 绑定生效；否则按它打印的 registry 答复排查。
