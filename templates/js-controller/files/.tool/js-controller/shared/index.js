// shared 的唯一入口：client / server / 主控都从这里拿能力，
// 避免各自 import 到不同层级，日后搬文件时到处改。
export { createLogger, formatLine, stamp } from './log.js';
export { probeOnce, waitForAlive, portFree, delay } from './probe.js';
export { request, createHttp, HttpError } from './http.js';
export {
  assertPort,
  pidsOnPort,
  killByPort,
  killSpawned,
  spawnServer,
  pidFile,
  readPidFile,
  writePidFile,
  clearPidFile,
  serverInfoFile,
  readServerInfo,
  writeServerInfo,
  clearServerInfo,
} from './process.js';
export {
  RESERVED,
  assertClientName,
  assertVersion,
  compareVersions,
  listVersions,
  listRegisteredVersions,
  listRegisteredKeys,
  isHiddenVersion,
  versionKey,
  listClientNames,
  listServerVersions,
  resolveClient,
  resolveServer,
  discover,
} from './registry.js';
export {
  roundStamp,
  newRunId,
  findOriginRound,
  prepareLiveLatest,
  resetLiveForReuse,
  snapshotScripts,
  archiveLatest,
  syncOriginServerLog,
  pruneRounds,
} from './rounds.js';
export { runClients } from './clients-runner.js';
export { syncClientsConfig, readClientsConfig, renderClientsConfig, DEFAULT_CONFIG } from './config-sync.js';
