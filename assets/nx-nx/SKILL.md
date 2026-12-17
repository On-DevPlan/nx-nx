---
name: nx-nx
description: 当用户要「用 nx-nx 生成一个 CLI + Web 面板项目」「列出/预览/创建项目模板」「生成后装依赖、跑测试、起面板」「跑内置脚本（带内置全局函数的 .mjs）」「用 QuickJS 沙箱跑短脚本」「写 client 请求脚本 / 留全量请求日志」「用共享函数面板管理 token 与 API 封装」「用浏览器自动化编排节点完成网页操作」时使用。触发词：生成项目、脚手架、模板、template、server-cli-web、mono-gf、std-a-lang、初始化、pnpm test、内置脚本、script run、js sandbox、短脚本、共享面板、shared、send 请求、一请求一日志、浏览器自动化、browser run、workflow 节点、编排。不适用：纯 Web 应用、多用户远程部署。
---

# nx-nx

> 随包分发的**使用者 skill**：只讲怎么用；怎么造模板看 `nx-dev`。
> 本文件只做 ref-map——场景 SOP 全在 `references/`，主文档不堆细节。

一句话：从内置模板一键物化「CLI + Web 面板」项目；另提供一次性脚本、短脚本沙箱、浏览器自动化、工作流编排四类运行能力；Rive 分发是编排器上的一个内置业务案例 `rivexport`。

## 序列总览（先读这里）

| 代号 | 类别 | 成员 |
| --- | --- | --- |
| **A** | 使用 SOP（已有能力怎么跑） | A01 脚本（长 / 短 / 共享面板） · A04 git 工作流（交互式 / 分支迁移 / 冲突处理） · A05 浏览器自动化编排（`browser` 节点串联） · A06 工作流编排（脚本 + 浏览器节点连成单链） · A07 业务案例 rivexport（编排：build .rev → 浏览器上传转换下载 → 校验产物） |
| **B** | 生成 SOP（项目怎么造） | B01 模板（选型 / 预览 / 生成） · B02 初始化（装依赖 / 测试 / 起面板） |

## 场景路由（ref-map）

| 场景 | 信号 | 何时读取 | 代号 | 路径 |
| --- | --- | --- | --- | --- |
| 写 / 跑 / 改一次性脚本 | `script list`、`script run`、`.mjs`、`@param` | 动手写脚本或运行前 | A01 | `references/A01-script.md` |
| 跑短脚本 / 沙箱 / 变量堆 | `js sandbox`、`.short`、`js runs` | 纯计算、验算、看变量堆 | A01 | `references/A01-script.md` |
| git 分支迁移 / 抽提交 / 解冲突 | `git i`、`git extract-commits`、`git abort`、`git resolve-conflicts` | 动分支结构或处理冲突前 | A04 | `references/A04-git.md` |
| 浏览器自动化 / 把网页操作变成一个编排节点 | `browser run`、`browser dry`、YAML workflow、`{{var}}`、面板「浏览器」看板 | 打开站点、登录、上传、点按钮这类整段操作 | A05 | `references/A05-browser.md` |
| 把脚本和浏览器工作流串成一条命令 | `orchestrate run`、`orchestrate save`、面板「编排」画布 | 多步骤串联、定时/批处理前一键跑完 | A06 | `references/A06-orchestrate.md` |
| 把 rive 项目 build 成 .rev、上传转换并下载 .riv | `orchestrate run --name rivexport`、内置案例、`rivexport-build`、rive CLI | 快速分发 / 换机导出 / 不想开 Rive 客户端 | A07 | `references/A07-rivexport.md` |
| 选模板 / 看选项 / 预览 / 生成 | `template list`、`describe`、`preview`、`create` | 生成项目第一步 | B01 | `references/B01-template.md` |
| 生成后装依赖 / 跑测试 / 起面板 | `pnpm install`、`pnpm test`、`pnpm dev`、`pnpm start` | 项目刚生成或初始化失败 | B02 | `references/B02-init.md` |

## 主流程骨架

```bash
# 生成一个项目：摸底 → 看选项 → 预览 → 生成（细节见 B01，装依赖见 B02）
nx-nx template list
nx-nx template describe server-cli-web
nx-nx template create server-cli-web --letters xx --dir D:\proj\my-xx

# 一次性脚本 / 短脚本（细节见 A01）
nx-nx script list
nx-nx script run <脚本名> -- <参数>
nx-nx js sandbox --code 'set("sum", [1,2,3].reduce((a,b)=>a+b,0))'

# 浏览器自动化（细节见 A05）：整段操作作为一个编排节点
nx-nx browser list
nx-nx browser list                            # 内置工作流：rivexport-convert / rivexport-dispatch
nx-nx browser dry --name rivexport-dispatch   # 干跑预览：插值后的步骤，不启动浏览器

# 工作流编排（细节见 A06）：脚本 + 浏览器工作流 = 节点资源，连成单链
nx-nx orchestrate resources
nx-nx orchestrate run --name <编排名>

# 业务案例 rivexport（细节见 A07）：在 rive 项目目录里跑内置编排
# build 当前目录为 .rev → 浏览器上传/转换/下载 .riv → 校验 → ./output/
nx-nx orchestrate run --name rivexport
```

所有命令都可加 `--json` 拿机器可读输出；`--store` 覆盖本次存储路径。

## 硬约束（先看这几条）

- 目标目录**非空即拒**，绝不覆盖；重新生成换新目录。
- 必填项因模板而异：`server-cli-web` 是 `letters`，`mono-gf` 是 `name`，`std-a-lang` 是 `lang`；先 `describe`。
- `.shared.mjs` 不能作入口运行——它只被 `import` 或作为共享面板装载。
- 生成项目的端口在**创建时**探测并写进生成物；换端口要重新生成或同步改对应配置。

## 边界

- 生成的是**本机单用户工具**：状态落本机文件，不做多用户 / 远程部署。
- 纯 Web 应用或纯一次性脚本不需要这套骨架时，不用 nx-nx。
