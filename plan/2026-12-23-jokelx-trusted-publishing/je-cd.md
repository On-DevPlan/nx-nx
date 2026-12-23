# je-cd（仓 `joke-lx/jc`）— Trusted Publishing 改造

- 仓库：`joke-lx/jc`（公开，jokelx 是 admin；**不是** org 仓，是个人仓）
- 包：`je-cd`，npm 维护者 `jokelx <jokelx226129@gmail.com>`，已发 19 个版本，最新 `0.4.0`
- 改造对象：`.github/workflows/npm-publish.yml`（GitHub main，52 行）
- npm 侧：**本轮已绑定**（见第五节）

## 一、现状（实测）

| 项 | 现状 | Trusted Publishing 要求 | 结论 |
| --- | --- | --- | --- |
| `id-token: write` | ✅ 有 | 必须 | ✅ |
| `--provenance` | ✅ 发布步骤有 | 建议有 | ✅ |
| Node | `20` | ≥ 22.14 | ❌ |
| npm | Node 20 自带 10.8.x | ≥ 11.5.1 | ❌ |
| `registry-url` | 有 | 不能有 | ❌ |
| `NODE_AUTH_TOKEN` | 两处 `${{ secrets.NPM_TOKEN }}` | 不能有 | ❌ |
| `repository` 字段 | ✅ `https://github.com/joke-lx/jc.git` | provenance 需要 | ✅ |

和 nx-rt 一样：`id-token` 和 `--provenance` 已经在了，缺的只是 token 通道 + Node 版本。
唯一不同是这仓是 `joke-lx/jc` 个人仓（不是 `On-DevPlan/*`），绑定 `--repo` 用 `joke-lx/jc`。

## 二、目标 workflow（完整文件，可直接覆盖）

`.github/workflows/npm-publish.yml`：

```yaml
name: Publish to npm

# 发布通道：Trusted Publishing（GitHub OIDC，零 token）
#   一次性绑定（需要 npm 账号 2FA）：
#     npx -y npm@11.15.0 trust github je-cd --file npm-publish.yml --repo joke-lx/jc --allow-publish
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
      - name: Checkout
        uses: actions/checkout@v4
        with:
          fetch-depth: 0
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

      - name: Install dependencies
        run: npm ci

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
          echo "::error::真发布必然同样失败。先给 je-cd 配 Trusted Publisher（见本文件头部注释），再重跑本工作流。"
          exit 1

      - name: Check if version exists on npm
        id: npm_check
        run: |
          if npm view je-cd@${{ steps.version.outputs.version }} version >/dev/null 2>&1; then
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
| `setup-node` | `node-version: '20'` + `registry-url` | `node-version: '24'`，删 `registry-url` | Node ≥ 22.14；`registry-url` 写残留 token 槽位 |
| 新增 | — | 升级 npm + OIDC 预检 | Node 20 自带 npm 10.8.x；预检让失败原因可辨 |
| 「Check if version exists」 | `env: NODE_AUTH_TOKEN` | 删除整段 `env` | 公开读不需要认证 |
| 发布步骤 | `npm publish --provenance --access public` + `env` | 保留 `--provenance`，删 `env`，加 `--loglevel verbose` | 零 token |

**保留**的：`id-token: write`、`--provenance`、`npm ci`、tag 逻辑、`contents: write`。

## 四、前置条件

1. **npm 侧绑定**：✅ 本轮已完成（第五节）。若要重新绑：
   ```
   npx -y npm@11.15.0 trust github je-cd --file npm-publish.yml --repo joke-lx/jc --allow-publish
   ```
   - `--file` 只填 `npm-publish.yml`；`--repo` 用 `joke-lx/jc`（个人仓，不是 org）。
   - 本仓没有 GitHub environment，**不要加 `--env`**。
   - 必须真 TTY。
2. **GitHub 侧**：已满足。实测 `default_workflow_permissions = write`、
   `can_approve_pull_request_reviews = true`（注意这两项和 org 仓不一样，但 workflow 内显式
   `id-token: write` 即可，与默认权限无关）。
3. **Node / npm**：Node 20 → 24；npm 由 workflow 升到 latest。
4. **仓库 secret**：`NPM_TOKEN`（2026-06-20）改造后不再被引用，可留可删。

## 五、npm 侧绑定结果（本轮实测）

```
node npm-cli.js trust github je-cd --file npm-publish.yml --repo joke-lx/jc --allow-publish -y
→ Trust configuration created successfully for je-cd with the following settings:
  type: github
  id: d89b2639-072e-49f3-8d2a-c5ba92adb49d
  file: npm-publish.yml
  repository: joke-lx/jc
  permissions: publish, stage publish
```

## 六、apply

1. 在 `joke-lx/jc` 开分支，把第二节 yml 覆盖 `.github/workflows/npm-publish.yml`。
2. 合并后手动触发 `Publish to npm`，看「OIDC 预检」：`Successfully retrieved and set token` = 生效。
3. `NPM_TOKEN` 可留可删。
