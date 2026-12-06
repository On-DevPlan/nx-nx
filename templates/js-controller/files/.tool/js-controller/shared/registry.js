// 自动发现：扫目录即注册。没有手写清单，也没有「忘了登记」。
//
//   clients/<name>/latest.js   → 一个 client，默认跑 latest
//   clients/<name>/v1.js       → 历史版本（文件名即版本号，可任意命名）
//   server/latest.js            → 当前 server 启动脚本
//   server/v1.js                → 历史 server 版本
//
// runs/ 是运行期产物目录，和 clients/ 完全分开：client 名只与 clients/ 下的目录有关。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const RESERVED = new Set(['latest']);
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function assertClientName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new Error('client 名不能为空');
  if (!NAME_RE.test(name)) throw new Error(`非法 client 名: ${name}（字母/数字/._-）`);
  if (RESERVED.has(name)) throw new Error(`client 名 ${name} 是运行期保留目录，请换一个`);
  return name;
}

/**
 * 版本号同时是文件名：必须挡住 `/`、`\`、`..`。
 * 否则 --client ping@../../evil 会把控制器目录之外的任意 .js 拉进来执行。
 */
export function assertVersion(raw, kind = '版本') {
  const version = String(raw ?? 'latest').trim() || 'latest';
  if (!VERSION_RE.test(version) || version.includes('..')) {
    throw new Error(`非法${kind}: ${version}（只允许字母/数字/._-，且不能含 ..）`);
  }
  return version;
}

/** 版本排序：latest 永远第一，其余按自然数序（v2 < v10，而不是 v10 < v2）。 */
export function compareVersions(a, b) {
  if (a === b) return 0;
  if (a === 'latest') return -1;
  if (b === 'latest') return 1;
  return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
}

export function listVersions(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.js') && statSync(join(dir, f)).isFile())
    .map((f) => f.slice(0, -3))
    .sort(compareVersions);
}

export function listClientNames(clientRoot) {
  if (!existsSync(clientRoot)) return [];
  return readdirSync(clientRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !RESERVED.has(e.name))
    .map((e) => e.name)
    .filter((name) => existsSync(join(clientRoot, name, 'latest.js')))
    .sort();
}

// old* 是归档版本：仍可用 --client name@oldX 回跑，但不登记进 config，
// 避免配置文件被历史版本塞满。
export function isHiddenVersion(version) {
  return /^old/i.test(String(version));
}

export function listRegisteredVersions(dir) {
  return listVersions(dir).filter((v) => !isHiddenVersion(v));
}

/** 配置里的 key：client 名 + 文件名（版本），例如 ping@latest / ping@v1。 */
export function versionKey(name, version) {
  return `${name}@${version || 'latest'}`;
}

/** 所有应出现在 config/clients.js 里的 key（按 client 名、版本自然序）。 */
export function listRegisteredKeys(clientRoot) {
  const keys = [];
  for (const name of listClientNames(clientRoot)) {
    for (const version of listRegisteredVersions(join(clientRoot, name))) {
      keys.push(versionKey(name, version));
    }
  }
  return keys;
}

export function resolveVersioned({ dir, kind, version = 'latest' }) {
  const wanted = assertVersion(version, `${kind} 版本`);
  const file = join(dir, `${wanted}.js`);
  if (!existsSync(file)) {
    const avail = listVersions(dir);
    throw new Error(
      `${kind} 版本 ${wanted} 不存在（${dir}）。可用: ${avail.length ? avail.join(', ') : '(无)'}`,
    );
  }
  return file;
}

export function resolveClient(clientRoot, name, version = 'latest') {
  const safe = assertClientName(name);
  return resolveVersioned({ dir: join(clientRoot, safe), kind: `client ${safe}`, version });
}

export function resolveServer(serverRoot, version = 'latest') {
  return resolveVersioned({ dir: serverRoot, kind: 'server', version });
}

export function listServerVersions(serverRoot) {
  return listVersions(serverRoot);
}

/** 自动登记需要的完整视图。 */
export function discover({ clientRoot, serverRoot }) {
  return {
    server: {
      versions: listServerVersions(serverRoot),
      latest: existsSync(join(serverRoot, 'latest.js')),
    },
    clients: listClientNames(clientRoot).map((name) => ({
      name,
      versions: listVersions(join(clientRoot, name)),
    })),
  };
}
