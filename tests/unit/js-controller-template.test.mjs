// js-controller 模板：真实生成 + 真实起进程的回归。
//
// 不 mock 任何东西：生成到临时目录，用一个 node 假 server 顶替 mvn，
// 然后按用户路径跑 main.js：refresh / no-refresh / 版本 / 开关 / 日志归档 / 按端口关闭。
// 这样模板说「能跑」时，证据是进程与文件，不是断言里的愿望。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { create } from '../../src/modules/template/service.js';
import { detectOutputMode } from '../../src/core/templates.js';

const exec = promisify(execFile);
const ROOT = mkdtempSync(join(tmpdir(), 'nxnx-jsc-'));
const PROJECT = join(ROOT, 'proj');
const CTRL = join(PROJECT, '.tool', 'js-controller');
const FAKE = join(ROOT, 'fake-server.mjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}

async function runNode(args, { cwd = CTRL, env = {}, timeout = 30000 } = {}) {
  try {
    const { stdout, stderr } = await exec(process.execPath, args, {
      cwd,
      timeout,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

function writeFakeServer() {
  writeFileSync(
    FAKE,
    `import http from 'node:http';
const port = Number(process.env.PORT);
const started = Date.now();
const srv = http.createServer((req, res) => {
  process.stdout.write('HIT ' + req.method + ' ' + req.url + '\\n');
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    ok: true,
    pid: process.pid,
    url: req.url,
    uptimeMs: Date.now() - started,
    data: { status: 'ok', nested: { a: 1, b: [1, 2] } },
  }));
});
srv.listen(port, '127.0.0.1', () => process.stdout.write('FAKE_LISTENING ' + port + ' pid=' + process.pid + '\\n'));
`,
    'utf8',
  );
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

test('detectOutputMode：只有「顶层恰好一个目录」才按 overlay 处理', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nxnx-jsc-mode-'));
  mkdirSync(join(root, 'files', '.tool'), { recursive: true });
  assert.equal(await detectOutputMode({ id: 'x', name: 'x' }, root), 'overlay');

  const multi = mkdtempSync(join(tmpdir(), 'nxnx-jsc-mode2-'));
  mkdirSync(join(multi, 'files', 'src'), { recursive: true });
  writeFileSync(join(multi, 'files', 'package.json'), '{}');
  assert.equal(await detectOutputMode({ id: 'y', name: 'y' }, multi), 'single');

  const twoDirs = mkdtempSync(join(tmpdir(), 'nxnx-jsc-mode3-'));
  mkdirSync(join(twoDirs, 'files', 'a'), { recursive: true });
  mkdirSync(join(twoDirs, 'files', 'b'), { recursive: true });
  assert.equal(await detectOutputMode({ id: 'y2', name: 'y2' }, twoDirs), 'single');
  await assert.rejects(
    () => detectOutputMode({ id: 'y3', name: 'y3', outputMode: 'overlay' }, twoDirs),
    /overlay.*恰好一个目录|污染项目根/,
    '声明 overlay 但顶层有多个目录必须拒绝',
  );

  assert.equal(
    await detectOutputMode({ id: 'z', name: 'z', outputMode: 'siblings' }, multi),
    'siblings',
    '显式 outputMode 优先',
  );
  for (const d of [root, multi, twoDirs]) rmSync(d, { recursive: true, force: true });
});

test('overlay：在现有项目根直接生成，不动已有文件；重跑拒绝覆盖', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nxnx-jsc-overlay-'));
  const project = join(root, 'existing-project');
  mkdirSync(join(project, '.tool'), { recursive: true });
  writeFileSync(join(project, 'package.json'), '{"name":"keep-me"}\n', 'utf8');
  writeFileSync(join(project, '.tool', 'keep.txt'), 'keep\n', 'utf8');

  const r = await create({ id: 'js-controller', options: {}, cwd: project });
  assert.equal(r.status, 'ok');
  assert.equal(r.outputDir, project, 'overlay 默认写当前项目根，不需要 --dir');
  assert.ok(existsSync(join(project, '.tool', 'js-controller', 'main.js')));
  assert.equal(readFileSync(join(project, 'package.json'), 'utf8'), '{"name":"keep-me"}\n');
  assert.equal(readFileSync(join(project, '.tool', 'keep.txt'), 'utf8'), 'keep\n');

  await assert.rejects(
    () => create({ id: 'js-controller', options: {}, cwd: project }),
    /不会覆盖已存在的文件/,
    '第二次生成必须整体拒绝，不能半覆盖',
  );
  rmSync(root, { recursive: true, force: true });
});

test('js-controller：生成 → 起 server → 探活 → client → 归档 → 复用/重起/版本/关闭', async (t) => {
  writeFakeServer();
  const port = await freePort();
  const baseEnv = {
    JSC_PORT: String(port),
    JSC_PROBE_PATH: '/health',
    JSC_PROBE_INTERVAL_MS: '100',
    JSC_STARTUP_TIMEOUT_MS: '15000',
    JSC_STOP_TIMEOUT_MS: '5000',
    JSC_SERVER_CMD: process.execPath,
    JSC_SERVER_ARGS: FAKE,
    JSC_SERVER_CWD: ROOT,
  };
  const runMain = (args, extra = {}) => runNode(['main.js', ...args], { env: { ...baseEnv, ...extra } });
  const state = {};

  try {
    await t.test('模板生成到 <dir>/.tool/js-controller', async () => {
      const r = await create({ id: 'js-controller', options: { dir: PROJECT }, cwd: ROOT });
      assert.equal(r.status, 'ok');
      assert.ok(existsSync(join(CTRL, 'main.js')));
      assert.ok(existsSync(join(CTRL, 'shared', 'http.js')));
      assert.ok(existsSync(join(CTRL, 'clients', 'ping', 'latest.js')));
      assert.equal(r.outputDir, PROJECT, '--dir 是项目根，不是 .tool 目录');
    });

    await t.test('init --check 结构完整；--list 自动发现版本', async () => {
      const check = await runNode(['scripts/init.js', '--check']);
      assert.equal(check.code, 0, check.stderr);
      const list = await runMain(['--list', '--json']);
      assert.equal(list.code, 0, list.stderr);
      const data = JSON.parse(list.stdout);
      assert.deepEqual(data.server.versions, ['latest']);
      const ping = data.clients.find((c) => c.name === 'ping');
      assert.deepEqual(ping.versions, ['latest', 'v1'], '版本按 latest 优先、自然序');
    });

    await t.test('首轮：refresh 起 server、探活、跑 health、写 latest', async () => {
      const r = await runMain(['--json']);
      assert.equal(r.code, 0, r.stderr + r.stdout);
      const s = JSON.parse(r.stdout);
      assert.equal(s.ok, true);
      assert.equal(s.refresh, true);
      assert.equal(s.reused, false);
      assert.ok(s.serverPid > 0);
      assert.equal(s.clients.length, 1, '默认只开 health');
      assert.equal(s.clients[0].name, 'health', '默认 client 必须是命中 PROBE_PATH 的 health');
      state.originRound = s.round;
      state.serverPid = s.serverPid;
      assert.equal(await portOpen(port), true, '主控退出后 server 仍在跑');

      const latest = join(CTRL, 'runs', 'latest');
      for (const f of ['server.js', 'clients/health.js', 'server.log', 'clients.log', 'summary.json', '.gitkeep']) {
        assert.ok(existsSync(join(latest, f)), `latest 缺 ${f}`);
      }
      assert.match(readFileSync(join(latest, 'server.log'), 'utf8'), /FAKE_LISTENING/);
      const healthLog = readFileSync(join(latest, 'logs', 'health.log'), 'utf8');
      assert.match(healthLog, /GET \/health HTTP\/1\.1/);
      assert.match(healthLog, new RegExp(`Host: 127\\.0\\.0\\.1:${port}`));
      assert.match(healthLog, /x-request-id: req-001/);
      assert.match(healthLog, /HTTP\/1\.1 200 OK/);
      assert.match(healthLog, /"nested": \{/);
      assert.match(healthLog, /"a": 1/);
      assert.match(healthLog, /"b": \[/);
      assert.doesNotMatch(healthLog, /# response json:/, '不再额外输出重复的 JSON 块');
      assert.doesNotMatch(healthLog, /^# JSON:/m, '默认不输出一行 JSON 记录');
      assert.doesNotMatch(healthLog, /^# response body \(escaped\):/m, '默认不做换行转义行');
      assert.match(healthLog, /curl -X GET/);
      const clientsLog = readFileSync(join(latest, 'clients.log'), 'utf8');
      assert.match(clientsLog, /GET \/health HTTP\/1\.1/);
      assert.match(clientsLog, /# client: health@latest/);
      assert.doesNotMatch(clientsLog, /GET \/ping HTTP\/1\.1/, '默认不跑可能 404 的 /ping');
    });

    await t.test('每个 client 独立日志，同时双写 clients.log', async () => {
      const r = await runMain(['--only', 'health,ping', '--no-refresh', '--json']);
      assert.equal(r.code, 0, r.stderr + r.stdout);
      assert.deepEqual(JSON.parse(r.stdout).clients.map((c) => c.name), ['health', 'ping']);
      const latest = join(CTRL, 'runs', 'latest');
      const h = readFileSync(join(latest, 'logs', 'health.log'), 'utf8');
      const p = readFileSync(join(latest, 'logs', 'ping.log'), 'utf8');
      assert.match(h, /GET \/health HTTP\/1\.1/);
      assert.doesNotMatch(h, /GET \/ping HTTP\/1\.1/);
      assert.match(p, /GET \/ping HTTP\/1\.1/);
      assert.doesNotMatch(p, /GET \/health HTTP\/1\.1/);
      const combined = readFileSync(join(latest, 'clients.log'), 'utf8');
      assert.match(combined, /# client: health@latest/);
      assert.match(combined, /# client: ping@latest/);
    });

    await t.test('params/query：URL、路径模板、参数与 curl 都在结构化日志里', async () => {
      mkdirSync(join(CTRL, 'clients', 'param-probe'), { recursive: true });
      writeFileSync(
        join(CTRL, 'clients', 'param-probe', 'latest.js'),
        "export default async function run(ctx) {\n" +
          "  return ctx.http.get('/orders/:id', { params: { id: 7 }, query: { tag: 'x' }, label: 'probe' });\n" +
          '}\n',
        'utf8',
      );
      const r = await runMain(['--client', 'param-probe', '--no-refresh', '--json']);
      assert.equal(r.code, 0, r.stderr + r.stdout);
      const log = readFileSync(join(CTRL, 'runs', 'latest', 'logs', 'param-probe.log'), 'utf8');
      assert.match(log, /GET \/orders\/7\?tag=x HTTP\/1\.1/);
      assert.match(log, /# template: \/orders\/:id/);
      assert.match(log, /# params: \{"id":7\}/);
      assert.match(log, /# query: \{"tag":"x"\}/);
      assert.match(log, new RegExp(`# url: http://127\\.0\\.0\\.1:${port}/orders/7\\?tag=x`));
      assert.match(log, /curl -X GET/);
      assert.doesNotMatch(log, /^# JSON:/m);
    });

    await t.test('请求体 JSON 也递归 pretty（每个字段一行）', async () => {
      mkdirSync(join(CTRL, 'clients', 'post-probe'), { recursive: true });
      writeFileSync(
        join(CTRL, 'clients', 'post-probe', 'latest.js'),
        'export default async function run(ctx) {\n' +
          "  return ctx.http.post('/echo', { order: { id: 7, items: [1, 2] } }, { label: 'post' });\n" +
          '}\n',
        'utf8',
      );
      const r = await runMain(['--client', 'post-probe', '--no-refresh', '--json']);
      assert.equal(r.code, 0, r.stderr + r.stdout);
      const log = readFileSync(join(CTRL, 'runs', 'latest', 'logs', 'post-probe.log'), 'utf8');
      assert.match(log, /POST \/echo HTTP\/1\.1/);
      assert.match(log, /"order": \{/);
      assert.match(log, /"items": \[/);
      assert.match(log, /"id": 7/);
      assert.match(log, /curl -X POST/);
      assert.match(log, /--data-raw '\{\n/, 'curl 的 body 也是多行 pretty');
      assert.doesNotMatch(log, /^# JSON:/m, '默认不输出一行 JSON 记录');
    });

    await t.test('REQUEST_LOG=line 退回单行摘要', async () => {
      const r = await runMain(['--client', 'health', '--no-refresh', '--json'], {
        JSC_REQUEST_LOG: 'line',
      });
      assert.equal(r.code, 0, r.stderr + r.stdout);
      const log = readFileSync(join(CTRL, 'runs', 'latest', 'logs', 'health.log'), 'utf8');
      assert.match(log, /→ GET \/health/);
      assert.match(log, /← 200 GET \/health/);
      assert.doesNotMatch(log, /HTTP\/1\.1/);
    });

    await t.test('运行中 runs/latest 实时可看（不必等归档）', async () => {
      mkdirSync(join(CTRL, 'clients', 'slow-probe'), { recursive: true });
      writeFileSync(
        join(CTRL, 'clients', 'slow-probe', 'latest.js'),
        'export default async function run(ctx) {\n' +
          '  await new Promise((r) => setTimeout(r, 1200));\n' +
          "  return ctx.http.get('/health', { label: 'slow' });\n" +
          '}\n',
        'utf8',
      );

      const running = runMain(['--client', 'slow-probe', '--no-refresh', '--json']);
      await new Promise((r) => setTimeout(r, 500));
      const liveLog = join(CTRL, 'runs', 'latest', 'logs', 'slow-probe.log');
      assert.ok(existsSync(liveLog), '运行中 latest/logs 应已存在');
      assert.match(readFileSync(liveLog, 'utf8'), /开始 slow-probe/);
      assert.equal(readJson(join(CTRL, 'runs', 'latest', 'summary.json')).status, 'running');

      const r = await running;
      assert.equal(r.code, 0, r.stderr + r.stdout);
      const finalSummary = readJson(join(CTRL, 'runs', 'latest', 'summary.json'));
      assert.equal(finalSummary.status, 'ok');
      assert.ok(existsSync(join(CTRL, 'runs', finalSummary.round, 'summary.json')), '完成后应复制到 runs/<时间戳>');
    });

    await t.test('--no-refresh 复用同一 PID，不重起', async () => {
      const r = await runMain(['--no-refresh', '--json']);
      assert.equal(r.code, 0, r.stderr);
      const s = JSON.parse(r.stdout);
      assert.equal(s.reused, true);
      assert.equal(s.spawned, false);
      const prev = readJson(join(CTRL, 'runs', s.round, 'summary.json'));
      assert.equal(prev.serverPid, s.serverPid);
      assert.equal(s.serverPid, state.serverPid);
      assert.match(readFileSync(join(CTRL, 'runs', 'latest', 'server.log'), 'utf8'), /复用已在运行的 server/);
    });

    await t.test('--refresh 换 PID，旧轮次保留在 runs/', async () => {
      const before = readdirSync(join(CTRL, 'runs')).filter((n) => !n.startsWith('.'));
      const r = await runMain(['--refresh', '--json']);
      assert.equal(r.code, 0, r.stderr);
      const s = JSON.parse(r.stdout);
      assert.equal(s.reused, false);
      state.originRound = s.round;
      state.serverPid = s.serverPid;
      const after = readdirSync(join(CTRL, 'runs')).filter((n) => !n.startsWith('.'));
      assert.ok(after.length > before.length, '每轮一个目录，旧轮不丢');
      assert.equal(readJson(join(CTRL, 'runs', 'latest', 'summary.json')).round, s.round);
    });

    await t.test('1/0 开关、@版本、自动登记、快照', async () => {
      writeFileSync(
        join(CTRL, 'config', 'clients.js'),
        "export const clients = {\n  'health@latest': 0,\n  'ping@latest': 1,\n};\nexport const order = ['health@latest', 'ping@latest'];\n",
        'utf8',
      );

      const toggled = await runMain(['--no-refresh', '--json']);
      assert.equal(toggled.code, 0, toggled.stderr);
      const ts = JSON.parse(toggled.stdout);
      assert.deepEqual(ts.clients.map((c) => c.name), ['ping'], 'health=0 不跑，ping=1 跑');

      const pinned = await runMain(['--client', 'ping@v1', '--no-refresh', '--json']);
      assert.equal(pinned.code, 0, pinned.stderr);
      const ps = JSON.parse(pinned.stdout);
      assert.deepEqual(ps.clients.map((c) => `${c.name}@${c.version}`), ['ping@v1'], '--client 忽略 0/1');
      assert.match(readFileSync(join(CTRL, 'runs', 'latest', 'logs', 'ping@v1.log'), 'utf8'), /version=1/);

      const snap = await runNode(['scripts/init.js', '--snapshot', 'ping']);
      assert.equal(snap.code, 0, snap.stderr);
      assert.ok(existsSync(join(CTRL, 'clients', 'ping', 'v2.js')));
      assert.match(readFileSync(join(CTRL, 'config', 'clients.js'), 'utf8'), /"ping@v2"\s*:\s*0/);

      const added = await runNode(['scripts/init.js', '--client', 'orders']);
      assert.equal(added.code, 0, added.stderr);
      assert.ok(existsSync(join(CTRL, 'clients', 'orders', 'latest.js')));
      const cfg = readFileSync(join(CTRL, 'config', 'clients.js'), 'utf8');
      assert.match(cfg, /"orders@latest"\s*:\s*0/, '新 client 自动登记且默认 0');

      // --list 必须只读：新 client 未登记时只在输出里补 0，不改文件。
      mkdirSync(join(CTRL, 'clients', 'raw-only'), { recursive: true });
      writeFileSync(join(CTRL, 'clients', 'raw-only', 'latest.js'), 'export default async function run() {}\n', {
        encoding: 'utf8',
      });
      const before = readFileSync(join(CTRL, 'config', 'clients.js'), 'utf8');
      const list = await runMain(['--list', '--json']);
      const data = JSON.parse(list.stdout);
      assert.ok(data.clients.some((c) => c.name === 'raw-only'));
      assert.equal(data.config['raw-only@latest'], 0);
      assert.equal(readFileSync(join(CTRL, 'config', 'clients.js'), 'utf8'), before, '--list 不写配置');
      assert.deepEqual(data.clients.find((c) => c.name === 'ping').versions, ['latest', 'v1', 'v2']);

      // old* 是归档版本：不出现在配置 / --list 的可登记 key 里，但仍可显式回跑。
      writeFileSync(
        join(CTRL, 'clients', 'ping', 'old-fast.js'),
        'export default async function run() {}\n',
        'utf8',
      );
      const sync = await runMain(['--sync', '--json']);
      assert.equal(sync.code, 0, sync.stderr);
      const cfg2 = readFileSync(join(CTRL, 'config', 'clients.js'), 'utf8');
      assert.doesNotMatch(cfg2, /old-fast/, 'old* 不登记进配置');
      const list2 = await runMain(['--list', '--json']);
      assert.ok(!JSON.parse(list2.stdout).keys.includes('ping@old-fast'), 'old* 不出现在 --list 的 key 里');
    });

    await t.test('复用中 server 的出生轮不会被 prune（ARCHIVE_RUNS=2）', async () => {
      const origin = state.originRound;
      assert.ok(origin, '--refresh 那轮应被记录为出生轮');
      await runMain(['--no-refresh', '--json'], { JSC_ARCHIVE_RUNS: '2' });
      await runMain(['--no-refresh', '--json'], { JSC_ARCHIVE_RUNS: '2' });
      const originLog = join(CTRL, 'runs', origin, 'server.log');
      assert.ok(existsSync(originLog), '出生轮被 prune 会让复用中的 server 永久丢失完整日志');
      assert.match(readFileSync(originLog, 'utf8'), /FAKE_LISTENING/);
    });

    await t.test('server 脚本覆盖 port：client 与 --stop 跟着同一端口', async () => {
      writeFileSync(
        join(CTRL, 'server', 'v1.js'),
        "import base from './latest.js';\nexport default function serverSpec() {\n" +
          "  return { ...base(), port: Number(process.env.JSC_ALT_PORT) };\n}\n",
        'utf8',
      );
      const alt = await freePort();
      try {
        const r = await runMain(['--server-version', 'v1', '--json'], { JSC_ALT_PORT: String(alt) });
        assert.equal(r.code, 0, r.stderr + r.stdout);
        const s = JSON.parse(r.stdout);
        assert.equal(s.port, alt, 'summary 应记录 server 脚本的端口');
        assert.equal(s.clients.every((c) => c.ok), true, 'client 必须打 alt 端口而不是 env.PORT');
        assert.equal(await portOpen(alt), true);
      } finally {
        const stop = await runMain(['--stop', '--server-version', 'v1', '--json'], { JSC_ALT_PORT: String(alt) });
        assert.equal(stop.code, 0, stop.stderr);
      }
      assert.equal(await portOpen(alt), false);
    });

    await t.test('版本号路径穿越被拒，不执行控制器目录外的 JS', async () => {
      writeFileSync(
        join(PROJECT, 'evil.js'),
        "export default async function run() { throw new Error('TRAVERSED-EXECUTED'); }\n",
        'utf8',
      );
      const r = await runMain(['--client', 'ping@../../evil', '--json'], { JSC_PORT: String(await freePort()) });
      assert.equal(r.code, 1);
      const s = JSON.parse(r.stdout);
      assert.match(s.error, /非法.*版本/);
      assert.doesNotMatch(s.error, /TRAVERSED-EXECUTED/);
    });

    await t.test('Windows 默认 mvn（mvn.cmd）经 cmd.exe 可启动', async () => {
      if (process.platform !== 'win32') return;
      const binDir = join(ROOT, 'bin');
      mkdirSync(binDir, { recursive: true });
      const cmd = join(binDir, 'mvn.cmd');
      writeFileSync(cmd, `@echo off\r\n"${process.execPath}" "${FAKE}"\r\n`, 'utf8');
      const p = await freePort();
      const env = {
        JSC_PORT: String(p),
        JSC_SERVER_CMD: '',
        JSC_SERVER_ARGS: '',
        PATH: `${binDir};${process.env.PATH}`,
      };
      try {
        const r = await runMain(['--json'], env);
        assert.equal(r.code, 0, r.stderr + r.stdout);
        const first = JSON.parse(r.stdout);
        assert.equal(first.ok, true);
        assert.equal(await portOpen(p), true);
        assert.match(
          readFileSync(join(CTRL, 'runs', 'latest', 'server.log'), 'utf8'),
          /FAKE_LISTENING/,
          '.cmd 经 supervisor 启动后，server 的 stdout 仍必须落进日志',
        );

        // supervisor 拉起的 server 也必须能被 --no-refresh 复用（PID 对得上出生轮）
        const again = await runMain(['--no-refresh', '--json'], env);
        assert.equal(again.code, 0, again.stderr);
        const second = JSON.parse(again.stdout);
        assert.equal(second.reused, true);
        assert.equal(second.serverPid, first.serverPid);
      } finally {
        await runMain(['--stop', '--json'], env);
      }
      assert.equal(await portOpen(p), false);
    });

    await t.test('init --check 能发现本体缺失，且不谎报可修复', async () => {
      const main = join(CTRL, 'main.js');
      const bak = `${main}.bak`;
      renameSync(main, bak);
      try {
        const check = await runNode(['scripts/init.js', '--check', '--json']);
        assert.equal(check.code, 1);
        const report = JSON.parse(check.stdout);
        assert.ok(report.missing.some((p) => p.endsWith('main.js')), JSON.stringify(report.missing));
        const init = await runNode(['scripts/init.js']);
        assert.equal(init.code, 1);
        assert.match(init.stderr, /无法重建|缺失/);
      } finally {
        renameSync(bak, main);
      }
    });

    await t.test('server 起不来：失败可解释，退出码 1', async () => {
      const bad = await runMain(['--json'], {
        JSC_PORT: String(await freePort()),
        JSC_SERVER_ARGS: join(ROOT, 'no-such-server.mjs'),
        JSC_STARTUP_TIMEOUT_MS: '5000',
      });
      assert.equal(bad.code, 1);
      const s = JSON.parse(bad.stdout);
      assert.equal(s.ok, false);
      assert.match(s.error, /提前退出|未通过探活/);
      assert.match(readFileSync(join(CTRL, 'runs', 'latest', 'server.log'), 'utf8'), /Cannot find module|ERR_MODULE_NOT_FOUND/);
    });

    await t.test('命令不存在（如内网没装 mvn）：立刻失败，不等满超时', async () => {
      const started = Date.now();
      const missing = await runMain(['--json'], {
        JSC_PORT: String(await freePort()),
        JSC_SERVER_CMD: 'definitely-not-a-command-xyz',
        JSC_STARTUP_TIMEOUT_MS: '5000',
      });
      assert.equal(missing.code, 1);
      const s = JSON.parse(missing.stdout);
      assert.equal(s.ok, false);
      assert.match(s.error, /启动失败|ENOENT|提前退出/);
      assert.ok(Date.now() - started < 4000, '应走 spawn error 分支，而不是等到探活超时');
    });

    await t.test('--stop 按端口关闭，端口释放', async () => {
      const r = await runMain(['--stop', '--json']);
      assert.equal(r.code, 0, r.stderr);
      assert.equal(await portOpen(port), false, 'stop 后端口应释放');
    });

    await t.test('所有生成文件的 JS 语法有效，且单文件远低于 600 行', () => {
      const walk = (dir) =>
        readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
          const p = join(dir, e.name);
          if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
          return e.isFile() ? [p] : [];
        });
      const jsFiles = walk(CTRL).filter((f) => f.endsWith('.js'));
      assert.ok(jsFiles.length >= 15);
      for (const f of jsFiles) {
        execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
        const lines = readFileSync(f, 'utf8').split('\n').length;
        assert.ok(lines < 600, `${f} 有 ${lines} 行，超过 600 行门禁`);
      }
    });
  } finally {
    await runMain(['--stop']).catch(() => {});
    for (let i = 0; i < 5; i += 1) {
      try {
        rmSync(ROOT, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
});
