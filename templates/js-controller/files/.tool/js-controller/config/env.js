// 环境变量 —— 日常只需要改这一个文件和 config/clients.js。
//
// 约定：
//   - 所有值都有默认值，不改也能跑；
//   - 环境变量（JSC_*）优先，便于 CI / 临时覆盖，不会改到你手写的内容；
//   - 改完直接 `node main.js`，没有构建步骤。
//
// 常用：
//   PORT                server 端口，也是「按端口关进程」和探活的目标
//   PROBE_PATH          探活路径，默认 Spring Boot Actuator 的 /actuator/health
//   REFRESH             true = 每轮先按端口杀旧 server 再起（默认，日志才是完整闭环）
//                       false = 探活通过就复用已有 server
//   SERVER_CMD/ARGS     留空则用 server/latest.js 里的 mvn 命令；临时可用环境变量覆盖

function num(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function argsFrom(raw) {
  if (!raw) return [];
  const text = String(raw).trim();
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return text.split(/\s+/).filter(Boolean);
}

export const env = {
  // ---- server ----
  HOST: process.env.JSC_HOST || '127.0.0.1',
  PORT: num(process.env.JSC_PORT, 18080),
  PROBE_PATH: process.env.JSC_PROBE_PATH || '/actuator/health',
  PROBE_INTERVAL_MS: num(process.env.JSC_PROBE_INTERVAL_MS, 500),
  STARTUP_TIMEOUT_MS: num(process.env.JSC_STARTUP_TIMEOUT_MS, 120000),
  STOP_TIMEOUT_MS: num(process.env.JSC_STOP_TIMEOUT_MS, 8000),

  // 留空 = 用 server/latest.js 里的 mvn 默认命令
  SERVER_CMD: process.env.JSC_SERVER_CMD || '',
  SERVER_ARGS: argsFrom(process.env.JSC_SERVER_ARGS),
  SERVER_CWD: process.env.JSC_SERVER_CWD || '',

  // ---- client 请求 ----
  BASE_PATH: process.env.JSC_BASE_PATH || '',
  REQUEST_TIMEOUT_MS: num(process.env.JSC_REQUEST_TIMEOUT_MS, 15000),

  // ---- 请求日志 ----
  // structured（默认）= 完整 HTTP 请求/响应 + URL/模板/参数/curl/JSON 记录
  // line = 原来的单行摘要
  REQUEST_LOG: process.env.JSC_REQUEST_LOG || 'structured',
  // 请求/响应 body 落日志的字符上限；0 = 不截断
  REQUEST_LOG_BODY_LIMIT: Math.max(0, Number(process.env.JSC_REQUEST_LOG_BODY_LIMIT) || 0),
  // 是否额外写一行完整 JSON 记录（含 id / request / response）；默认关闭
  REQUEST_LOG_JSON: process.env.JSC_REQUEST_LOG_JSON === '1',
  // 是否把 JSON body 递归 pretty（每个字段一行）；默认开启
  REQUEST_LOG_PRETTY_JSON: process.env.JSC_REQUEST_LOG_PRETTY_JSON !== '0',
  // 是否额外输出一行把真实换行转成 \n 的 body（方便贴 IM）；默认关闭
  REQUEST_LOG_ESCAPE_NEWLINES: process.env.JSC_REQUEST_LOG_ESCAPE_NEWLINES === '1',

  // ---- 控制器 ----
  REFRESH: process.env.JSC_REFRESH !== '0', // 默认 true：只有重起才能拿到本轮完整 server 日志
  ARCHIVE_RUNS: num(process.env.JSC_ARCHIVE_RUNS, 20), // runs 保留最近多少轮
  CONTINUE_ON_CLIENT_ERROR: process.env.JSC_CONTINUE_ON_CLIENT_ERROR !== '0',
  VERBOSE: process.env.JSC_VERBOSE === '1',
};

// ============================================================================
// 内置变量说明与开关效果（需要时看这一节；改上面的值即可）
// ----------------------------------------------------------------------------
// HOST / PORT                server 监听地址；探活、按端口关闭、client 请求都用它
// PROBE_PATH                 探活路径；2xx/3xx 视为 server 已启动
// PROBE_INTERVAL_MS          探活重试间隔；越小越快发现，但日志更密
// STARTUP_TIMEOUT_MS         等 server 起来的上限；超时本轮失败
// STOP_TIMEOUT_MS            杀进程后等端口释放的上限
// SERVER_CMD/ARGS/CWD        空 = 用 server/latest.js；设置后覆盖默认 mvn 命令
// BASE_PATH                  client 请求公共前缀
// REQUEST_TIMEOUT_MS         单次请求超时
//
// REQUEST_LOG                'structured'（默认）：完整 HTTP 请求/响应块 + url/template/
//                            params/query/curl + JSON 记录
//                            'line'：只打 → / ← 单行摘要
// REQUEST_LOG_BODY_LIMIT     0 = body 全量落日志；>0 = 截断到这个字符数
// REQUEST_LOG_JSON           true = 额外写一行 # JSON: {...}（机器可读，含 id/request/response）
//                            false（默认）= 不写；只保留人看的 HTTP 块
// REQUEST_LOG_PRETTY_JSON    true（默认）= JSON body 递归展开，每个字段一行
//                            false = 保持服务端/请求原始 body 形态
// REQUEST_LOG_ESCAPE_NEWLINES true = body 有换行时额外输出 # ... body (escaped)
//                            false（默认）= 不输出；原始 HTTP 块始终保留
//
// REFRESH                    true = 每轮按端口重起 server（拿到本轮完整 server 日志）
//                            false = 探活通过就复用已有 server
// ARCHIVE_RUNS               runs/ 保留最近多少轮归档（latest 不参与）
// CONTINUE_ON_CLIENT_ERROR   false = 某个 client 失败就停止后面的 client
// VERBOSE                    true = debug 日志与错误栈
//
// 所有项都能用 JSC_ 前缀临时覆盖，不必改文件，例如：
//   JSC_REQUEST_LOG=line JSC_REQUEST_LOG_JSON=0 node main.js
// ============================================================================
