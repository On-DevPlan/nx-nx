# js-controller —— 启动控制器模板

把「起 server / 等探活 / 跑 client / 收日志」收进一个 `node main.js`，产物落在：

```
<目标目录>/.tool/js-controller/
```

它和 `server-cli-web` 并列，但定位不同：`server-cli-web` 是一个完整项目骨架；
`js-controller` 是**给已有项目补的一层本地启动编排**，零依赖、纯 JS、能被 agent
直接读懂。企业内网里 agent 的进程管理能力常常不可用，这一层就是兜底。

## 生成

这个模板的产物只有一个顶层目录 `.tool/js-controller`，所以它是 **overlay 模板**：
直接在现有项目根生成即可，不要求空目录，也不会动项目里别的文件。
（引擎的硬规则：只有 `files/` 顶层**恰好一个目录**才允许 overlay；多个目录或
顶层文件一律按普通模板处理，仍要求空目录，避免污染项目根。）

```bash
cd my-app
nx-nx template create js-controller
# 也可以显式指定项目根（默认 = 当前目录）：
# nx-nx template create js-controller --dir <别的项目根>
```

- 允许目标目录非空——这正是「给已有项目补启动器」的常态。
- 生成器只写 `.tool/js-controller/`；如果里面已有同名文件，会**整体拒绝**而不是覆盖。
  要更新就先删掉 `.tool/js-controller`，或在复制来的目录里跑 `node scripts/init.js` 做幂等补齐。

## 生成后

```bash
cd .tool/js-controller
node scripts/init.js --check
node main.js --list
node main.js
```

## 它解决什么

| 需求 | 落点 |
|---|---|
| 用 node 代理 mvn 启动 server，子进程跑 | `main.js` + `shared/process.js` + `server/latest.js` |
| 主 JS 探活阻塞，成功后跑 client | `shared/probe.js` + `main.js` |
| server / client 日志都重定向到文件 | `runs/<时间戳>/server.log`、`clients.log` |
| 每个请求可完整复现 | structured 模式：请求/响应头体（JSON body 递归 pretty）+ URL/params/query/curl；`REQUEST_LOG=line` 退回单行摘要 |
| 一轮一目录，latest 是当前运行轮 | `shared/rounds.js` + `runs/latest/`（实时写，完成后复制到 `runs/<时间戳>/`） |
| 每轮支持 refresh 参数：默认重起，false 复用 | `config/env.js` 的 `REFRESH` + `--refresh/--no-refresh` |
| 直接按端口关进程 | `shared/process.js` 的 `killByPort` |
| client 版本化，默认 latest | `clients/<名字>/{latest,v1,v2}.js` |
| 共享探活 / 请求 / 日志 | `shared/index.js` |
| 一个业务请求一个文件 | `clients/<名字>/latest.js` |
| 零一开关 + 自动登记 | `config/clients.js` + `shared/config-sync.js` |
| 唯一主控 | `main.js`（`shared/` 只做库，`scripts/` 只做维护） |

## 不做什么

- 不装依赖、不编译：所有文件都是可读的 ESM `.js`。
- 不接管生产部署：它是本地 / 内网开发启动器，不是进程守护。
- 不无限删历史：按 `ARCHIVE_RUNS` 保留最近 N 轮，并额外保护「正在被复用的
  server 的出生轮」——那份 `server.log` 是该 server 唯一的完整日志。
- Windows 上 `mvn` 是 `mvn.cmd`，控制器经 `shared/supervisor.js` + `cmd.exe` 代理，
  保证 detached 后 server 仍活着、stdout/stderr 仍能落进 `server.log`；
  POSIX 找 PID 优先 `lsof`，没有时退回 `ss -ltnp`。

## 验证口径

模板自带的可验证路径：

1. `node scripts/init.js --check` 结构完整（缺 `main.js` / `shared/` 会明确失败）；
2. `node main.js --list --json` 能列出 server / client / 版本，且不写配置；
3. 用一个假的 HTTP server 覆盖 `JSC_SERVER_CMD` / `JSC_PORT` / `JSC_PROBE_PATH`
   后跑 `node main.js`：
   - 首轮 `summary.json` 的 `reused=false`、`serverPid` 有值，端口存活；
   - `--no-refresh` 复用同一 PID，`reused=true`，且旧 `server.log` 所在轮次
     在 `ARCHIVE_RUNS` 很小时也不会被 prune；
   - `--refresh` 换 PID，旧轮次出现在 `runs/`；
   - `runs/latest/` 在运行中就能看到当前轮日志；结束后同一内容归档到 `runs/<时间戳>/`；
   - `--client ping@v1` 跑历史版本；`ping@../../evil` 这类版本号被拒；
   - server 脚本覆盖 `port` 时，client 请求与 `--stop` 都跟着同一个端口；
   - `--stop` 后端口释放；
   - Windows 上默认的 `mvn` → `mvn.cmd` 经 `cmd.exe` 能起来（测试用假 `mvn.cmd` 验证）。
