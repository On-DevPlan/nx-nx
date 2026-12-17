// rivexport 单测：配置解析优先级 / rive CLI 构建（假 CLI）/ 上传前置条件与变量覆盖 /
// service 与 CLI 接线。真站上传不在单测里做（需要账号登录态），上传阶段另有本地假站实测。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const ROOT = join(import.meta.dirname, '..', '..');
const exec = promisify(execFile);
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

const { resolveConfig, EMAIL_ENV, CONFIG_ENV, RIVE_BIN_ENV } = await import(
  new URL('../../src/core/rivexport/config.ts', import.meta.url).href
);
const { buildRev } = await import(new URL('../../src/core/rivexport/build.ts', import.meta.url).href);
const { uploadRev } = await import(new URL('../../src/core/rivexport/upload.ts', import.meta.url).href);
const { dispatch, render } = await import(
  new URL('../../src/modules/rivexport/service.ts', import.meta.url).href
);

const FAKE_RIVE = `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('rive fake 9.9.9'); process.exit(0); }
if (process.env.FAKE_RIVE_FAIL === '1') { console.error('Not logged in'); process.exit(3); }
const rev = args.find((a) => a.startsWith('--rev='));
if (rev) writeFileSync(rev.slice(6), 'FAKE-REV-CONTENT');
console.log('exported fake rev');
`;

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-rive-'));
  const project = join(dir, 'project');
  writeFakeProject(project);
  const fake = join(dir, 'fake-rive.mjs');
  writeFileSync(fake, FAKE_RIVE);
  const rev = join(dir, 'out', 'demo.rev');
  return { dir, project, fake, rev };
}

function writeFakeProject(project) {
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'main.rml'), 'example');
}

function withEnv(patch, fn) {
  const saved = {};
  for (const k of Object.keys(patch)) {
    saved[k] = process.env[k];
    if (patch[k] === undefined) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('配置：缺省值、来源标注与 cli > env > file 优先级', () => {
  const { dir, project } = sandbox();
  const home = join(dir, 'home');
  const cfgFile = join(dir, 'rivexport.json');
  writeFileSync(cfgFile, JSON.stringify({ email: 'file@example.com', session: 'file-session' }));

  try {
    withEnv({ NX_NX_HOME: home, [CONFIG_ENV]: cfgFile, [EMAIL_ENV]: 'env@example.com', [RIVE_BIN_ENV]: undefined }, () => {
      const cfg = resolveConfig({ project });
      assert.equal(cfg.email, 'env@example.com');
      assert.equal(cfg.sources.email, 'env');
      assert.equal(cfg.session, 'file-session');
      assert.equal(cfg.sources.session, 'file');
      assert.equal(cfg.site, 'https://rivexport.ltd/');
      assert.equal(cfg.outDir, join(project, 'output'));
      assert.equal(cfg.revPath, join(project, 'output', 'project.rev'));
      assert.equal(cfg.rivPath, join(project, 'output', 'project.riv'));
      assert.equal(resolveConfig({ project, outDir: join(dir, 'dist') }).revPath, join(dir, 'dist', 'project.rev'));
      assert.equal(cfg.headless, true);

      const cli = resolveConfig({ project, email: 'cli@example.com', rev: join(dir, 'x.rev'), headless: false });
      assert.equal(cli.email, 'cli@example.com');
      assert.equal(cli.sources.email, 'cli');
      assert.equal(cli.headless, false);
      assert.equal(cli.sources.headless, 'cli');
    });

    withEnv({ [EMAIL_ENV]: undefined, [CONFIG_ENV]: cfgFile }, () => {
      const cfg = resolveConfig({ project });
      assert.equal(cfg.email, 'file@example.com');
      assert.equal(cfg.sources.email, 'file');
    });

    assert.throws(() => resolveConfig({ project, rev: join(dir, 'x.riv') }), /\.rev 结尾/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('配置：配置文件损坏时给出文件路径，不静默忽略', () => {
  const { dir, project } = sandbox();
  const cfgFile = join(dir, 'bad.json');
  writeFileSync(cfgFile, '{ oops');
  try {
    withEnv({ [CONFIG_ENV]: cfgFile }, () => {
      assert.throws(() => resolveConfig({ project }), /rivexport 配置解析失败.*bad\.json/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('构建：调用 rive --rev=<路径>，成功才有文件与大小', async () => {
  const { dir, project, fake, rev } = sandbox();
  try {
    const r = await buildRev({ project, revPath: rev, riveBin: fake, timeoutMs: 20_000 });
    assert.equal(r.ok, true);
    assert.equal(r.size, statSync(rev).size);
    assert.match(readFileSync(rev, 'utf8'), /FAKE-REV-CONTENT/);
    assert.match(r.command, /--rev=/);
    assert.match(r.stdout, /exported fake rev/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('构建：rive 失败时清掉旧 .rev，并把登录提示翻成人话', async () => {
  const { dir, project, fake, rev } = sandbox();
  try {
    mkdirSync(join(dir, 'out'), { recursive: true });
    writeFileSync(rev, 'STALE');

    const saved = process.env.FAKE_RIVE_FAIL;
    process.env.FAKE_RIVE_FAIL = '1';
    try {
      const r = await buildRev({ project, revPath: rev, riveBin: fake, timeoutMs: 20_000 });
      assert.equal(r.ok, false);
      assert.match(r.error, /退出码 3/);
      assert.match(r.hint, /rive login/);
      assert.throws(() => statSync(rev), /ENOENT/);
    } finally {
      if (saved === undefined) delete process.env.FAKE_RIVE_FAIL;
      else process.env.FAKE_RIVE_FAIL = saved;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('构建：退出码 0 但没生成文件也算失败（不能拿旧产物交差）', async () => {
  const { dir } = sandbox();
  const emptyBin = join(dir, 'noop-rive.mjs');
  writeFileSync(emptyBin, 'console.log("nothing");');
  try {
    const r = await buildRev({
      project: join(dir, 'project'),
      revPath: join(dir, 'none.rev'),
      riveBin: emptyBin,
      timeoutMs: 20_000,
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /没有生成 \.rev/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('上传：把 .rev / 站点 / 邮箱 / 会话覆盖进工作流变量', async () => {
  const { dir, rev } = sandbox();
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(rev, 'REV');
  try {
    let seen;
    const riv = join(dir, 'out', 'demo.riv');
    const fakeExecutor = async (workflow, opts) => {
      seen = { workflow, opts };
      // 真实工作流会把下载落到 rivFile；测试里直接造出来，验证「产物存在才算成功」。
      writeFileSync(opts.set.rivFile, 'RIV');
      return { ok: true, workflow: workflow.name, nodes: [], vars: opts.set };
    };
    const r = await uploadRev({
      revPath: rev,
      rivPath: riv,
      site: 'http://127.0.0.1:1/',
      email: 'probe@example.com',
      session: 's1',
      headless: false,
      executor: fakeExecutor,
    });
    assert.equal(r.ok, true);
    assert.equal(r.rivSize, 3);
    assert.equal(seen.workflow.name, 'rivexport-dispatch');
    assert.deepEqual(seen.opts.set, {
      revFile: rev,
      rivFile: riv,
      site: 'http://127.0.0.1:1/',
      session: 's1',
      email: 'probe@example.com',
    });
    assert.equal(seen.opts.headless, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('上传：文件缺失 / 空文件直接拒；失败且没配邮箱时给出补邮箱的提示', async () => {
  const { dir, rev } = sandbox();
  mkdirSync(join(dir, 'out'), { recursive: true });
  await assert.rejects(() => uploadRev({ revPath: rev, rivPath: join(dir, 'a.riv'), executor: async () => ({}) }), /不存在/);
  writeFileSync(rev, '');
  await assert.rejects(() => uploadRev({ revPath: rev, rivPath: join(dir, 'a.riv'), executor: async () => ({}) }), /空的/);
  try {
    writeFileSync(rev, 'REV');
    const failing = async () => ({
      ok: false,
      workflow: 'x',
      nodes: [{ id: 'n', type: 'browser', status: 'failed', detail: '等上传控件出现' }],
      vars: {},
      error: '等上传控件出现',
    });
    const r = await uploadRev({ revPath: rev, rivPath: join(dir, 'a.riv'), executor: failing });
    assert.equal(r.ok, false);
    assert.match(r.hint, /RIVEXPORT_EMAIL/);

    // 步骤都成功但没下载到 .riv：不能算成功（产物是契约的一部分）。
    const noRiv = await uploadRev({
      revPath: rev,
      rivPath: join(dir, 'missing.riv'),
      executor: async (wf, opts) => ({ ok: true, workflow: wf.name, nodes: [], vars: opts.set }),
    });
    assert.equal(noRiv.ok, false);
    assert.match(noRiv.hint, /没有下载到 \.riv/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('service：config / doctor / build / dispatch --no-upload', async () => {
  const { dir, project, fake, rev } = sandbox();
  const home = join(dir, 'home');
  try {
    const saved = { NX_NX_HOME: process.env.NX_NX_HOME, [EMAIL_ENV]: process.env[EMAIL_ENV], [CONFIG_ENV]: process.env[CONFIG_ENV] };
    process.env.NX_NX_HOME = home;
    delete process.env[EMAIL_ENV];
    process.env[CONFIG_ENV] = join(dir, 'none.json');
    try {
      const cfg = await dispatch('config', { project, rev, riveBin: fake });
      assert.equal(cfg.op, 'config');
      assert.match(render(cfg), /rivexport 配置/);

      const doc = await dispatch('doctor', { project, rev, riveBin: fake });
      assert.equal(doc.op, 'doctor');
      const riveCheck = doc.checks.find((c) => c.name === 'rive CLI');
      assert.equal(riveCheck.ok, true);
      assert.match(riveCheck.detail, /rive fake 9\.9\.9/);

      const built = await dispatch('build', { project, rev, riveBin: fake });
      assert.equal(built.ok, true);
      assert.match(render(built), /已生成 \.rev/);

      const d = await dispatch('dispatch', { project, rev, riveBin: fake, noUpload: true });
      assert.equal(d.op, 'dispatch');
      assert.equal(d.ok, true);
      assert.equal(d.upload, undefined);
      assert.match(render(d), /已跳过上传/);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    await assert.rejects(() => dispatch('nope', {}), /未知 rivexport 子操作/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI：config / build / dispatch --no-upload / doctor', async () => {
  const { dir, project, fake, rev } = sandbox();
  const env = { NX_NX_HOME: join(dir, 'home'), [CONFIG_ENV]: join(dir, 'none.json') };
  try {
    assert.match(await cli(['rivexport', 'config'], env), /站点\s+https:\/\/rivexport\.ltd\//);
    assert.match(
      await cli(['rivexport', 'build', '--project', project, '--rev', rev, '--rive-bin', fake], env),
      /已生成 \.rev/,
    );
    assert.match(
      await cli(
        ['rivexport', 'dispatch', '--project', project, '--rev', rev, '--rive-bin', fake, '--no-upload'],
        env,
      ),
      /已跳过上传/,
    );
    const json = JSON.parse(
      await cli(['rivexport', 'doctor', '--project', project, '--rev', rev, '--rive-bin', fake, '--json'], env),
    );
    assert.equal(json.op, 'doctor');
    assert.ok(json.checks.some((c) => c.name === 'rive CLI' && c.ok));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function cli(args, env = {}) {
  const { stdout } = await exec(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
  });
  return stdout;
}
