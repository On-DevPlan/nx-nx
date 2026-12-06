// 自动登记：把 clients/<名字>/<版本>.js 合并进 config/clients.js。
//
// 配置 key 就是「client 名 + 文件名（版本）」：ping@latest / ping@v1 / ping@v2。
//   - 每次 `node main.js` 都扫一遍版本目录，新版本自动补一行（默认 0）；
//   - 用户只改 0 / 1，值会被保留；
//   - old* 开头的文件是归档版本，不登记（仍可 --client name@oldX 临时回跑）。
// 只有「真的新增 / 迁移了旧 key / 删了失效 key」时才重写文件，避免动用户的格式。
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { compareVersions, listRegisteredKeys, versionKey } from './registry.js';

export const DEFAULT_CONFIG = `// client 开关 —— 日常只改 0 / 1。
//
// key 的格式: client名@版本，版本就是 clients/<名字>/<文件名>.js 的文件名。
//   1 = server 探活成功后执行
//   0 = 跳过
//
// 每次 node main.js 都会扫一遍 clients/，新版本自动补一行（默认 0）。
// old* 开头的文件是归档版本，不登记进这里；临时回跑用 --client <名字>@old<版本>。
export const clients = {
};
`;

export async function readClientsConfig(file) {
  if (!existsSync(file)) return { clients: {}, order: [] };
  const mod = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
  const clients = mod.clients && typeof mod.clients === 'object' ? mod.clients : {};
  const order = Array.isArray(mod.order) ? mod.order.map(String) : [];
  return { clients, order };
}

function splitKey(key) {
  const text = String(key);
  const at = text.lastIndexOf('@');
  if (at > 0) return { name: text.slice(0, at), version: text.slice(at + 1) || 'latest' };
  return { name: text, version: 'latest' };
}

function sortKeys(keys) {
  return [...keys].sort((a, b) => {
    const left = splitKey(a);
    const right = splitKey(b);
    if (left.name !== right.name) return left.name.localeCompare(right.name);
    return compareVersions(left.version, right.version);
  });
}

export function renderClientsConfig({ clients, order }) {
  const keys = sortKeys(Object.keys(clients));
  const ordered = order && order.length ? order.filter((k) => keys.includes(k)) : keys;
  const lines = [
    '// client 开关 —— 日常只改 0 / 1。',
    '//',
    '// key: client名@版本；版本就是 clients/<名字>/<文件名>.js 的文件名。',
    '//   1 = server 探活成功后执行',
    '//   0 = 跳过',
    '//',
    '// 每次 node main.js 自动扫版本并补新行（默认 0）；old* 是归档版本，不登记。',
    'export const clients = {',
    ...keys.map((k) => `  ${JSON.stringify(k)}: ${clients[k] ? 1 : 0},`),
    '};',
    '',
    'export const order = [',
    ...ordered.map((k) => `  ${JSON.stringify(k)},`),
    '];',
    '',
  ];
  return lines.join('\n');
}

/**
 * 合并发现结果。返回的 clients / order 都是 `client@版本` key。
 * @returns {{clients:Record<string,number>, order:string[], added:string[], migrated:string[], stale:string[], changed:boolean}}
 */
export async function syncClientsConfig({ clientRoot, configFile, force = false }) {
  const discovered = listRegisteredKeys(clientRoot);
  const current = await readClientsConfig(configFile);
  const values = {};
  const migrated = [];
  const stale = [];

  for (const [rawKey, rawValue] of Object.entries(current.clients)) {
    const { name, version } = splitKey(rawKey);
    const key = versionKey(name, version);
    if (rawKey !== key) migrated.push(rawKey);
    if (!discovered.includes(key)) {
      stale.push(rawKey);
      continue;
    }
    if (!(key in values)) values[key] = rawValue;
  }

  const added = [];
  for (const key of discovered) {
    if (!(key in values)) {
      values[key] = 0;
      added.push(key);
    }
  }

  const order = sortKeys(Object.keys(values));
  const changed =
    force || added.length > 0 || migrated.length > 0 || stale.length > 0 || !existsSync(configFile);

  if (changed) atomicWrite(configFile, renderClientsConfig({ clients: values, order }));
  return { clients: values, order, added, migrated, stale, changed };
}

// 先写临时文件再改名：主控启动时刷新配置，写到一半断电也不会留下半个 JS 文件。
function atomicWrite(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, 'utf8');
  try {
    renameSync(tmp, file);
  } catch {
    writeFileSync(file, text, 'utf8');
  }
}
