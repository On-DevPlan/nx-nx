#!/usr/bin/env node
// 初始化 / 维护脚本 —— 复制到已有项目后先跑 `node scripts/init.js`。
//
// 它是幂等的：只补缺失的目录与文件，不覆盖已经存在的东西（除非 --force）。
//
//   node scripts/init.js                 补齐目录 / 配置 / .gitignore
//   node scripts/init.js --check         只检查，不写盘；缺什么就报什么
//   node scripts/init.js --client orders 新建 clients/orders/latest.js（默认 0）
//   node scripts/init.js --snapshot ping 把 ping 的 latest.js 另存为下一个 vN.js
//   node scripts/init.js --snapshot-server
//   node scripts/init.js --list          打印自动发现结果
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  assertClientName,
  discover,
  listVersions,
  syncClientsConfig,
} from '../shared/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CONFIG_DIR = join(ROOT, 'config');
const CLIENT_ROOT = join(ROOT, 'clients');
const SERVER_ROOT = join(ROOT, 'server');
const RUNS_ROOT = join(ROOT, 'runs');
const LATEST_DIR = join(RUNS_ROOT, 'latest');

const DEFAULT_PACKAGE = {
  name: 'js-controller',
  version: '0.1.0',
  private: true,
  type: 'module',
  engines: { node: '>=18.2' },
  scripts: {
    start: 'node main.js',
    list: 'node main.js --list',
    stop: 'node main.js --stop',
    init: 'node scripts/init.js',
    check: 'node scripts/init.js --check',
  },
};

const DEFAULT_ENV = `// 环境变量（init.js 补的默认值；按项目改）
function num(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function argsFrom(raw) {
  if (!raw) return [];
  const text = String(raw).trim();
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return text.split(/\\s+/).filter(Boolean);
}

export const env = {
  HOST: process.env.JSC_HOST || '127.0.0.1',
  PORT: num(process.env.JSC_PORT, 18080),
  PROBE_PATH: process.env.JSC_PROBE_PATH || '/actuator/health',
  PROBE_INTERVAL_MS: num(process.env.JSC_PROBE_INTERVAL_MS, 500),
  STARTUP_TIMEOUT_MS: num(process.env.JSC_STARTUP_TIMEOUT_MS, 120000),
  STOP_TIMEOUT_MS: num(process.env.JSC_STOP_TIMEOUT_MS, 8000),
  SERVER_CMD: process.env.JSC_SERVER_CMD || '',
  SERVER_ARGS: argsFrom(process.env.JSC_SERVER_ARGS),
  SERVER_CWD: process.env.JSC_SERVER_CWD || '',
  BASE_PATH: process.env.JSC_BASE_PATH || '',
  REQUEST_TIMEOUT_MS: num(process.env.JSC_REQUEST_TIMEOUT_MS, 15000),
  REQUEST_LOG: process.env.JSC_REQUEST_LOG || 'structured',
  REQUEST_LOG_BODY_LIMIT: Math.max(0, Number(process.env.JSC_REQUEST_LOG_BODY_LIMIT) || 0),
  REQUEST_LOG_JSON: process.env.JSC_REQUEST_LOG_JSON !== '0',
  REQUEST_LOG_PRETTY_JSON: process.env.JSC_REQUEST_LOG_PRETTY_JSON !== '0',
  REQUEST_LOG_ESCAPE_NEWLINES: process.env.JSC_REQUEST_LOG_ESCAPE_NEWLINES !== '0',
  REFRESH: process.env.JSC_REFRESH !== '0',
  ARCHIVE_RUNS: num(process.env.JSC_ARCHIVE_RUNS, 20),
  CONTINUE_ON_CLIENT_ERROR: process.env.JSC_CONTINUE_ON_CLIENT_ERROR !== '0',
  VERBOSE: process.env.JSC_VERBOSE === '1',
};
`;

// 这些是控制器本体，init.js 只检查、不重建；缺失说明安装不完整。
const CORE_FILES = [
  'main.js',
  'shared/index.js',
  'shared/http.js',
  'shared/log.js',
  'shared/probe.js',
  'shared/process.js',
  'shared/registry.js',
  'shared/rounds.js',
  'shared/supervisor.js',
  'shared/config-sync.js',
  'scripts/init.js',
];

const DEFAULT_GITIGNORE = `runs/*
!runs/.gitkeep
!runs/latest/
runs/latest/*
!runs/latest/.gitkeep
.runtime/
`;

const CLIENT_TEMPLATE = (name) => `// client: ${name} —— 一个请求一个文件。
// 默认导出 async function run(ctx)；ctx.http 的每个请求都会自动写 clients.log。
export const meta = {
  name: ${JSON.stringify(name)},
  description: 'GET /${name} —— 按业务改路径与断言',
};

export default async function run(ctx) {
  const res = await ctx.http.get('/${name}', { label: ${JSON.stringify(name)} });
  ctx.logger.info(${JSON.stringify(name + ' 成功')} + ': HTTP ' + res.status);
  return res;
}
`;

function ensureDir(dir, actions) {
  if (existsSync(dir)) return;
  mkdirSync(dir, { recursive: true });
  actions.push(`mkdir ${dir}`);
}

function ensureFile(file, content, { force = false } = {}, actions) {
  const existed = existsSync(file);
  if (existed && !force) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  actions.push(`${existed ? 'overwrite' : 'create'} ${file}`);
}

function ensureGitkeep(dir, actions) {
  const file = join(dir, '.gitkeep');
  if (!existsSync(file)) writeFileSync(file, '', 'utf8');
  actions.push(`keep ${dir}`);
}

function nextVersionName(versions) {
  let max = 0;
  for (const v of versions) {
    const m = /^v(\d+)$/.exec(v);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `v${max + 1}`;
}

function parseArgs(argv) {
  const out = { check: false, list: false, json: false, force: false, client: null, snapshot: null, snapshotServer: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--list') out.list = true;
    else if (a === '--json') out.json = true;
    else if (a === '--force') out.force = true;
    else if (a === '--snapshot-server') out.snapshotServer = true;
    else if (a === '--client') out.client = argv[++i];
    else if (a === '--snapshot') out.snapshot = argv[++i];
    else throw new Error(`未知参数: ${a}`);
  }
  return out;
}

function check({ json }) {
  const required = [
    join(ROOT, 'package.json'),
    join(CONFIG_DIR, 'env.js'),
    join(CONFIG_DIR, 'clients.js'),
    join(SERVER_ROOT, 'latest.js'),
    CLIENT_ROOT,
    RUNS_ROOT,
    LATEST_DIR,
    ...CORE_FILES.map((p) => join(ROOT, p)),
  ];
  const missing = required.filter((p) => !existsSync(p));
  const found = discover({ clientRoot: CLIENT_ROOT, serverRoot: SERVER_ROOT });
  const report = { root: ROOT, ok: missing.length === 0, missing, ...found };

  if (json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  else {
    process.stdout.write(`js-controller: ${ROOT}\n`);
    process.stdout.write(missing.length ? `缺失:\n  ${missing.join('\n  ')}\n` : '结构完整\n');
    process.stdout.write(`server 版本: ${found.server.versions.join(', ') || '(无)'}\n`);
    for (const c of found.clients) {
      process.stdout.write(`client ${c.name}: ${c.versions.join(', ')}\n`);
    }
  }
  return missing.length === 0 ? 0 : 1;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.check) return check(args);

  if (args.list) {
    const found = discover({ clientRoot: CLIENT_ROOT, serverRoot: SERVER_ROOT });
    process.stdout.write(JSON.stringify(found, null, 2) + '\n');
    return 0;
  }

  if (args.client) {
    const name = assertClientName(args.client);
    const dir = join(CLIENT_ROOT, name);
    const file = join(dir, 'latest.js');
    if (existsSync(file) && !args.force) throw new Error(`已存在: ${file}（--force 覆盖）`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, CLIENT_TEMPLATE(name), 'utf8');
    const cfg = await syncClientsConfig({ clientRoot: CLIENT_ROOT, configFile: join(CONFIG_DIR, 'clients.js') });
    process.stdout.write(`已创建 ${file}\n已登记到 config/clients.js（默认 0）。\n`);
    if (cfg.added.length === 0) process.stdout.write('（该名字之前已在配置里）\n');
    return 0;
  }

  if (args.snapshot) {
    const name = assertClientName(args.snapshot);
    const dir = join(CLIENT_ROOT, name);
    const latest = join(dir, 'latest.js');
    if (!existsSync(latest)) throw new Error(`找不到 latest.js: ${latest}`);
    const next = nextVersionName(listVersions(dir));
    const dest = join(dir, `${next}.js`);
    copyFileSync(latest, dest);
    await syncClientsConfig({ clientRoot: CLIENT_ROOT, configFile: join(CONFIG_DIR, 'clients.js') });
    process.stdout.write(`已快照 ${latest} -> ${dest}（已登记 ${name}@${next}，默认 0）\n`);
    return 0;
  }

  if (args.snapshotServer) {
    const latest = join(SERVER_ROOT, 'latest.js');
    if (!existsSync(latest)) throw new Error(`找不到 ${latest}`);
    const next = nextVersionName(listVersions(SERVER_ROOT));
    const dest = join(SERVER_ROOT, `${next}.js`);
    copyFileSync(latest, dest);
    process.stdout.write(`已快照 ${latest} -> ${dest}\n`);
    return 0;
  }

  const actions = [];
  for (const dir of [CONFIG_DIR, CLIENT_ROOT, RUNS_ROOT, LATEST_DIR, SERVER_ROOT]) {
    ensureDir(dir, actions);
  }
  ensureFile(join(ROOT, 'package.json'), JSON.stringify(DEFAULT_PACKAGE, null, 2) + '\n', { force: args.force }, actions);
  ensureFile(join(CONFIG_DIR, 'env.js'), DEFAULT_ENV, { force: args.force }, actions);
  ensureFile(join(CONFIG_DIR, 'clients.js'), DEFAULT_CONFIG, { force: args.force }, actions);
  ensureFile(join(ROOT, '.gitignore'), DEFAULT_GITIGNORE, { force: args.force }, actions);
  ensureGitkeep(LATEST_DIR, actions);
  ensureGitkeep(RUNS_ROOT, actions);

  const missingCore = CORE_FILES.map((p) => join(ROOT, p)).filter((p) => !existsSync(p));
  if (missingCore.length) {
    process.stderr.write(
      `控制器本体缺失，init.js 无法重建（请重新生成模板或从完整目录复制）:\n  ${missingCore.join('\n  ')}\n`,
    );
    return 1;
  }

  const cfg = await syncClientsConfig({ clientRoot: CLIENT_ROOT, configFile: join(CONFIG_DIR, 'clients.js') });
  if (cfg.added.length) actions.push(`register ${cfg.added.join(', ')} (0)`);

  process.stdout.write(actions.length ? `初始化完成:\n  ${actions.join('\n  ')}\n` : '已是完整结构，无需改动。\n');
  process.stdout.write('下一步: node main.js --list\n');
  return 0;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`init 失败: ${err.message}\n`);
    process.exitCode = 1;
  });
