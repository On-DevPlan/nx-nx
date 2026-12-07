// 运行结果目录：
//   runs/latest/       **当前运行轮**，实时写入（server.log / clients.log / logs/）
//   runs/<时间戳>/     每轮完成后的归档副本
//
// 关键顺序：latest 先写、后归档。运行中直接 `tail -f runs/latest/clients.log`
// 就能看到当前轮，不用去猜时间戳目录；一轮结束后把 latest 整目录复制到
// runs/<时间戳>/，latest 继续保留（它仍然是这一轮的实时/最终形态）。
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function roundStamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

/** 本轮编号（= 归档目录名）。同一秒内多次运行会加序号避免碰撞。 */
export function newRunId(runsRoot) {
  const base = roundStamp();
  let id = base;
  let n = 1;
  while (existsSync(join(runsRoot, id))) id = `${base}-${n++}`;
  return id;
}

/** 按 server PID 找回它的「出生轮」：扫归档目录里的 summary，latest 不参与。 */
export function findOriginRound({ runsRoot, pid }) {
  if (!pid || !existsSync(runsRoot)) return null;
  const names = readdirSync(runsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== 'latest')
    .map((e) => e.name);
  for (const name of names) {
    const file = join(runsRoot, name, 'summary.json');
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

/**
 * 复用 server 时，server.log 一直写在 latest；把最新内容同步回它的出生轮，
 * 保证那份归档里的 server.log 至少更新到本轮结束。
 */
export function syncOriginServerLog({ latestDir, runsRoot, reused, originRound, runId, logger }) {
  if (!reused || !originRound || originRound === runId) return;
  const src = join(latestDir, 'server.log');
  const dest = join(runsRoot, originRound, 'server.log');
  if (!existsSync(src) || !existsSync(dest)) return;
  try {
    copyFileSync(src, dest);
    logger?.info(`server.log 已同步到出生轮 ${originRound}`);
  } catch (err) {
    logger?.warn(`同步 server.log 到出生轮失败: ${err.message}`);
  }
}

function hasPayload(dir) {
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((n) => n !== '.gitkeep');
}

function readSummary(dir) {
  const file = join(dir, 'summary.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 新起 server 前准备 latest：
 *   - 上一次已经完成并归档 → 直接清空；
 *   - 上一次没完成（没有对应 runs/<round>）→ 先移到 runs/<stamp>-incomplete；
 *   - 然后建一个干净的 latest。
 * 调用方必须保证旧 server 已经停止（否则 Windows 上 rename 会因日志句柄失败）。
 */
export function prepareLiveLatest({ latestDir, runsRoot, logger }) {
  mkdirSync(runsRoot, { recursive: true });
  if (hasPayload(latestDir)) {
    const summary = readSummary(latestDir);
    const archived = summary?.round && existsSync(join(runsRoot, summary.round));
    if (!archived) {
      const dest = join(runsRoot, `${roundStamp()}-incomplete`);
      try {
        renameSync(latestDir, dest);
      } catch {
        cpSync(latestDir, dest, { recursive: true });
        rmSync(latestDir, { recursive: true, force: true });
      }
      logger?.warn(`上一轮未完成，已归档到 ${dest}`);
    }
  }
  rmSync(latestDir, { recursive: true, force: true });
  mkdirSync(latestDir, { recursive: true });
  writeFileSync(join(latestDir, '.gitkeep'), '', 'utf8');
  return latestDir;
}

/**
 * 复用已运行 server 时，latest 保留 server.log（server 的 stdout 正写在里面），
 * 只清掉本轮的 client 产物与 summary。
 */
export function resetLiveForReuse({ latestDir, logger }) {
  mkdirSync(latestDir, { recursive: true });
  rmSync(join(latestDir, 'clients.log'), { force: true });
  rmSync(join(latestDir, 'summary.json'), { force: true });
  rmSync(join(latestDir, 'logs'), { recursive: true, force: true });
  rmSync(join(latestDir, 'clients'), { recursive: true, force: true });
  writeFileSync(join(latestDir, '.gitkeep'), '', 'utf8');
  logger?.info(`复用 ${latestDir}（保留 server.log，实时追加）`);
  return latestDir;
}

/** 把本轮真正用到的 server / client 脚本复制进 latest，便于事后追溯。 */
export function snapshotScripts({ roundDir, serverFile, clients = [] }) {
  mkdirSync(join(roundDir, 'clients'), { recursive: true });
  if (serverFile) copyFileSync(serverFile, join(roundDir, 'server.js'));
  for (const c of clients) {
    const label = c.version && c.version !== 'latest' ? `${c.name}@${c.version}` : c.name;
    copyFileSync(c.file, join(roundDir, 'clients', `${label}.js`));
  }
}

/** 本轮结束：latest 复制到 runs/<runId>/ 归档；latest 保留不动。 */
export function archiveLatest({ latestDir, runsRoot, runId, logger }) {
  mkdirSync(runsRoot, { recursive: true });
  const dest = join(runsRoot, runId);
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
  cpSync(latestDir, dest, { recursive: true });
  writeFileSync(join(dest, '.gitkeep'), '', 'utf8');
  logger?.info(`本轮已归档: ${dest}`);
  return dest;
}

/**
 * 只保留最近 keep 轮（按目录名的时间戳序），latest 永不参与。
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