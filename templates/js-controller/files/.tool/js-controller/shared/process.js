// 进程与端口：起 server 子进程、按端口找 PID、按端口杀进程。
//
// 任务要求「直接通过端口关闭进程」——不依赖我们自己记的 PID：
//   - Windows: netstat -ano -p tcp → LISTENING 行的 PID → taskkill /T /F
//   - macOS/Linux: lsof -ti tcp:<port>（没有 lsof 时退回 ss -ltnp）→ kill -9
// PID / server.json 只作为诊断、复用与兜底，不作为唯一致命依据。
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { portFree, delay } from './probe.js';

export function assertPort(port) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`端口不合法: ${port}（应为 1~65535 的整数）`);
  }
  return n;
}

function pidsFromSs(out, port) {
  const pids = [];
  const portRe = new RegExp(`[:.]${port}\\s`);
  for (const line of out.split(/\r?\n/)) {
    if (!portRe.test(line)) continue;
    for (const m of line.matchAll(/pid=(\d+)/g)) {
      const pid = Number(m[1]);
      if (Number.isInteger(pid) && pid > 0) pids.push(pid);
    }
  }
  return [...new Set(pids)];
}

/** 端口上正在 LISTEN 的 PID 列表（去重）。 */
export function pidsOnPort(port) {
  const p = assertPort(port);
  if (process.platform === 'win32') {
    let out = '';
    try {
      out = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
    } catch {
      return [];
    }
    const pids = [];
    for (const line of out.split(/\r?\n/)) {
      if (!/LISTENING/i.test(line)) continue;
      const cols = line.trim().split(/\s+/);
      const local = cols[1] || '';
      if (!local.endsWith(`:${p}`)) continue;
      const pid = Number(cols[cols.length - 1]);
      if (Number.isInteger(pid) && pid > 0) pids.push(pid);
    }
    return [...new Set(pids)];
  }

  try {
    // 关键：只取 LISTEN 状态的套接字。裸 `lsof -ti tcp:port` 会把「连上来的
    // client」也列出来——主控自己就是 client，会把自己当 server PID，
    // 导致 --no-refresh 复用/出生轮匹配全错，甚至 --stop 杀掉自己。
    const out = execFileSync('lsof', ['-nP', `-iTCP:${p}`, '-sTCP:LISTEN', '-ti'], { encoding: 'utf8' });
    return [...new Set(out.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  } catch {
    // 最小容器里可能没有 lsof；ss 属于 iproute2，通常更常见。
    try {
      const out = execFileSync('ss', ['-ltnp'], { encoding: 'utf8' });
      return pidsFromSs(out, p);
    } catch {
      return [];
    }
  }
}

export function pidFile(runtimeDir) {
  return join(runtimeDir, 'server.pid');
}

export function writePidFile(runtimeDir, pid) {
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(pidFile(runtimeDir), String(pid), 'utf8');
}

export function readPidFile(runtimeDir) {
  const f = pidFile(runtimeDir);
  if (!existsSync(f)) return null;
  const n = Number(readFileSync(f, 'utf8').trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function clearPidFile(runtimeDir) {
  const f = pidFile(runtimeDir);
  if (existsSync(f)) rmSync(f, { force: true });
}

// server.json：当前在跑 server 的 pid / 端口 / 启动轮次。
// 复用（--no-refresh）时靠它知道「server 的日志最初落在哪一轮」，避免被 prune 掉。
export function serverInfoFile(runtimeDir) {
  return join(runtimeDir, 'server.json');
}

export function writeServerInfo(runtimeDir, info) {
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(serverInfoFile(runtimeDir), JSON.stringify(info, null, 2) + '\n', 'utf8');
}

export function readServerInfo(runtimeDir) {
  const f = serverInfoFile(runtimeDir);
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}

export function clearServerInfo(runtimeDir) {
  const f = serverInfoFile(runtimeDir);
  if (existsSync(f)) rmSync(f, { force: true });
}

function killPid(pid) {
  if (process.platform === 'win32') {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  process.kill(pid, 'SIGKILL');
}

/** 兜底关闭我们自己刚拉起的子进程（端口还没绑上时 netstat/lsof 看不见）。 */
export function killSpawned(pid, logger) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    killPid(pid);
    logger?.info(`已按 PID 清理本轮子进程: ${pid}`);
    return true;
  } catch (err) {
    logger?.warn(`按 PID 清理失败 ${pid}: ${err.message}`);
    return false;
  }
}

/**
 * 按端口关闭进程，并等端口真正释放。
 * 返回 { pids, killed, busy, reason? }。
 * busy=true 表示「端口仍被占用」——调用方（refresh）必须中止，不能继续起新 server。
 */
export async function killByPort({ port, logger, timeoutMs = 8000, host = '127.0.0.1' }) {
  const p = assertPort(port);
  const pids = pidsOnPort(p);

  if (!pids.length) {
    if (await portFree({ host, port: p })) {
      logger?.info(`端口 ${p} 上没有监听进程，无需关闭`);
      return { pids: [], killed: false, busy: false };
    }
    logger?.warn(`端口 ${p} 被占用，但找不到 PID（缺 lsof/ss 或无权限）`);
    return { pids: [], killed: false, busy: true, reason: 'no-pid' };
  }

  logger?.info(`端口 ${p} 上的旧进程: ${pids.join(', ')}，开始关闭`);
  const failed = [];
  for (const pid of pids) {
    try {
      killPid(pid);
      logger?.info(`已发送终止: PID ${pid}`);
    } catch (err) {
      failed.push({ pid, error: err.message });
      logger?.warn(`关闭 PID ${pid} 失败: ${err.message}`);
    }
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await portFree({ host, port: p })) {
      logger?.info(`端口 ${p} 已释放`);
      return { pids, killed: true, busy: false, failed };
    }
    await delay(150);
  }

  logger?.warn(`端口 ${p} 在 ${timeoutMs}ms 内仍未释放`);
  return { pids, killed: failed.length === 0, busy: true, failed, reason: 'still-busy' };
}

/**
 * Windows 上 mvn 是 mvn.cmd，直接 spawn('mvn') 会 ENOENT、spawn('mvn.cmd') 会 EINVAL；
 * 只有经 cmd.exe 才能跑。但 detached 的 cmd 会丢失 stdio 句柄，所以再套一层
 * supervisor.js（node.exe）：主控 detached 起 supervisor（句柄继承正常），
 * supervisor 非 detached 起 cmd 并 stdio: inherit——server 活得比主控久，日志也能落盘。
 * .exe（node 等）仍直连，避免多一层进程。
 */
function quoteWinArg(value) {
  const s = String(value);
  if (s === '') return '""';
  if (!/[\s"&|<>^()%!]/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function supervisorPath() {
  return fileURLToPath(new URL('./supervisor.js', import.meta.url));
}

function launchOf(command, args) {
  if (process.platform !== 'win32' || /\.exe$/i.test(command)) {
    return { command, args, viaCmd: false };
  }
  const line = [command, ...(args || []).map(quoteWinArg)].join(' ');
  return {
    command: process.execPath,
    args: [supervisorPath(), JSON.stringify({ line })],
    viaCmd: true,
    label: `cmd.exe /d /s /c ${line}`,
  };
}

/**
 * 以子进程启动 server，stdout/stderr 全部重定向到 logFile。
 * detached + unref：主控 JS 跑完 client 退出后，server 继续活着，
 * 下一轮 --no-refresh 就能复用它。
 */
export function spawnServer({ spec, logFile, logger, env = {} }) {
  mkdirSync(dirname(logFile), { recursive: true });
  const outFd = openSync(logFile, 'a');
  const errFd = openSync(logFile, 'a');
  const childEnv = {
    ...process.env,
    ...env,
    PORT: String(spec.port),
    SERVER_PORT: String(spec.port),
  };
  const launch = launchOf(spec.command, spec.args || []);

  logger?.info(`启动 server: ${spec.command} ${(spec.args || []).join(' ')}`);
  logger?.info(`cwd: ${spec.cwd}${launch.viaCmd ? `（Windows: ${launch.label}，经 supervisor 保活）` : ''}`);

  const child = spawn(launch.command, launch.args, {
    cwd: spec.cwd,
    env: childEnv,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, errFd],
  });
  child.unref();
  closeSync(outFd);
  closeSync(errFd);
  return child;
}
