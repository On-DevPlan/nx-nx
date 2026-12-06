// 业务请求的唯一入口：所有 client 都走这里，于是「每个 HTTP 请求都写日志」
// 由结构保证，而不是靠每个 client 自觉。
import http from 'node:http';
import https from 'node:https';

function joinPath(base, tail) {
  const a = String(base || '').replace(/\/+$/, '');
  const b = String(tail || '').replace(/^\/+/, '');
  if (!a) return '/' + b.replace(/^\/+/, '');
  return b ? `${a}/${b}` : a;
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

export class HttpError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'HttpError';
    Object.assign(this, info);
  }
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
 * 规范请求：拼路径、序列化 body、记录请求/响应/失败三类日志。
 * 返回 { status, headers, text, json, ms }；非 2xx 抛 HttpError。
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
} = {}) {
  const fullPath = joinPath(basePath, path);
  const bodyText = body === undefined || body === null
    ? null
    : typeof body === 'string'
      ? body
      : JSON.stringify(body);
  const finalHeaders = {
    ...(bodyText != null ? { 'content-type': 'application/json; charset=utf-8' } : {}),
    ...(headers || {}),
  };
  const tag = label ? `${label} ` : '';
  const started = Date.now();

  logger?.info(`${tag}→ ${method} ${fullPath}${bodyText != null ? ` body=${preview(bodyText, 400)}` : ''}`);

  try {
    const res = await send({
      protocol,
      host,
      port,
      path: fullPath,
      method,
      headers: finalHeaders,
      body: bodyText,
      timeoutMs,
    });
    const ms = Date.now() - started;
    logger?.info(`${tag}← ${res.status} ${method} ${fullPath} ${ms}ms ${preview(res.text)}`);
    if (res.status < 200 || res.status >= 300) {
      throw new HttpError(`HTTP ${res.status} ${method} ${fullPath}`, {
        status: res.status,
        method,
        path: fullPath,
        text: res.text,
        json: safeJson(res.text),
        ms,
      });
    }
    return { ...res, json: safeJson(res.text), ms };
  } catch (err) {
    if (err instanceof HttpError) throw err; // 响应行已经记过日志
    const ms = Date.now() - started;
    logger?.error(`${tag}✗ ${method} ${fullPath} ${ms}ms ${err.message}`);
    throw err;
  }
}

/**
 * 绑定到 config/env.js 的请求器。client 里只写路径，不重复写 host/port。
 * ctx.http.get('/ping') / ctx.http.post('/orders', {...})
 */
export function createHttp({ env, logger }) {
  const base = {
    host: env.HOST,
    port: env.PORT,
    basePath: env.BASE_PATH,
    timeoutMs: env.REQUEST_TIMEOUT_MS,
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
