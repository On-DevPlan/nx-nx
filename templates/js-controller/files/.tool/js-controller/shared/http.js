// 业务请求的唯一入口：所有 client 都走这里，于是「每个 HTTP 请求都写日志」
// 由结构保证，而不是靠每个 client 自觉。
//
// 两种日志形态（config/env.js 的 REQUEST_LOG 控制）：
//   structured（默认）：完整 HTTP 交换——请求行 / 请求头 / 请求体 / 响应状态行 /
//                       响应头 / 响应体，外加 URL、路径模板、路径参数、query、
//                       可直接复现的 curl、每个请求的编号，以及一行完整 JSON 记录。
//   line：单行摘要（→ / ←），适合高频轮询、只想扫一眼的场景。
import http from 'node:http';
import https from 'node:https';

let seq = 0;

function nextId() {
  seq += 1;
  return `req-${String(seq).padStart(3, '0')}`;
}

function joinPath(base, tail) {
  const a = String(base || '').replace(/\/+$/, '');
  const b = String(tail || '').replace(/^\/+/, '');
  if (!a) return '/' + b.replace(/^\/+/, '');
  return b ? `${a}/${b}` : a;
}

function applyPathParams(path, params) {
  let out = String(path || '/');
  for (const [key, value] of Object.entries(params || {})) {
    out = out.split(`:${key}`).join(encodeURIComponent(String(value)));
  }
  return out;
}

function appendQuery(path, query) {
  if (!query) return path;
  const search = query instanceof URLSearchParams ? query : new URLSearchParams();
  if (!(query instanceof URLSearchParams)) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) for (const item of value) search.append(key, String(item));
      else search.append(key, String(value));
    }
  }
  const text = search.toString();
  if (!text) return path;
  return path.includes('?') ? `${path}&${text}` : `${path}?${text}`;
}

function queryForLog(query) {
  if (!query) return null;
  if (query instanceof URLSearchParams) {
    const out = {};
    for (const [key, value] of query) {
      out[key] = out[key] === undefined ? value : [].concat(out[key], value);
    }
    return Object.keys(out).length ? out : null;
  }
  const out = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

function preview(text, max = 1200) {
  const s = String(text ?? '').replace(/\s+/g, ' ');
  return s.length > max ? `${s.slice(0, max)}…（${s.length} 字符）` : s;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function clip(text, limit) {
  const s = String(text ?? '');
  return limit > 0 && s.length > limit ? s.slice(0, limit) : s;
}

// 把真实换行转成字面量 \n，方便在日志里一行看完 / 直接粘贴到 IM。
// 只用于附加的 `# ... body (escaped)` 行与 JSON 记录，不破坏原始 HTTP 块。
function escapeNewlines(text) {
  return String(text ?? '').replace(/\r\n/g, '\\n').replace(/\r/g, '\\n').replace(/\n/g, '\\n');
}

export class HttpError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'HttpError';
    Object.assign(this, info);
  }
}

function formatHost(host, port, protocol) {
  const h = String(host);
  const p = Number(port);
  const defaultPort = protocol === 'https' ? 443 : 80;
  const shown = h.includes(':') ? `[${h}]` : h;
  return p === defaultPort ? shown : `${shown}:${p}`;
}

function hasHeader(headers, name) {
  return Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
}

function pickHeader(headers = {}, name) {
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return null;
  const value = headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function buildRequestHeaders({ bodyText, headers = {}, host, port, protocol, id }) {
  const out = {
    ...(bodyText != null ? { 'content-type': 'application/json; charset=utf-8' } : {}),
    ...headers,
  };
  if (!hasHeader(out, 'host')) out.Host = formatHost(host, port, protocol);
  if (bodyText != null && !hasHeader(out, 'content-length')) {
    out['content-length'] = String(Buffer.byteLength(bodyText));
  }
  if (!hasHeader(out, 'connection')) out.connection = 'close';
  if (!hasHeader(out, 'x-request-id')) out['x-request-id'] = id;
  return out;
}

function renderHeaders(headers = {}) {
  const lines = [];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) lines.push(`${name}: ${item}`);
    else lines.push(`${name}: ${value}`);
  }
  return lines;
}

function prettyJsonText(text) {
  const parsed = safeJson(text);
  return parsed !== undefined && parsed !== null && typeof parsed === 'object'
    ? JSON.stringify(parsed, null, 2)
    : String(text);
}

function formatBody(text, limit, prettyJson) {
  if (text === null || text === undefined || text === '') return { lines: [], formatted: false };
  const raw = String(text);
  let out = prettyJson ? prettyJsonText(raw) : raw;
  const formatted = out !== raw;
  if (limit > 0 && out.length > limit) {
    out = `${out.slice(0, limit)}\n…（已截断，原长 ${String(text).length} 字符；改 REQUEST_LOG_BODY_LIMIT 可放开）`;
  }
  return { lines: out.split('\n'), formatted };
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function toCurlLines({ method, url, headers, body }) {
  const parts = [`curl -X ${method} ${shellQuote(url)}`];
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    // 不写 content-length：body 可能已经 pretty，长度由 curl 自己算。
    if (name.toLowerCase() === 'content-length') continue;
    const text = Array.isArray(value) ? value.join(', ') : String(value);
    parts.push(`-H ${shellQuote(`${name}: ${text}`)}`);
  }
  if (body !== null && body !== undefined) parts.push(`--data-raw ${shellQuote(body)}`);
  // 多行 + 反斜杠续行：截图不会出现一条横向拉不完的 curl。
  return parts.join(' \\\n  ').split('\n');
}

function buildJsonRecord({
  id,
  startedAt,
  ms,
  method,
  url,
  path,
  template,
  params,
  query,
  context,
  label,
  requestHeaders,
  requestBody,
  responseId,
  response,
  error,
  bodyLimit,
}) {
  return {
    id,
    startedAt: startedAt.toISOString(),
    durationMs: ms,
    method,
    url,
    path,
    template,
    params: params || null,
    query: query || null,
    context: context || null,
    label: label || null,
    request: {
      headers: requestHeaders,
      body: requestBody === null || requestBody === undefined ? null : clip(requestBody, bodyLimit),
    },
    response: response
      ? {
          requestId: responseId,
          status: response.status,
          statusMessage: response.statusMessage,
          headers: response.headers,
          body: clip(response.text, bodyLimit),
          json: safeJson(response.text) ?? null,
        }
      : null,
    error: error || null,
  };
}

function renderExchange(options) {
  const {
    id,
    method,
    path: fullPath,
    url,
    template,
    params,
    query,
    requestHeaders,
    requestBody,
    response,
    responseId,
    error,
    ms,
    startedAt,
    context,
    label,
    bodyLimit,
    flags,
  } = options;
  const lines = [`# ===== HTTP ${id} =====`];
  lines.push(`# id: ${id}`);
  lines.push(`# method: ${method}`);
  lines.push(`# url: ${url}`);
  lines.push(`# template: ${template}`);
  if (params && Object.keys(params).length) {
    lines.push(`# params: ${JSON.stringify(params)}`);
  }
  if (query) lines.push(`# query: ${JSON.stringify(query)}`);
  if (context?.client) lines.push(`# client: ${context.client.name}@${context.client.version}`);
  if (context?.round) lines.push(`# round: ${context.round}`);
  if (context?.serverPid) lines.push(`# server pid: ${context.serverPid}`);
  if (responseId) lines.push(`# response id: ${responseId}`);
  if (label) lines.push(`# label: ${label}`);
  lines.push(`# started: ${startedAt.toISOString()}`);
  lines.push('# curl（可直接复制以下命令）:');
  const curlBody =
    requestBody === null || requestBody === undefined
      ? requestBody
      : flags.prettyJson
        ? prettyJsonText(requestBody)
        : requestBody;
  lines.push(...toCurlLines({ method, url, headers: requestHeaders, body: curlBody }));
  lines.push('----- REQUEST -----');
  lines.push(`${method} ${fullPath} HTTP/1.1`);
  lines.push(...renderHeaders(requestHeaders));
  lines.push('');
  if (requestBody !== null && requestBody !== undefined && requestBody !== '') {
    const view = formatBody(requestBody, bodyLimit, flags.prettyJson);
    lines.push(...view.lines);
    if (flags.escapeNewlines && /[\r\n]/.test(clip(requestBody, bodyLimit))) {
      lines.push(`# request body (escaped): ${escapeNewlines(clip(requestBody, bodyLimit))}`);
    }
  }
  lines.push('----- RESPONSE -----');
  if (response) {
    lines.push(`HTTP/1.1 ${response.status} ${response.statusMessage || ''}`.trimEnd());
    lines.push(...renderHeaders(response.headers));
    lines.push('');
    if (response.text) {
      const view = formatBody(response.text, bodyLimit, flags.prettyJson);
      lines.push(...view.lines);
      if (flags.escapeNewlines && /[\r\n]/.test(clip(response.text, bodyLimit))) {
        lines.push(`# response body (escaped): ${escapeNewlines(clip(response.text, bodyLimit))}`);
      }
    }
  } else {
    lines.push(`# error: ${error}`);
  }
  if (flags.json) {
    lines.push(
      `# JSON: ${JSON.stringify(
        buildJsonRecord({
          id,
          startedAt,
          ms,
          method,
          url,
          path: fullPath,
          template,
          params,
          query,
          context,
          label,
          requestHeaders,
          requestBody,
          responseId,
          response,
          error,
          bodyLimit,
        }),
      )}`,
    );
  }
  lines.push(`# duration: ${ms}ms`);
  lines.push(`# ===== END ${id} =====`);
  return lines.join('\n') + '\n';
}

function send({ protocol = 'http', host, port, path, method, headers, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const mod = protocol === 'https' ? https : http;
    const req = mod.request({ host, port, path, method, headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.once('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          statusMessage: res.statusMessage ?? '',
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.once('timeout', () => req.destroy(new Error(`请求超时 ${timeoutMs}ms`)));
    req.once('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}

/**
 * 规范请求：拼路径 / 序列化 body / 记录完整请求与响应。
 * 返回 { status, headers, text, json, ms }；非 2xx 抛 HttpError。
 *
 * 选项：
 *   id        请求编号（默认自动 req-001）
 *   params    路径参数，{ id: 7 } 会把 /orders/:id 变成 /orders/7
 *   query     查询参数，对象或 URLSearchParams
 *   context   { client, round, serverPid }，写进日志头部
 *   logStyle  'structured'（默认）| 'line'
 *   bodyLimit 请求/响应 body 落日志的字符上限，0 = 不截断
 *   logJson   写一行完整 JSON 记录（默认 true）
 *   prettyJson 在响应块里额外 pretty 展示解析后的 JSON（默认 true）
 *   escapeNewlines 额外输出一行把真实换行转成 \n 的 body（默认 true）
 */
export async function request({
  method = 'GET',
  path = '/',
  host = '127.0.0.1',
  port,
  basePath = '',
  protocol = 'http',
  body,
  headers,
  timeoutMs = 15000,
  logger,
  label = '',
  id = '',
  params,
  query,
  context,
  logStyle = 'structured',
  bodyLimit = 0,
  logJson = true,
  prettyJson = true,
  escapeNewlines: escape = true,
} = {}) {
  const templatePath = joinPath(basePath, path);
  const renderedPath = applyPathParams(templatePath, params);
  const fullPath = appendQuery(renderedPath, query);
  const url = `${protocol}://${formatHost(host, port, protocol)}${fullPath}`;
  const requestId = String(id || nextId());
  const bodyText = body === undefined || body === null
    ? null
    : typeof body === 'string'
      ? body
      : JSON.stringify(body);
  const requestHeaders = buildRequestHeaders({
    bodyText,
    headers,
    host,
    port,
    protocol,
    id: requestId,
  });
  const style = logStyle === 'line' ? 'line' : 'structured';
  const startedAt = new Date();
  const tag = label ? `${label} ` : '';
  const started = Date.now();

  if (style === 'line') {
    logger?.info(`${tag}→ ${method} ${fullPath}${bodyText != null ? ` body=${preview(bodyText, 400)}` : ''}`);
  }

  try {
    const res = await send({
      protocol,
      host,
      port,
      path: fullPath,
      method,
      headers: requestHeaders,
      body: bodyText,
      timeoutMs,
    });
    const ms = Date.now() - started;
    const responseId =
      pickHeader(res.headers, 'x-request-id') ||
      pickHeader(res.headers, 'request-id') ||
      pickHeader(res.headers, 'x-correlation-id');
    if (style === 'line') {
      logger?.info(`${tag}← ${res.status} ${method} ${fullPath} ${ms}ms ${preview(res.text)}`);
    } else if (logger) {
      logger.info(`HTTP ${requestId} ${method} ${fullPath} → ${res.status} ${ms}ms`);
      logger.block(
        renderExchange({
          id: requestId,
          method,
          path: fullPath,
          url,
          template: templatePath,
          params,
          query: queryForLog(query),
          requestHeaders,
          requestBody: bodyText,
          response: res,
          responseId,
          ms,
          startedAt,
          context,
          label,
          bodyLimit,
          flags: { json: logJson, prettyJson, escapeNewlines: escape },
        }),
      );
    }
    if (res.status < 200 || res.status >= 300) {
      throw new HttpError(`HTTP ${res.status} ${method} ${fullPath}`, {
        id: requestId,
        status: res.status,
        method,
        path: fullPath,
        headers: res.headers,
        text: res.text,
        json: safeJson(res.text),
        ms,
      });
    }
    return { ...res, json: safeJson(res.text), ms, id: requestId };
  } catch (err) {
    if (err instanceof HttpError) throw err; // 完整响应已经记过
    const ms = Date.now() - started;
    if (style === 'line') {
      logger?.error(`${tag}✗ ${method} ${fullPath} ${ms}ms ${err.message}`);
    } else if (logger) {
      logger.error(`HTTP ${requestId} ${method} ${fullPath} ✗ ${ms}ms ${err.message}`);
      logger.block(
        renderExchange({
          id: requestId,
          method,
          path: fullPath,
          url,
          template: templatePath,
          params,
          query: queryForLog(query),
          requestHeaders,
          requestBody: bodyText,
          response: null,
          responseId: null,
          error: err.message,
          ms,
          startedAt,
          context,
          label,
          bodyLimit,
          flags: { json: logJson, prettyJson, escapeNewlines: escape },
        }),
      );
    }
    throw err;
  }
}

/**
 * 绑定到 config/env.js 的请求器。client 里只写路径，不重复写 host/port。
 * ctx.http.get('/ping') / ctx.http.post('/orders', {...})
 * ctx.http.get('/orders/:id', { params: { id: 7 }, query: { tag: 'x' } })
 */
export function createHttp({ env, logger, context = {} }) {
  const base = {
    host: env.HOST,
    port: env.PORT,
    basePath: env.BASE_PATH,
    timeoutMs: env.REQUEST_TIMEOUT_MS,
    protocol: env.PROTOCOL || 'http',
    logStyle: env.REQUEST_LOG || 'structured',
    bodyLimit: Math.max(0, Number(env.REQUEST_LOG_BODY_LIMIT) || 0),
    logJson: env.REQUEST_LOG_JSON === true,
    prettyJson: env.REQUEST_LOG_PRETTY_JSON !== false,
    escapeNewlines: env.REQUEST_LOG_ESCAPE_NEWLINES === true,
    context,
  };
  const call = (opts) => request({ ...base, ...opts, logger });
  return {
    request: call,
    get: (path, opts = {}) => call({ ...opts, method: 'GET', path }),
    post: (path, body, opts = {}) => call({ ...opts, method: 'POST', path, body }),
    put: (path, body, opts = {}) => call({ ...opts, method: 'PUT', path, body }),
    del: (path, opts = {}) => call({ ...opts, method: 'DELETE', path }),
  };
}
