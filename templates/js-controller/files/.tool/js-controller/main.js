#!/usr/bin/env node
// 唯一主控 JS：server 与 client 都从这里统一管理。
//
//   1. 读 config/（env.js + clients.js），自动登记新 client
//   2. refresh=true（默认）→ 按端口杀掉旧 server；false → 探活通过就复用
//   3. 子进程启动 server，stdout/stderr 重定向到本轮 server.log
//   4. JS 探活阻塞，直到服务活过来
//   5. 按 config 的 1/0 顺序执行 client（每个请求都经 shared/http 自动写日志）
//   6. 本轮目录 copy 成 runs/latest，旧的轮次留在 runs/<时间戳>
//
// 用法见 `node main.js --help`。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { env } from './config/env.js';
import {
  createLogger,
  discover,
  readClientsConfig,
  listRegisteredKeys,
  resolveServer,
  resolveClient,
  syncClientsConfig,
  createRoundDir,
  snapshotScripts,
  archiveForeignLatest,
  publishLatest,
  pruneRounds,
  roundName,
  createHttp,
  killByPort,
  killSpawned,
  spawnServer,
  pidsOnPort,
  probeOnce,
  waitForAlive,
  writePidFile,
  clearPidFile,
  readServerInfo,
  writeServerInfo,
  clearServerInfo,
} from './shared/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = join(HERE, 'clients');
const SERVER_ROOT = join(HERE, 'server');
const RUNS_ROOT = join(HERE, 'runs');
const LATEST_DIR = join(RUNS_ROOT, 'latest');
const RUNTIME_DIR = join(HERE, '.runtime');
const CONFIG_FILE = join(HERE, 'config', 'clients.js');

const HELP = `js-controller —— 一个 node main.js 管完整条启动链

用法:
  node main.js                      起/复用 server → 探活 → 跑 config 里为 1 的 client
  node main.js --no-refresh         探活通过就复用旧 server（不杀进程）
  node main.js --client ping@v1     临时只跑指定 client / 历史版本（忽略 0/1 开关）
  node main.js --only a,b           同 --client，可逗号分隔
  node main.js --server-version v1  指定 server 历史版本
  node main.js --list [--json]      列出自动发现的 server / client / 版本 / 开关
  node main.js --sync [--json]      重新登记 clients/ 下的新 client（默认 0）
  node main.js --stop [--json]      按端口关闭 server
  node main.js --json               运行结束后输出 summary JSON（日志不再打屏）
  node main.js --help

配置文件:
  config/env.js       环境变量 / 端口 / 探活路径 / refresh 默认值
  config/clients.js   每个 client@版本 的 1（执行）或 0（跳过）

目录约定（都由 main.js 维护）:
  clients/<名字>/latest.js    当前版本；同目录下的 v1.js / v2.js 是历史版本
  server/latest.js            server 启动脚本（默认 mvn spring-boot:run）
  runs/<时间戳>/              每一轮的脚本快照 + server.log + clients.log + logs/
  runs/latest/                最新一轮的副本（脚本 + 最新日志）
`;

function parseArgs(argv) {
  const out = {
    only: [],
    refresh: undefined,
    serverVersion: 'latest',
    list: false,
    sync: false,
    stop: false,
    json: false,
    help: false,
    unknown: [],
  };
  const takeValue = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} 需要一个值`);
    return v;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--sync') out.sync = true;
    else if (a === '--stop') out.stop = true;
    else if (a === '--json') out.json = true;
    else if (a === '--refresh') out.refresh = true;
    else if (a === '--no-refresh') out.refresh = false;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--server-version') out.serverVersion = takeValue(i++, a);
    else if (a === '--only' || a === '--client') {
      out.only.push(...takeValue(i++, a).split(',').map((s) => s.trim()).filter(Boolean));
    } else out.unknown.push(a);
  }
  return out;
}

function parseClientToken(token) {
  const at = token.lastIndexOf('@');
  if (at > 0) return { name: token.slice(0, at), version: token.slice(at + 1) || 'latest' };
  return { name: token, version: 'latest' };
}

function buildPlan({ clients, order, only }) {
  const picks = only.length
    ? only.map(parseClientToken)
    : order
        .filter((key) => clients[key])
        .map(parseClientToken);

  const seen = new Set();
  return picks
    .filter((p) => {
      const key = `${p.name}@${p.version}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((p) => ({ ...p, file: resolveClient(CLIENT_ROOT, p.name, p.version) }));
}

async function loadServerSpec(file) {
  const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  const raw = typeof mod.default === 'function' ? await mod.default({ env }) : mod.default;
  if (!raw || typeof raw !== 'object') throw new Error('server 脚本必须默认导出对象或返回对象的函数');
  if (!raw.command) throw new Error(`server 脚本缺少 command: ${file}`);
  return {
    command: String(raw.command),
    args: Array.isArray(raw.args) ? raw.args.map(String) : [],
    cwd: raw.cwd || HERE,
    port: Number(raw.port || env.PORT),
    probePath: raw.probePath || env.PROBE_PATH,
    startupTimeoutMs: Number(raw.startupTimeoutMs || env.STARTUP_TIMEOUT_MS),
  };
}

function findOriginRound(pid) {
  if (!pid || !existsSync(RUNS_ROOT)) return null;
  const names = readdirSync(RUNS_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'latest')
    .map((e) => e.name);
  for (const name of names) {
    const file = join(RUNS_ROOT, name, 'summary.json');
    if (!existsSync(file)) continue;
    try {
      const s = JSON.parse(readFileSync(file, 'utf8'));
      if (Number(s.serverPid) === Number(pid) && s.spawned) return name;
    } catch {
      // 坏 summary 不阻止找回其它轮次
    }
  }
  return null;
}

function printList({ server, keys, config }) {
  const lines = [`server  latest=${server.latest ? 'yes' : 'no'}  versions: ${server.versions.join(', ') || '(无)'}`];
  lines.push('clients:');
  if (!keys.length) lines.push('  (无)');
  for (const key of keys) {
    lines.push(`  [${config[key] ? '1' : '0'}] ${key}`);
  }
  return lines.join('\n');
}

async function listCommand(args, logger) {
  const found = discover({ clientRoot: CLIENT_ROOT, serverRoot: SERVER_ROOT });
  const keys = listRegisteredKeys(CLIENT_ROOT);
  // --list 是只读命令：新版本只在内存里补 0，不落盘（落盘交给 run / --sync）。
  const current = await readClientsConfig(CONFIG_FILE);
  const config = {};
  for (const key of keys) {
    const name = key.slice(0, key.lastIndexOf('@'));
    const value = current.clients[key] ?? current.clients[name];
    config[key] = value === undefined ? 0 : value;
  }
  if (args.json) {
    process.stdout.write(JSON.stringify({ root: HERE, ...found, keys, config }, null, 2) + '\n');
    return 0;
  }
  logger.info(printList({ ...found, keys, config }));
  return 0;
}

async function syncCommand(args) {
  const result = await syncClientsConfig({ clientRoot: CLIENT_ROOT, configFile: CONFIG_FILE, force: true });
  if (args.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    const added = result.added.length ? `新增: ${result.added.join(', ')}（默认 0）` : '没有新增 client';
    process.stdout.write(`已登记 -> ${CONFIG_FILE}\n${added}\n`);
  }
  return 0;
}

async function stopCommand(args, logger) {
  // 端口以 server 脚本为准：server/latest.js（或 --server-version）可以把 port
  // 覆盖成与 config/env.js 不同的值，--stop 必须杀同一个端口。
  let port = env.PORT;
  try {
    const spec = await loadServerSpec(resolveServer(SERVER_ROOT, args.serverVersion));
    port = spec.port;
  } catch (err) {
    logger.warn(`读取 server 版本失败，退回 env.PORT=${port}: ${err.message}`);
  }
  const result = await killByPort({ port, logger, timeoutMs: env.STOP_TIMEOUT_MS });
  if (!result.busy) {
    clearPidFile(RUNTIME_DIR);
    clearServerInfo(RUNTIME_DIR);
  }
  if (args.json) {
    process.stdout.write(JSON.stringify({ port, ...result }, null, 2) + '\n');
  } else {
    logger.info(result.pids.length ? `已关闭端口 ${port}（${result.pids.join(', ')}）` : `端口 ${port} 无进程`);
  }
  return result.busy ? 1 : 0;
}

async function runClients({ plan, logger, roundDir, serverInfo, clientEnv }) {
  const results = [];
  for (const client of plan) {
    const label = client.version === 'latest' ? client.name : `${client.name}@${client.version}`;
    // 每个 client 一条独立日志，同时双写主控的 clients.log：
    // 按 client 看细节，按时间线看整轮，各取所需。
    const cLogger = createLogger({
      file: join(roundDir, 'logs', `${label.replace(/[^A-Za-z0-9._@-]/g, '_')}.log`),
      alsoFile: logger.file,
      scope: `client:${label}`,
      level: logger.level,
      mirror: logger.mirror,
    });
    cLogger.info(`开始 ${label}`);
    const started = Date.now();
    try {
      const mod = await import(`${pathToFileURL(client.file).href}?t=${Date.now()}`);
      const fn = mod.default || mod.run;
      if (typeof fn !== 'function') throw new Error('client 需要默认导出 async function run(ctx)');
      const value = await fn({
        env: clientEnv,
        root: HERE,
        logger: cLogger,
        http: createHttp({
          env: clientEnv,
          logger: cLogger,
          context: {
            client: { name: client.name, version: client.version },
            round: roundName(roundDir),
            serverPid: serverInfo.pid,
          },
        }),
        server: serverInfo,
        client,
      });
      const ms = Date.now() - started;
      results.push({ name: client.name, version: client.version, ok: true, ms, status: value?.status ?? null });
      cLogger.info(`完成 ${client.name} (${client.version}) ${ms}ms`);
    } catch (err) {
      const ms = Date.now() - started;
      results.push({ name: client.name, version: client.version, ok: false, ms, error: err.message });
      cLogger.error(`失败 ${client.name} (${client.version}) ${ms}ms: ${err.message}`);
      if (!env.CONTINUE_ON_CLIENT_ERROR) break;
    }
  }
  return results;
}

function writeSummary(roundDir, summary) {
  writeFileSync(join(roundDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
}

async function runCommand(args) {
  const consoleLogger = createLogger({ scope: 'main', level: env.VERBOSE ? 'debug' : 'info', mirror: !args.json });

  // 自动登记：新 client 默认 0；只有真的新增才改文件。
  let cfg;
  try {
    cfg = await syncClientsConfig({ clientRoot: CLIENT_ROOT, configFile: CONFIG_FILE });
  } catch (err) {
    throw new Error(`config/clients.js 读取失败（请检查语法）: ${err.message}`);
  }
  if (cfg.added.length) consoleLogger.info(`自动登记新版本: ${cfg.added.join(', ')}（默认 0，改 config/clients.js 后生效）`);

  const serverFile = resolveServer(SERVER_ROOT, args.serverVersion);
  const spec = await loadServerSpec(serverFile);
  // client 的 http 必须以 server 脚本的 port 为准（server 脚本可覆盖 env.PORT）。
  const clientEnv = { ...env, PORT: spec.port };
  const plan = buildPlan({ ...cfg, only: args.only });
  const refresh = args.refresh ?? env.REFRESH;

  archiveForeignLatest({ latestDir: LATEST_DIR, roundsRoot: RUNS_ROOT, logger: consoleLogger });
  const roundDir = createRoundDir(RUNS_ROOT, consoleLogger);
  snapshotScripts({ roundDir, serverFile, clients: plan });

  const logger = createLogger({
    file: join(roundDir, 'clients.log'),
    scope: 'main',
    level: env.VERBOSE ? 'debug' : 'info',
    mirror: !args.json,
  });
  logger.info(`round=${roundName(roundDir)} refresh=${refresh} server=${spec.command} ${spec.args.join(' ')}`);
  logger.info(`server 版本: ${args.serverVersion}；client: ${plan.length ? plan.map((c) => `${c.name}@${c.version}`).join(', ') : '(无)'}`);

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let reused = false;
  let spawned = false;
  let serverPid = null;
  let childPid = null;
  let childExit = null;
  let child = null;
  let startup = null;
  let originRound = null;

  try {
    if (!refresh) {
      const probe = await probeOnce({ host: env.HOST, port: spec.port, path: spec.probePath, timeoutMs: 2000 });
      if (probe.alive) {
        reused = true;
        const info = readServerInfo(RUNTIME_DIR);
        // 端口反查失败（缺 lsof/ss 或权限不足）时，用上一次写下的 pid 兜底；
        // 否则复用轮的 serverPid 会变 null，出生轮保护与 summary 都失真。
        serverPid = pidsOnPort(spec.port)[0] ?? info?.pid ?? null;
        // 复用时要记住「这个 server 的完整日志在哪一轮」——prune 必须保护它。
        originRound = info && Number(info.pid) === Number(serverPid) ? info.round : null;
        if (!originRound) originRound = findOriginRound(serverPid);
        writeServerInfo(RUNTIME_DIR, {
          pid: serverPid,
          port: spec.port,
          round: originRound,
          reused: true,
          updatedAt: new Date().toISOString(),
        });
        const originLog = originRound ? `runs/${originRound}/server.log` : '(未找到原始轮次)';
        writeFileSync(
          join(roundDir, 'server.log'),
          `[js-controller] 复用已在运行的 server（pid=${serverPid ?? '未知'}，${probe.detail}）。\n` +
            `它的完整日志在: ${originLog}\n本轮 server.log 只保留这条说明。\n`,
          'utf8',
        );
        logger.info(`复用已运行 server（pid=${serverPid ?? '未知'}），原始日志: ${originLog}`);
      } else {
        logger.info(`--no-refresh 但探活失败（${probe.detail}），改为启动新 server`);
      }
    }

    if (!reused) {
      if (refresh) {
        const killed = await killByPort({ port: spec.port, logger, timeoutMs: env.STOP_TIMEOUT_MS });
        if (killed.busy) {
          throw new Error(
            `端口 ${spec.port} 未释放（${killed.reason || 'still-busy'}），refresh 中止：` +
              '拒绝在旧 server 仍在运行时启动新的（否则探活会命中旧服务）。',
          );
        }
      }
      writeFileSync(join(roundDir, 'server.log'), `[js-controller] ${new Date().toISOString()} 启动 server\n`, 'utf8');
      child = spawnServer({ spec, logFile: join(roundDir, 'server.log'), logger });
      spawned = true;
      childPid = child.pid ?? null;
      serverPid = childPid;
      originRound = roundName(roundDir);
      if (serverPid) {
        writePidFile(RUNTIME_DIR, serverPid);
        writeServerInfo(RUNTIME_DIR, {
          pid: serverPid,
          port: spec.port,
          round: originRound,
          reused: false,
          updatedAt: new Date().toISOString(),
        });
      }
      child.once('exit', (code, signal) => {
        childExit = { code, signal };
        logger.warn(`server 进程退出 code=${code} signal=${signal}`);
      });
      // 命令不存在（例如内网没装 mvn）时 spawn 走 'error' 而不是 'exit'。
      // 不接这个事件会一直等到探活超时，错误现场也被掩埋。
      child.once('error', (err) => {
        childExit = { code: null, signal: null, error: err.message };
        logger.error(`server 启动失败: ${err.message}`);
      });
    }

    startup = await waitForAlive({
      host: env.HOST,
      port: spec.port,
      path: spec.probePath,
      timeoutMs: spec.startupTimeoutMs,
      intervalMs: env.PROBE_INTERVAL_MS,
      onAttempt: (a) => {
        if (a.attempt === 1 || a.alive || a.attempt % 10 === 0) {
          logger.info(`探活 #${a.attempt} ${a.detail} (${a.ms}ms)`);
        }
      },
      shouldAbort: () => {
        if (!childExit) return null;
        if (childExit.error) return `server 启动失败: ${childExit.error}`;
        return `server 提前退出 code=${childExit.code} signal=${childExit.signal}`;
      },
    });
    if (!startup.ok) throw new Error(`server 未通过探活: ${startup.detail}`);

    logger.info(`探活通过（${startup.detail}，第 ${startup.attempt} 次）`);

    // Windows 上 .cmd 经 cmd.exe 代理时，child.pid 是 cmd 的 PID；
    // 真正监听端口的是它的子进程（mvn → java）。以端口反查到的实际 PID 为准，
    // 否则 --no-refresh 复用永远对不上「出生轮」，prune 会误删完整 server.log。
    if (spawned) {
      const livePid = pidsOnPort(spec.port)[0] ?? null;
      if (livePid && livePid !== serverPid) {
        logger.info(`实际监听进程 pid=${livePid}（启动器 pid=${serverPid ?? '未知'}）`);
        serverPid = livePid;
        writePidFile(RUNTIME_DIR, serverPid);
        writeServerInfo(RUNTIME_DIR, {
          pid: serverPid,
          port: spec.port,
          round: originRound,
          reused: false,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const results = await runClients({
      plan,
      logger,
      roundDir,
      clientEnv,
      serverInfo: { pid: serverPid, reused, spawned, spec },
    });

    const summary = {
      tool: 'js-controller',
      round: roundName(roundDir),
      ok: results.every((r) => r.ok),
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      host: env.HOST,
      port: spec.port,
      probePath: spec.probePath,
      refresh,
      reused,
      spawned,
      serverPid,
      serverVersion: args.serverVersion,
      serverOriginRound: originRound,
      startup,
      clients: results,
    };
    writeSummary(roundDir, summary);
    publishLatest({ roundDir, latestDir: LATEST_DIR, logger });
    pruneRounds({
      roundsRoot: RUNS_ROOT,
      keep: env.ARCHIVE_RUNS,
      // 被复用的 server 的出生轮必须留：那份 server.log 是它唯一的完整日志。
      protect: [roundName(roundDir), originRound],
      logger,
    });

    if (args.json) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    else {
      logger.info(`完成：${results.filter((r) => r.ok).length}/${results.length} 个 client 成功`);
      logger.info(`最新日志: ${join(LATEST_DIR, 'clients.log')}`);
    }
    return summary.ok ? 0 : 1;
  } catch (err) {
    const summary = {
      tool: 'js-controller',
      round: roundName(roundDir),
      ok: false,
      error: err.message,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      refresh,
      reused,
      spawned,
      serverPid,
      serverVersion: args.serverVersion,
      startup,
    };
    writeSummary(roundDir, summary);
    logger.error(`本轮失败: ${err.message}`);
    if (spawned) {
      logger.warn('清理本轮启动的 server（先按端口，兜底按 PID）');
      await killByPort({ port: spec.port, logger, timeoutMs: env.STOP_TIMEOUT_MS }).catch(() => {});
      // 端口还没绑上时 netstat/lsof 找不到它，用刚拿到的 PID 兜底。
      if (serverPid) killSpawned(serverPid, logger);
      if (childPid && childPid !== serverPid) killSpawned(childPid, logger);
      clearPidFile(RUNTIME_DIR);
      clearServerInfo(RUNTIME_DIR);
    }
    publishLatest({ roundDir, latestDir: LATEST_DIR, logger });
    if (args.json) process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
    return 1;
  }
}

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${HELP}`);
    return 1;
  }

  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.unknown.length) {
    process.stderr.write(`未知参数: ${args.unknown.join(' ')}\n\n${HELP}`);
    return 1;
  }

  const logger = createLogger({ scope: 'main', level: env.VERBOSE ? 'debug' : 'info', mirror: !args.json });
  try {
    if (args.stop) return await stopCommand(args, logger);
    if (args.sync) return await syncCommand(args);
    if (args.list) return await listCommand(args, logger);
    return await runCommand(args);
  } catch (err) {
    if (args.json) process.stdout.write(JSON.stringify({ tool: 'js-controller', ok: false, error: err.message }, null, 2) + '\n');
    else process.stderr.write(`js-controller 失败: ${err.message}\n`);
    if (env.VERBOSE) process.stderr.write(`${err.stack}\n`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
