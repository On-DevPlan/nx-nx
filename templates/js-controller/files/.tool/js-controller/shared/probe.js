// 探活：主控 JS 在这里「阻塞」——服务没起来就不往下跑 client。
// 只用 node:http / node:net，不依赖 fetch，也不引第三方库。
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requestModule(protocol) {
  return protocol === 'https' ? https : http;
}

/**
 * 单次探活。任何 <400 的 HTTP 响应都算活；
 * 连接失败 / 超时 / 5xx 都算没活，由 waitForAlive 决定要不要再试。
 */
export function probeOnce({
  host = '127.0.0.1',
  port,
  path = '/',
  timeoutMs = 2000,
  protocol = 'http',
} = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const mod = requestModule(protocol);
    const req = mod.request({ host, port, path, method: 'GET', timeout: timeoutMs }, (res) => {
      res.resume();
      res.once('end', () => {
        const status = res.statusCode ?? 0;
        resolve({
          alive: status >= 200 && status < 400,
          status,
          detail: `HTTP ${status}`,
          ms: Date.now() - started,
          path,
        });
      });
    });
    req.once('timeout', () => req.destroy(new Error('probe timeout')));
    req.once('error', (err) => {
      resolve({
        alive: false,
        status: null,
        detail: err.code || err.message,
        ms: Date.now() - started,
        path,
      });
    });
    req.end();
  });
}

/**
 * 阻塞式等待探活成功：主控 JS 的 `await waitForAlive(...)` 就是任务里说的
 * 「主 js 使用 js 探活进行阻塞」。每轮尝试都回调 onAttempt，便于写日志。
 */
export async function waitForAlive({
  host = '127.0.0.1',
  port,
  path = '/',
  timeoutMs = 120000,
  intervalMs = 500,
  protocol = 'http',
  onAttempt,
  shouldAbort,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  let last = null;

  while (Date.now() < deadline) {
    const aborted = shouldAbort?.();
    if (aborted) {
      return {
        ok: false,
        aborted: true,
        attempt,
        ...(last || { alive: false, status: null, detail: 'aborted', ms: 0, path }),
        detail: String(aborted),
      };
    }

    attempt += 1;
    last = await probeOnce({ host, port, path, protocol });
    onAttempt?.({ attempt, ...last });
    if (last.alive) return { ok: true, attempt, ...last };

    const left = deadline - Date.now();
    if (left <= 0) break;
    await delay(Math.min(intervalMs, left));
  }

  return {
    ok: false,
    aborted: false,
    attempt,
    ...(last || { alive: false, status: null, detail: 'timeout', ms: 0, path }),
    detail: `超时 ${timeoutMs}ms（最后状态: ${last?.detail ?? '未尝试'}）`,
  };
}

/**
 * 端口是否空闲。用于「杀完旧 server 后等端口真正释放」。
 * 连不上 = 空闲；连得上 = 仍被占用。
 */
export function portFree({ host = '127.0.0.1', port, timeoutMs = 500 } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const done = (free) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(false));
    socket.once('timeout', () => done(true));
    socket.once('error', () => done(true));
  });
}

export { delay };
