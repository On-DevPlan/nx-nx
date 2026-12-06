// 运行结果与源码分家：clients/ 只放多版本 client 源码，server/ 只放 server 源码；
// 这里管的 runs/ 只放每轮产物：
//   runs/latest/      最新一轮的副本——脚本快照 + server.log + clients.log + logs/
//   runs/<时间戳>/    每一轮的原始闭环（历史）
//
// 为什么用「复制」而不是「移动 latest」：
//   - Windows 上 server 子进程可能还拿着日志句柄，rename 会失败；
//   - runs/<时间戳> 是原始闭环，latest 只是给人看的「最新一份」。
// 读取顺序：latest 看最新，runs/ 翻历史。
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export function roundStamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

export function createRoundDir(runsRoot, logger) {
  mkdirSync(runsRoot, { recursive: true });
  const base = roundStamp();
  let dir = join(runsRoot, base);
  let n = 1;
  while (existsSync(dir)) dir = join(runsRoot, `${base}-${n++}`);
  mkdirSync(dir, { recursive: true });
  logger?.info(`本轮目录: ${dir}`);
  return dir;
}

/** 把本轮真正用到的 server / client 脚本复制进本轮目录，便于事后追溯。 */
export function snapshotScripts({ roundDir, serverFile, clients = [] }) {
  mkdirSync(join(roundDir, 'clients'), { recursive: true });
  if (serverFile) copyFileSync(serverFile, join(roundDir, 'server.js'));
  for (const c of clients) {
    const label = c.version && c.version !== 'latest' ? `${c.name}@${c.version}` : c.name;
    copyFileSync(c.file, join(roundDir, 'clients', `${label}.js`));
  }
}

function isOurs(latestDir, roundsRoot) {
  const summary = join(latestDir, 'summary.json');
  if (!existsSync(summary)) return false;
  try {
    const data = JSON.parse(readFileSync(summary, 'utf8'));
    return Boolean(data?.round) && existsSync(join(roundsRoot, data.round));
  } catch {
    return false;
  }
}

function hasPayload(dir) {
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((n) => n !== '.gitkeep');
}

/** 兼容旧布局 / 外部手工放进来的 latest：先归档，别让新轮次直接盖掉。 */
export function archiveForeignLatest({ latestDir, roundsRoot, logger }) {
  if (!hasPayload(latestDir)) return null;
  if (isOurs(latestDir, roundsRoot)) return null;

  mkdirSync(roundsRoot, { recursive: true });
  const dest = join(roundsRoot, `${roundStamp()}-legacy`);
  try {
    renameSync(latestDir, dest);
  } catch {
    cpSync(latestDir, dest, { recursive: true });
    rmSync(latestDir, { recursive: true, force: true });
  }
  mkdirSync(latestDir, { recursive: true });
  writeFileSync(join(latestDir, '.gitkeep'), '', 'utf8');
  logger?.warn(`已把旧的 runs/latest 归档到 ${dest}`);
  return dest;
}

/** 用本轮目录重建 latest（整目录替换）；保留 .gitkeep 免得 git 报「跟踪文件被删」。 */
export function publishLatest({ roundDir, latestDir, logger }) {
  rmSync(latestDir, { recursive: true, force: true });
  cpSync(roundDir, latestDir, { recursive: true });
  writeFileSync(join(latestDir, '.gitkeep'), '', 'utf8');
  logger?.info(`latest 已更新: ${latestDir}`);
  return latestDir;
}

/**
 * 只保留最近 keep 轮（按目录名的时间戳序）。
 * protect 可以是单个目录名或数组：被复用的 server 的「出生轮」必须保留——
 * 它的 server.log 是那份 server 唯一的完整日志，删了就永久丢失。
 */
export function pruneRounds({ roundsRoot, keep = 20, protect, logger }) {
  if (!existsSync(roundsRoot)) return [];
  const names = readdirSync(roundsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'latest')
    .map((e) => e.name)
    .sort();
  const protectedNames = new Set(
    (Array.isArray(protect) ? protect : [protect]).filter(Boolean).map(String),
  );
  const excess = Math.max(0, names.length - keep);
  const toRemove = names.filter((n) => !protectedNames.has(n)).slice(0, excess);
  for (const name of toRemove) rmSync(join(roundsRoot, name), { recursive: true, force: true });
  if (toRemove.length) logger?.info(`清理旧轮次: ${toRemove.join(', ')}`);
  return toRemove;
}

export function roundName(roundDir) {
  return basename(roundDir);
}
