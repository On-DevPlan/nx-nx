# js-controller

一个 `node main.js` 管完整条本地启动链：起 server → JS 探活阻塞 → 跑 client 请求 →
一轮一目录归档。纯 JS、零依赖，产物只落 `.tool/js-controller`。

## 核心设计

- **唯一主控**：`main.js` 是唯一入口，server 与 client 都由它编排；`shared/` 只是库，
  `scripts/` 只是维护工具，不允许再出现第二个启动器。
- **源码与结果分家**：
  - `clients/<名字>/<版本>.js`、`server/<版本>.js` 是源码；
  - `runs/latest/` 是**当前运行轮**，实时写入（脚本快照 + 日志 + summary）；
    一轮结束后整目录复制到 `runs/<时间戳>/` 归档，latest 继续保留最新一轮。
    源码目录里永远不出现运行日志。
- **server 是一棵子进程**：`main.js` 用子进程起 server，stdout/stderr 重定向到本轮
  `server.log`；主控退出后 server 继续存活，下一轮可复用。Windows 的 `mvn.cmd`
  由 `shared/supervisor.js` 经 `cmd.exe` 代理，保证日志不丢。
- **refresh 两种语义**：默认 `true` 先按端口杀旧 server 再起，拿到完整本轮日志；
  `--no-refresh` 则探活通过就复用，summary 标记 `reused` 与同一 PID。
- **client 是「一个请求一个文件」**：业务只调 `ctx.http`，请求行 / 响应 / 失败由
  `shared/http.js` 统一写日志；每个 client 有独立 `logs/<client>.log`，同时双写
  `clients.log` 时间线。
- **版本就是文件名**：`latest.js` / `v1.js` / `v2.js`。配置 key 为
  `client名@版本`（`ping@latest`、`ping@v1`），每次 `node main.js` 自动扫目录补新版本
  （默认 0）；`old*` 开头的文件是归档版本，不登记进配置，只能 `--client` 临时回跑。
- **不覆盖**：overlay 生成允许项目目录非空，但预检全部目标文件，有同名文件就整体
  拒绝；版本号也做路径校验，不能跑出控制器目录。
- **overlay 模板**：只有 `files/` 顶层恰好一个目录（本模板是 `.tool/`）才允许这种
  创建方式；多个顶层目录/文件的模板仍要求空目录，避免污染项目根。

## 请求日志

默认 `REQUEST_LOG: 'structured'`：每次请求在 `logs/<client>.log` 里写成一段完整
HTTP 交换，整段纯文本，可直接复制给别人复现：

- 请求行 / 请求头 / 请求体；
- 响应状态行 / 响应头 / 响应体；
- `# url`、`# template`、`# params`、`# query`、`# curl`；
- JSON body **递归 pretty**：请求体和响应体都按标准 JSON 展开，每一层每个字段一行
  （不是只展开第一层）；`# curl` 也改成多行续行、body 同样 pretty，截图不需要横向拖动；
  curl 里的 `content-length` 会省略（pretty 后长度变了，由 curl 自己算）；
- 每个请求有编号（`# id: req-001`），请求头带 `x-request-id`；
  响应有同名头时记 `# response id`。

`config/env.js` 可调：

| 变量 | 默认 | 说明 |
|---|---|---|
| `REQUEST_LOG` | `structured` | `line` = 退回原来的单行 `→ / ←` 摘要 |
| `REQUEST_LOG_PRETTY_JSON` | `true` | JSON body 递归展开，每个字段一行 |
| `REQUEST_LOG_JSON` | `false` | 额外写一行 `# JSON:` 机器记录；默认关，避免一行 JSON |
| `REQUEST_LOG_ESCAPE_NEWLINES` | `false` | 额外输出一行把真实换行转成 `\n` 的 body；默认关 |
| `REQUEST_LOG_BODY_LIMIT` | `0` | body 落日志的字符上限，0 = 不截断 |

路径参数与 query 直接在 client 里写：

```js
ctx.http.get('/orders/:id', { params: { id: 7 }, query: { tag: 'x' } });
```

## 目录

```
.tool/js-controller/
├── main.js                 唯一主控
├── config/
│   ├── env.js              端口 / 探活 / server 命令 / refresh 默认值
│   └── clients.js          client@版本 → 0 / 1
├── clients/<名字>/
│   ├── latest.js           默认版本（一个请求一个文件）
│   ├── v1.js  v2.js        历史版本（文件名即版本）
│   └── old-*.js            归档版本（不登记进配置）
├── server/
│   ├── latest.js           当前 server 启动脚本（默认 mvn spring-boot:run）
│   └── v1.js               可选历史版本
├── runs/
│   ├── latest/             当前运行轮，实时写入（脚本快照 + server.log + clients.log + logs/ + summary.json）
│   └── <时间戳>/           每轮完成后的归档副本
├── shared/                 探活 / http / 日志 / 进程 / 目录扫描 / 轮次 / supervisor
└── scripts/
    ├── init.js             幂等初始化、新增 client、版本快照
    └── gen-registry.js     显式触发配置自动登记
```

## 人与 AI 的分工

- **人**：只改 `config/env.js` 和 `config/clients.js` 的 0/1，然后每轮执行
  `node main.js`；最多再用 `--no-refresh` / `--stop`。
- **AI**：新增 client、加版本、归档旧版本、改 server 启动方式、查日志、排错。
  具体实现细节不写死在这份文档里——**按下面的顺序读源码**，比读说明书准。

## 读代码顺序

1. `main.js` —— 一轮的完整生命周期（起/复用 → 探活 → 跑 client → 归档）。
2. `config/env.js` + `config/clients.js` —— 人唯一会碰的两个文件。
3. `shared/index.js` —— 共享能力清单；顺着它看 `probe / http / log / process /
   registry / rounds / config-sync`。
4. `server/latest.js` —— server 命令、端口、探活路径从哪来。
5. `clients/<名字>/latest.js` —— client 契约：默认导出 `run(ctx)`，用 `ctx.http` /
   `ctx.logger`。
6. `scripts/init.js` —— 幂等初始化、`--client`、`--snapshot` 的准确行为。

## 最少要知道的命令

```bash
node main.js                        # 人的每轮启动
node main.js --no-refresh           # 复用已启动的 server
node main.js --stop                 # 按端口关闭
node main.js --list                 # 看 server/client@版本/开关（只读）
node main.js --client ping@v1       # 临时只跑某版本（忽略 0/1）
node scripts/init.js --client 名字  # 新建一个 client 骨架
node scripts/init.js --snapshot ping  # 把 latest 存成 vN
```

日志只看两处：

- `runs/latest/summary.json` —— 本轮结果；
- `runs/latest/server.log`、`runs/latest/logs/<client>.log` —— server 与每个 client
  各自的日志。

更多行为（配置字段、自动登记规则、失败路径、Windows 细节）直接读上面列出的源码文件。
