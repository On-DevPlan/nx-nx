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
  // 是否额外写一行完整 JSON 记录（含 id / request / response）
  REQUEST_LOG_JSON: process.env.JSC_REQUEST_LOG_JSON !== '0',
  // 是否在响应块里额外 pretty 展示解析后的 JSON
  REQUEST_LOG_PRETTY_JSON: process.env.JSC_REQUEST_LOG_PRETTY_JSON !== '0',
  // 是否额外输出一行把真实换行转成 \n 的 body（方便贴 IM）
  REQUEST_LOG_ESCAPE_NEWLINES: process.env.JSC_REQUEST_LOG_ESCAPE_NEWLINES !== '0',

  // ---- 控制器 ----
  REFRESH: process.env.JSC_REFRESH !== '0', // 默认 true：只有重起才能拿到本轮完整 server 日志
  ARCHIVE_RUNS: num(process.env.JSC_ARCHIVE_RUNS, 20), // runs 保留最近多少轮
  CONTINUE_ON_CLIENT_ERROR: process.env.JSC_CONTINUE_ON_CLIENT_ERROR !== '0',
  VERBOSE: process.env.JSC_VERBOSE === '1',
};
