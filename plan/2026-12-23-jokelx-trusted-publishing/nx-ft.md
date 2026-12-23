# nx-ft（npm 包 `nx-ft`，仓目录 `nx-se`）— 无需改造，只需核实绑定

- 仓库：`On-DevPlan/nx-ft`（公开，jokelx 是 admin）。`On-DevPlan/nx-se` 是同一仓的旧名，GitHub 会 301 到 `nx-ft`。
- 包：`nx-ft`，npm 维护者 `jokelx <jokelx226129@gmail.com>`
- 结论：**GitHub 侧已是零 token OIDC；npm 侧已绑定 Trusted Publisher。本轮不做任何改动。**

## 一、实测证据

### 1. GitHub main 的 workflow 已经是 OIDC 版（与本地检出不同）

`On-DevPlan/nx-ft` 的 `.github/workflows/npm-publish.yml`（GitHub main，118 行）：

- `permissions: { contents: write, id-token: write }` ✅
- `node-version: '24'`，**没有 `registry-url`** ✅
- **全文没有 `NODE_AUTH_TOKEN`**，没有任何 `secrets.NPM_TOKEN` 引用 ✅
- 有 `workflow_dispatch:` 触发 ✅
- 有「升级 npm（Trusted Publishing 需 npm ≥ 11.6）」→ `npm install -g npm@latest` ✅
- 有「OIDC 预检」：用 `npm publish --dry-run --provenance --loglevel verbose` 让 npm 自己走一遍取票路径，
  靠 `Successfully retrieved and set token` 判断成败 ✅
- 发布步骤：`npm publish --provenance --access public --loglevel verbose`，无 env ✅
- 文件头注释里写明了 npm 侧绑定方式（`npm trust github nx-ft --file npm-publish.yml --repo On-DevPlan/nx-ft --allow-publish`）

### 2. CI 日志证明 OIDC 换票成功

`On-DevPlan/nx-ft` 最近一次 `Publish to npm`（run `42064456462`，2026-11-05，head `d766419`，**success**），
12/13 步都是 success，其中第 12 步「OIDC 预检」日志原文：

```
npm verbose oidc Successfully retrieved and set token
npm OIDC 换票: 成功 —— trusted publisher 已生效
```

随后第 13 步发布了 `nx-ft@0.8.1`。

### 3. npm 侧绑定记录（本轮 `trust list` 实测）

```
type: github
id: 86ea31b1-352f-4c43-8ac4-13f9e0abf162
file: npm-publish.yml
repository: On-DevPlan/nx-ft
permissions: publish, stage publish
```

→ 与 workflow 文件名、仓库、权限三项都对得上，**绑定有效且已在用**。

## 二、为什么本地检出看起来「还没改」

`D:\DevProjects\my\github\nx-se`（HEAD `5ce4940`）里的 `npm-publish.yml` 是**旧版**：
Node 22、带 `registry-url`、两处 `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`、没有 OIDC 预检。
本地工作区还有未提交改动（`src/manifest/catalog.json`、`src/studio/layout.css`、`src/studio/views/Catalog.jsx`）。

→ **不要拿本地文件当基线**。判断 nx-ft 的状态只看 GitHub main。
   如果要同步本地检出，`git fetch` + `git pull` 即可（`origin` 指向 `On-DevPlan/nx-ft`）。

## 三、遗留事项

1. 仓库 secret `NPM_TOKEN`（2026-12-09 更新）已无人引用，可留可删；
   若要删：`gh secret delete NPM_TOKEN --repo On-DevPlan/nx-ft`。
2. 本地 `nx-se` 检出的 workflow 是旧版，别用它做参照。
3. 绑定是 2026-11-05 之前就配好的，所以 #13 说「nx-ft 要绑」是**过期结论**——
   实际只有 npm 侧核实这一步需要做，而核实结果是已绑定。

## 四、如果哪天需要重新绑定

```
# 先看现状（必须真 TTY，npm 的 web-OTP 换票要求 stdin/stdout 都是 TTY）
npx -y npm@11.15.0 trust list nx-ft

# 重新绑定（会新建一条；npm 文档说一个包同时只支持一条 trust 配置，
# 已有时创建会报错，需先 revoke 再建）
npx -y npm@11.15.0 trust revoke nx-ft --id=86ea31b1-352f-4c43-8ac4-13f9e0abf162
npx -y npm@11.15.0 trust github nx-ft --file npm-publish.yml --repo On-DevPlan/nx-ft --allow-publish
```

本仓没有 GitHub environment，**不要加 `--env`**。
