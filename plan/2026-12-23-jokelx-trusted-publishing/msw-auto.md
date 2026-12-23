# msw-auto（仓 `joke-lx/msw-auto`）— Trusted Publishing 改造

- 仓库：`joke-lx/msw-auto`（公开，jokelx 是 admin；**不是 fork**，`parent: null`）。
  注意 npm registry 里包元数据的 `repository` 字段还写着 `msw-auto/msw-auto`（404，旧地址），
  实际仓库是 `joke-lx/msw-auto`。
- 包：`msw-auto`，npm 维护者 `jokelx <jokelx226129@gmail.com>`，已发 16 个版本，最新 `2.12.15`
  （但仓库 main 的 `package.json` 已经是 `3.0.0`，即已发版落后于 main，下一次发版会发 3.0.0）。
- 改造对象：`.github/workflows/publish.yml`（GitHub main，30 行，**tag 触发**，**pnpm 发布**）
- npm 侧：**本轮已绑定**（见第五节）

## 一、现状（实测）

这仓是所有 7 个里**唯一用 pnpm 发布**的，且触发方式是 tag 而非 push main。现状：

| 项 | 现状 | Trusted Publishing 要求 | 结论 |
| --- | --- | --- | --- |
| `id-token: write` | ✅ 有（job 级 `permissions`） | 必须 | ✅ |
| Node | `20` | ≥ 22.14 | ❌ |
| pnpm | `8`（`pnpm/action-setup@v4` `version: 8`） | pnpm ≥ 10.18（OIDC 支持） | ❌ |
| `registry-url` | 有 | 不能有 | ❌ |
| 发布方式 | `pnpm publish --no-git-checks --access public` | 零 token OIDC | ⚠️ |
| `--provenance` | 无 | 建议有 | ⚠️ |
| 触发 | `push tags: v*` | 无要求 | 保留 |
| `repository` 字段 | ⚠️ 指向 `msw-auto/msw-auto`（404） | provenance 需要正确 URL | ❌ |

关键点：**pnpm 8 不支持 Trusted Publishing 的 OIDC 换票**（那是在 pnpm 10.18 附近才加的）。
所以这仓不能像其它仓那样只删 token——必须把 pnpm 升到 10.18+，并把 `pnpm publish` 换成走 OIDC 的形式。
npm 侧绑定本身对 pnpm 是同一套（npm trust 是 npm 包级的，与发布工具无关），但**发布这一步必须由支持 OIDC 的 pnpm 来执行**。

> 说明：本机实测 pnpm 12.30.1 的 CHANGELOG 里已确认支持 OIDC trusted publishing。
> 这里保守起见写 `pnpm/action-setup@v4` `version: 10.18.0`（我能确认的下界），
> 若要用最新稳定版改 `version: 12.30.1` 亦可。以 ≥ 10.18 为准。

## 二、目标 workflow（完整文件，可直接覆盖）

`.github/workflows/publish.yml`：

```yaml
# CD - Publish to npm on version tags（Trusted Publishing / GitHub OIDC / 零 token）
name: Publish

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:

jobs:
  publish:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write

    steps:
    - uses: actions/checkout@v4

    - uses: pnpm/action-setup@v4
      with:
        # pnpm 8 不支持 OIDC 换票；升到支持 trusted publishing 的版本（≥ 10.18）。
        version: 10.18.0

    - name: Use Node.js
      uses: actions/setup-node@v4
      with:
        node-version: '24'
        # 不设 registry-url：pnpm 也会读它写出的 .npmrc，残留令牌会覆盖 OIDC 通道。
        cache: 'pnpm'

    - run: pnpm install --ignore-scripts
    - run: pnpm build

    - name: OIDC 预检（Trusted Publishing；不打印令牌本体）
      run: |
        set -u
        if [ -z "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ] || [ -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" ]; then
          echo "::error::OIDC 环境缺失（检查 permissions: id-token: write）"
          exit 1
        fi

        OUT=$(pnpm publish --provenance --no-git-checks --access public --dry-run --loglevel verbose 2>&1 || true)
        echo "$OUT" | grep -E 'oidc|provenance|Successfully|error' | sed 's/^/  /' | head -40

        if echo "$OUT" | grep -q 'Successfully retrieved and set token'; then
          echo "OIDC 换票: 成功 —— trusted publisher 已生效"
          exit 0
        fi

        echo "::error::OIDC 换票失败，未见 Successfully retrieved and set token"
        echo "::error::先给 msw-auto 配 Trusted Publisher（见本文件头部注释），再重跑。"
        exit 1

    - name: Publish to npm
      run: pnpm publish --provenance --no-git-checks --access public --loglevel verbose
```

## 三、改动清单（相对 GitHub main）

| 位置 | 原 | 改后 | 为什么 |
| --- | --- | --- | --- |
| `on:` | 只有 `push tags: v*` | 加 `workflow_dispatch:` | 绑定完手动触发跑一次预检即可验证 |
| `pnpm/action-setup` | `version: 8` | `version: 10.18.0`（或更高） | pnpm 8 无 OIDC 支持，≥10.18 才有 |
| `setup-node` | `node-version: '20'` + `registry-url` | `node-version: '24'` + `cache: pnpm`，删 `registry-url` | Node ≥ 22.14；`registry-url` 写残留 token 槽位 |
| 新增 | — | OIDC 预检 | 让失败原因可辨 |
| 发布步骤 | `pnpm publish --no-git-checks --access public` | `pnpm publish --provenance --no-git-checks --access public --loglevel verbose` | 加 provenance + verbose |

**保留**的：`id-token: write`（job 级）、`--no-git-checks`、tag 触发、`--access public`。

### 必须同时改 package.json 的 `repository` 字段

main 的 `package.json` 里 `repository.url` 还指着已 404 的旧地址 `msw-auto/msw-auto`。
provenance 会拿这个字段做签名校验，错地址会失败。改成：

```json
"repository": {
  "type": "git",
  "url": "git+https://github.com/joke-lx/msw-auto.git"
}
```

## 四、前置条件

1. **npm 侧绑定**：✅ 本轮已完成（第五节）。若要重新绑：
   ```
   npx -y npm@11.15.0 trust github msw-auto --file publish.yml --repo joke-lx/msw-auto --allow-publish
   ```
   - `--file` 只填 `publish.yml`；`--repo` 用 `joke-lx/msw-auto`（不是已 404 的 `msw-auto/msw-auto`）。
   - 本仓没有 GitHub environment，**不要加 `--env`**。
2. **GitHub 侧**：已满足。实测 `default_workflow_permissions = read`、
   `can_approve_pull_request_reviews = false`；job 级 `id-token: write`。
3. **Node / pnpm**：Node 20 → 24；pnpm 8 → 10.18+。
4. **package.json `repository`**：**必改**（见第三节），否则 provenance 会失败。

## 五、npm 侧绑定结果（本轮实测）

```
node npm-cli.js trust github msw-auto --file publish.yml --repo joke-lx/msw-auto --allow-publish -y
→ Trust configuration created successfully for msw-auto with the following settings:
  type: github
  id: 19b7d88f-b6da-4c18-b505-9c782bc1f260
  file: publish.yml
  repository: joke-lx/msw-auto
  permissions: publish, stage publish
```

## 六、apply

1. 在 `joke-lx/msw-auto` 开分支，把第二节 yml 覆盖 `.github/workflows/publish.yml`，
   并在 `package.json` 改 `repository.url`。
2. 合并后手动触发 `Publish`（workflow_dispatch），看「OIDC 预检」：`Successfully retrieved and set token` = 生效。
3. 这仓没有 `NPM_TOKEN` secret（原本就是无 token 的 pnpm 发布，只是没有 OIDC 也没 provenance），
   无需清理 secret，但**旧的 `pnpm publish` 靠 `.npmrc.json` 里的什么？** 需在 apply 时确认
   `.npmrc.json` 没有残留认证槽位（仓库根目录有 `.npmrc.json` 和 `.pnpmrc.json`，非标准文件名，
   不是 pnpm 默认读取的 `.npmrc`，但值得核对一眼）。
