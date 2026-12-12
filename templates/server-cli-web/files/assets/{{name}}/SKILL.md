---
name: {{name}}
description: {{description}}。当用户要求操作本项目（启动服务{{#if web}}/面板{{/if}}、查看路由与健康状态、安装本 skill、了解可用命令）时使用。触发词：{{name}}、启动{{#if web}}面板{{/if}}{{#unless web}}服务{{/unless}}、skill install、查看路由、健康检查。
---
# {{name}} skill

本项目是{{#if web}}「CLI 与 Web 面板同源」{{/if}}{{#unless web}}「CLI 与 HTTP 接口同源」（生成时关掉了前端，没有网页界面）{{/unless}}的本机工具：一条 action 声明同时派生出
CLI 命令与 HTTP 路由，{{#if web}}Web 上能做的{{/if}}{{#unless web}}接口能做的{{/unless}}，CLI 都能做。

- 项目根（安装时注入，固定值）：`{{PROJECT_ROOT}}`

## 常用命令

在项目根目录执行：

```bash
# 启动服务{{#if web}}与 Web 面板{{/if}}（默认端口 {{port}}）
node bin/{{letters}}.mjs serve            # 开发期：pnpm dev

# 查看全部命令与 HTTP 路由对照
node bin/{{letters}}.mjs routes

# 健康检查
node bin/{{letters}}.mjs health

# skill：列出 / 导出 / 安装
node bin/{{letters}}.mjs skill list
node bin/{{letters}}.mjs skill get {{name}}
node bin/{{letters}}.mjs skill install {{name}}
node bin/{{letters}}.mjs skill install --all   # 一次装全部 skill（与 name / --group 互斥）
```

加 `--json` 可获取机器可读输出（错误时同样输出 JSON）。

## 记不住命令时：三级 help

`help` 与 `--help` 同义，按「模块 → 命令 → 参数」逐层展开，默认只给下一层的入口：

```bash
node bin/{{letters}}.mjs help               # L1 概览：有哪些模块、怎么往下钻
node bin/{{letters}}.mjs help home          # L2 模块：该模块的命令签名
node bin/{{letters}}.mjs help greet         # L3 单条：参数/选项表（同 greet --help）
node bin/{{letters}}.mjs help --all         # 全表，供 grep 或一次性浏览
```

`<模块> --help` / `<命令> --help` 与上面等价；`help skill install` 与
`skill install --help` 也是同一份渲染。

## 端口与浏览器

- `serve` 端口被占时不会报错：上面已经是本项目的服务就**直接打开它**（不重复启动），
  是别的服务（或探测不出来）就顺延到下一个空闲端口再起自己的服务
- 两种情况都会自动打开浏览器；`NX_SERVE_NO_OPEN=1`（所有 nx-xx 项目共用的同一个
  环境变量）可全局关掉自动开浏览器，`--no-open` 只影响这一次调用
{{#if web}}- `pnpm dev` 同样先认领后端端口：自己的面板就复用（不再起第二个 serve），别的服务就
  顺延到下一个空闲端口（vite 的代理目标会跟着一起走）；两种情况都会把浏览器指到 dev 地址
{{/if}}
## 典型会话

1. 用户要求启动服务{{#if web}}/面板{{/if}} → `serve`，确认端口可访问
2. 用户问「有哪些接口/命令」→ `routes`
3. 用户要把本 skill 装给 agent → `skill install {{name}}`
   （安装钩子会校验当前目录是本项目根，并注入项目根路径）

## 约束

- 操作本项目一律在项目根目录内调用本地 CLI
- 本 skill 只能在 {{name}} 项目根目录安装：非该目录会被安装钩子拒绝
- 命令、参数与 flag 的权威清单看 `routes --json`，不要凭记忆杜撰
