# nx-ce（npm 包 `nx-ce`）— Trusted Publishing 改造

- 仓库：`On-DevPlan/nx-ce`（公开，jokelx 是 admin）。
  **注意**：`joke-lx/nx-ce` 会 301 重定向到 `On-DevPlan/nx-ce`；
  本地检出 `D:\DevProjects\my\github\nx-ce` 的 `origin` 仍写着 `git@github.com:joke-lx/nx-ce.git`（能推，GitHub 会转），
  但 **npm 绑定里的 `--repo` 必须写 `On-DevPlan/nx-ce`**（OIDC 的 claims 用真实仓库名）。
- 包：`nx-ce`，npm 维护者 `jokelx <jokelx226129@gmail.com>`，已发 28 个版本，最新 `0.2.20`
- 改造对象：`.github/workflows/npm-publish.yml`（GitHub main，55 行）
- npm 侧：**本轮已绑定**（见第五节）

## 一、现状（实测）

| 项 | 现状 | Trusted Publishing 要求 | 结论 |
| --- | --- | --- | --- |
| `id-token: write` | **缺**（只有 `contents: write`） | 必须 | ❌ |
| Node | `20` | ≥ 22.14 | ❌ |
| npm | Node 20 自带 10.8.x | ≥ 11.5.1 | ❌ |
| `registry-url` | 有 | 不能有（会写带 token 槽位的 `.npmrc`） | ❌ |
| `NODE_AUTH_TOKEN` | 两处 `${{ secrets.NPM_TOKEN }}` | 不能有 | ❌ |
| `--provenance` | **无**（`npm publish --access public`） | 建议有 | ⚠️ |
| 默认分支权限 | `default_workflow_permissions = read` | 显式 `id-token: write` 即可 | ✅ |
| 仓库 secret | `NPM_TOKEN`（2026-06-06） | 改造后不再引用 | — |

这是三个仓里差距最大的一个：三项硬条件全缺。
最近一次成功发布是 2026-06-10（当时 token 还有效），之后没有再发过。

## 二、目标 workflow（完整文件，可直接覆盖）

`.github/workflows/npm-publish.yml`：

```yaml
name: Publish to npm

# 发布通道：Trusted Publishing（GitHub OIDC，零 token）
#   一次性绑定（需要 npm 账号 2FA）：
#     npx -y npm@11.15.0 trust github nx-ce --file npm-publish.yml --repo On-DevPlan/nx-ce --allow-publish
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write   # 自动 bump 版本后要推回 main，需要写
  id-token: write   # Trusted Publishing 换票需要（OIDC）

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          token: ${{ secrets.GITHUB_TOKEN }}

      - uses: actions/setup-node@v4
        with:
          # Node 20 不满足 Trusted Publishing 的 ≥22.14；Node 24 自带 npm 11.21.3，仍低于 11.5.1? 不——
          # 11.21.3 ≥ 11.5.1 已满足，但下面仍显式升到 latest 以免 runner 镜像漂移。
          # 不设 registry-url：它写出的 .npmrc 带 _authToken 槽位，残留令牌会覆盖 OIDC 通道。
          node-version: '24'

      - name: Auto bump patch version
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          npm version patch -m "chore: bump version to %s [skip ci]"
          git push origin main
          git push origin --tags

      - name: Get version
        id: version
        run: |
          VERSION=$(node -p "require('./package.json').version")
          echo "version=$VERSION" >> $GITHUB_OUTPUT
          echo "tag=v$VERSION" >> $GITHUB_OUTPUT

      - name: Check if version exists on npm
        id: npm_check
        run: |
          VERSION="${{ steps.version.outputs.version }}"
          if npm view nx-ce@$VERSION >/dev/null 2>&1; then
            echo "published=true" >> $GITHUB_OUTPUT
          else
            echo "published=false" >> $GITHUB_OUTPUT
          fi

      - name: 升级 npm（Trusted Publishing 需 npm ≥ 11.5.1）
        run: npm install -g npm@latest

      - name: OIDC 预检（Trusted Publishing；不打印令牌本体）
        # npm 的 OIDC 换票失败是「静默」的（lib/utils/oidc.js 把异常全 catch 掉，只在 verbose 记一行），
        # 面上只剩 ENEEDAUTH。用 --dry-run 让 npm 自己走一遍取票路径，verbose 留下 registry 的真实答复。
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

          if [ "${{ github.event_name }}" = "workflow_dispatch" ] || [ "${{ steps.npm_check.outputs.published }}" = "false" ]; then
            echo "::error::npm OIDC 换票失败：${REASON}"
            echo "::error::真发布必然同样失败。先给 nx-ce 配 Trusted Publisher（见本文件头部注释），再重跑本工作流。"
            exit 1
          fi
          echo "::warning::npm OIDC 换票失败：${REASON} —— 本次版本已发布，不阻断；但下次发版会失败，需先配好 Trusted Publisher"

      - name: Publish to npm
        if: steps.npm_check.outputs.published == 'false'
        run: npm publish --provenance --access public --loglevel verbose
```

## 三、改动清单（相对 GitHub main）

| 位置 | 原 | 改后 | 为什么 |
| --- | --- | --- | --- |
| `on:` | 只有 `push: branches: [main]` | 加 `workflow_dispatch:` | 绑定后手动触发即可验证，不必等下次 push |
| `permissions:` | `contents: write` | 加 `id-token: write` | OIDC 换票的硬条件 |
| `setup-node` | `node-version: '20'` + `registry-url` | `node-version: '24'`，删 `registry-url` | Node ≥ 22.14；`registry-url` 写的 `.npmrc` 会覆盖 OIDC 通道 |
| 「Check if version exists on npm」 | `env: NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` | 删除整段 `env` | 公开读不需要认证 |
| 发布步骤 | `npm publish --access public` + `env: NODE_AUTH_TOKEN` | `npm publish --provenance --access public --loglevel verbose`，删 `env` | 零 token + 留 provenance |
| 新增 | — | 升级 npm + OIDC 预检 | Node 24 自带 npm 11.21.3 已满足 ≥11.5.1，显式升 latest 防镜像漂移；预检让失败原因可辨 |

**保留**的：`Auto bump patch version`（这仓靠 CI 自动 bump，删了会发不出新版）、
`contents: write`（bump 后要推回 main）、tag 推送、`[skip ci]` 标记。

> ⚠️ **workflow_dispatch 与自动 bump 的相互作用**：手动触发时 `Auto bump patch version` 也会跑，
> 会在 main 上多打一个 patch commit + tag。若只想验证 OIDC 而不想发版，
> 请在手动触发前确认 `package.json` 的版本已等于 npm 上的最新版本——
> 此时 `published=true`，预检降级为 warning、发布步骤跳过（但 bump 那步仍会推一个 commit）。

## 四、前置条件

1. **npm 侧绑定**：✅ 本轮已完成（第五节）。若要重新绑：
   ```
   npx -y npm@11.15.0 trust github nx-ce --file npm-publish.yml --repo On-DevPlan/nx-ce --allow-publish
   ```
   - `--repo` 必须是 **`On-DevPlan/nx-ce`**（不是 `joke-lx/nx-ce`，后者只是重定向别名）。
   - 本仓没有 GitHub environment，**不要加 `--env`**。
   - 必须真 TTY（npm web-OTP 换票要求 `stdin/stdout` 都是 TTY）。
2. **GitHub 侧**：已满足。实测 `default_workflow_permissions = read`、
   `can_approve_pull_request_reviews = false`；workflow 内显式 `id-token: write` 即可。
3. **Node / npm**：Node 20 → 24；npm 由 workflow 升到 latest。
4. **本地检出**：`D:\DevProjects\my\github\nx-ce` 工作区干净（只有未跟踪的 `.claude/`），
   HEAD `832bbaa`，与 main 一致——这仓的本地文件可以当基线用。
   但 `origin` 是 `joke-lx/nx-ce`，与绑定里的 `On-DevPlan/nx-ce` 不一致，建议顺手改成 org 地址。

## 五、npm 侧绑定结果（本轮实测）

```
node npm-cli.js trust github nx-ce --file npm-publish.yml --repo On-DevPlan/nx-ce --allow-publish -y
→ Trust configuration created successfully for nx-ce with the following settings:
  type: github
  id: a39f05d6-5c57-4781-87c2-d4ed5a2efe4c
  file: npm-publish.yml
  repository: On-DevPlan/nx-ce
  permissions: publish, stage publish
```

（npm 11.15.0 的 `--allow-publish` 实际写入的 permissions 是 `publish, stage publish`，
与 nx-ft 那条原有记录一致，属 CLI 行为，不是多配了什么。）

## 六、apply

1. 在 `On-DevPlan/nx-ce` 开分支，把第二节的 yml 覆盖 `.github/workflows/npm-publish.yml`。
2. 合并后手动触发 `Publish to npm`（workflow_dispatch），看「OIDC 预检」那步：
   `Successfully retrieved and set token` = 绑定生效。
3. 仓库 secret `NPM_TOKEN`（2026-06-06）不再被引用，可留可删。
