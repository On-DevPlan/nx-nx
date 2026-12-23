# nx-rt（npm 包 `nx-rt`，仓 `On-DevPlan/mn-rt`）— Trusted Publishing 改造

- 仓库：`On-DevPlan/mn-rt`（公开，jokelx 是 admin）
- 包：`nx-rt`，npm 维护者 `jokelx <jokelx226129@gmail.com>`，已发 33 个版本，最新 `0.9.7`
- 改造对象：`.github/workflows/fuck-npm.yml`（GitHub main，发布主包 `client/`，`working-directory: client`）
- npm 侧：**本轮已绑定**（见第五节）

## 一、现状（实测）

`fuck-npm.yml` 是这个仓里**最接近** OIDC 的一个：`id-token: write` 和 `--provenance` 都已经有了，
缺的只是残留 token 通道和 Node 版本。差距如下：

| 项 | 现状 | Trusted Publishing 要求 | 结论 |
| --- | --- | --- | --- |
| `id-token: write` | ✅ 有 | 必须 | ✅ |
| `--provenance` | ✅ 发布步骤有 | 建议有 | ✅ |
| Node | `20` | ≥ 22.14 | ❌ |
| npm | Node 20 自带 10.8.x | ≥ 11.5.1 | ❌ |
| `registry-url` | 有 | 不能有 | ❌ |
| `NODE_AUTH_TOKEN` | 两处 `${{ secrets.NPM_TOKEN }}` | 不能有 | ❌ |
| `working-directory: client` | ✅ 有（`defaults.run`） | 与包名/绑定无关，保留 | ✅ |
| `repository` 字段 | ✅ `directory: client` | provenance 需要 | ✅ |

> ⚠️ 这个仓还有 4 个 `@ondevplann/input-agent-*` 平台分包（rust 二进制），它们**不在本工作流范围**，
> 按 mn-rt 版本纪律手动发布。本轮只处理 `client/` 下的主包 `nx-rt`，**不要**把平台分包塞进同一个 workflow。

## 二、目标 workflow（完整文件，可直接覆盖）

`.github/workflows/fuck-npm.yml`：

```yaml
# npm 自动发布：push 到 main → 自动打 tag + npm publish（带 provenance 签名）。
#
# 发布对象：client/ 下的主包 nx-rt（原 @ondevplann/remotetype，2026-10-11 改名）。
# 平台分包 @ondevplann/input-agent-* 不在本工作流范围（rust 二进制变更时手动发布）。
#
# 发布通道：Trusted Publishing（GitHub OIDC，零 token）
#   一次性绑定（需要 npm 账号 2FA）：
#     npx -y npm@11.15.0 trust github nx-rt --file fuck-npm.yml --repo On-DevPlan/mn-rt --allow-publish
#   配好后本流水线不需要任何 NPM_TOKEN 秘密。

name: Publish to npm

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write    # 写 tag 需要；不要省
  id-token: write    # Trusted Publishing 换票需要（OIDC）

defaults:
  run:
    working-directory: client   # 主包在 client/ 子目录

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
        with:
          fetch-depth: 0              # 必须 0，tag 检测需要完整历史
          token: ${{ secrets.GITHUB_TOKEN }}

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          # 不设 registry-url：它写出的 .npmrc 带 _authToken 槽位，残留令牌会覆盖 OIDC 通道。
          node-version: '24'

      - name: 升级 npm（Trusted Publishing 需 npm ≥ 11.5.1）
        run: npm install -g npm@latest

      - name: Get version
        id: version
        run: |
          VERSION=$(node -p "require('./package.json').version")
          echo "version=$VERSION" >> $GITHUB_OUTPUT
          echo "tag=v$VERSION" >> $GITHUB_OUTPUT

      - name: Check if tag exists
        id: check_tag
        run: |
          if git rev-parse "${{ steps.version.outputs.tag }}" >/dev/null 2>&1; then
            echo "exists=true" >> $GITHUB_OUTPUT
          else
            echo "exists=false" >> $GITHUB_OUTPUT
          fi

      - name: Create and push tag
        if: steps.check_tag.outputs.exists == 'false'
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git tag -a "${{ steps.version.outputs.tag }}" -m "Release ${{ steps.version.outputs.tag }}"
          git push origin "${{ steps.version.outputs.tag }}"

      - name: OIDC 预检（Trusted Publishing；不打印令牌本体）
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
          echo "::error::npm OIDC 换票失败：${REASON}"
          echo "::error::真发布必然同样失败。先给 nx-rt 配 Trusted Publisher（见本文件头部注释），再重跑本工作流。"
          exit 1

      - name: Check if version exists on npm
        id: npm_check
        run: |
          PKG_NAME=$(node -p "require('./package.json').name")
          if npm view "$PKG_NAME@${{ steps.version.outputs.version }}" version >/dev/null 2>&1; then
            echo "published=true" >> $GITHUB_OUTPUT
          else
            echo "published=false" >> $GITHUB_OUTPUT
          fi

      - name: Publish to npm
        if: steps.npm_check.outputs.published == 'false'
        run: npm publish --provenance --access public --loglevel verbose
```

## 三、改动清单（相对 GitHub main）

| 位置 | 原 | 改后 | 为什么 |
| --- | --- | --- | --- |
| `on:` | 只有 `push: branches: [main]` | 加 `workflow_dispatch:` | 绑定完手动触发跑一次预检即可验证 |
| `setup-node` | `node-version: '20'` + `registry-url` | `node-version: '24'`，删 `registry-url` | Node ≥ 22.14；`registry-url` 会写残留 token 槽位 |
| 新增 | — | 升级 npm + OIDC 预检 | Node 20 自带 npm 10.8.x；预检让失败原因可辨 |
| 「Check if version exists」 | `env: NODE_AUTH_TOKEN` | 删除整段 `env` | 公开读不需要认证 |
| 发布步骤 | `npm publish --provenance --access public` + `env` | 保留 `--provenance`，删 `env`，加 `--loglevel verbose` | 零 token |

**保留**的：`id-token: write`、`--provenance`、`working-directory: client`、tag 幂等逻辑、`contents: write`。
这仓的 OIDC 硬条件本来就在，只是被 token 通道盖住了。

## 四、前置条件

1. **npm 侧绑定**：✅ 本轮已完成（第五节）。若要重新绑：
   ```
   npx -y npm@11.15.0 trust github nx-rt --file fuck-npm.yml --repo On-DevPlan/mn-rt --allow-publish
   ```
   - `--file` 只填文件名 `fuck-npm.yml`；`--repo` 用 `On-DevPlan/mn-rt`。
   - 本仓没有 GitHub environment，**不要加 `--env`**。
   - 必须真 TTY（npm web-OTP 换票要求 `stdin/stdout` 都是 TTY）。
2. **GitHub 侧**：已满足。实测 `default_workflow_permissions = read`、
   `can_approve_pull_request_reviews = false`；workflow 内显式 `id-token: write`。
3. **Node / npm**：Node 20 → 24；npm 由 workflow 升到 latest。
4. **平台分包**：`@ondevplann/input-agent-*` 与主包 `nx-rt` 是不同 npm 包、不同发布路径，
   本工作流只发 `client/` 主包，平台分包的发布不受本改造影响。

## 五、npm 侧绑定结果（本轮实测）

```
node npm-cli.js trust github nx-rt --file fuck-npm.yml --repo On-DevPlan/mn-rt --allow-publish -y
→ Trust configuration created successfully for nx-rt with the following settings:
  type: github
  id: ac92ccc8-92db-4b95-bb8b-ae628aba499e
  file: fuck-npm.yml
  repository: On-DevPlan/mn-rt
  permissions: publish, stage publish
```

## 六、apply

1. 在 `On-DevPlan/mn-rt` 开分支，把第二节 yml 覆盖 `.github/workflows/fuck-npm.yml`。
2. 合并后手动触发 `Publish to npm`（workflow_dispatch），看「OIDC 预检」：`Successfully retrieved and set token` = 生效。
3. 仓库 secret `NPM_TOKEN`（2026-10-14 更新）改造后不再被引用，可留可删。
