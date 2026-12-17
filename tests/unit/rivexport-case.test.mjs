// rivexport 业务案例单测：它是「脚本 + 浏览器 + 编排」底座上的数据，不是内置模块。
// 覆盖：内置编排数据 / 流程变量插值 / 存储回退与覆盖 / 构建与校验脚本（假 rive CLI）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const ROOT = join(import.meta.dirname, '..', '..');
const exec = promisify(execFile);
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

const store = await import(new URL('../../src/core/orchestrate/store.ts', import.meta.url).href);
const { executeOrchestration, resolveFlowVars } = await import(
  new URL('../../src/core/orchestrate/executor.ts', import.meta.url).href
);
const { dispatch, resources } = await import(
  new URL('../../src/modules/orchestrate/service.ts', import.meta.url).href
);
const { scripts } = await import(new URL('../../src/core/script/service.ts', import.meta.url).href);
const { listWorkflows } = await import(new URL('../../src/core/browser/workflows.ts', import.meta.url).href);

const FAKE_RIVE = `import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (process.env.FAKE_RIVE_FAIL === '1') { console.error('Not logged in'); process.exit(3); }
const rev = args.find((a) => a.startsWith('--rev='));
if (rev) writeFileSync(rev.slice(6), 'FAKE-REV-CONTENT');
console.log('exported fake rev');
`;

async function cli(args, env = {}, cwd = ROOT) {
  try {
    const r = await exec(process.execPath, ['--import', 'tsx', CLI, ...args], {
      cwd,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (err) {
    return { code: typeof err.code === 'number' ? err.code : 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-rxcase-'));
  const prev = process.env.NX_NX_HOME;
  process.env.NX_NX_HOME = home;
  return Promise.resolve(fn(home)).finally(() => {
    if (prev === undefined) delete process.env.NX_NX_HOME;
    else process.env.NX_NX_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  });
}

test('内置案例 rivexport：数据是单链 n1→n2→n3，引用的脚本与工作流资源都存在', () => {
  const { flow, builtin } = store.loadOrchestration('rivexport');
  assert.equal(builtin, true);
  assert.equal(flow.name, 'rivexport');
  assert.deepEqual(flow.nodes.map((n) => n.id), ['n1', 'n2', 'n3']);
  assert.deepEqual(flow.edges, [
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'n3' },
  ]);

  const scriptNames = new Set(scripts().map((s) => s.name));
  const workflowNames = new Set(listWorkflows().map((w) => w.name));
  const [build, dispatchNode, check] = flow.nodes;
  assert.equal(build.type, 'script');
  assert.ok(scriptNames.has(build.config.script));
  assert.equal(dispatchNode.type, 'browser');
  assert.ok(workflowNames.has(dispatchNode.config.workflow));
  assert.equal(check.type, 'script');
  assert.ok(scriptNames.has(check.config.script));

  const res = resources();
  for (const name of ['rivexport-build', 'rivexport-check']) {
    assert.ok(res.scripts.some((s) => s.name === name), `资源清单缺脚本 ${name}`);
  }
  assert.ok(res.browsers.some((b) => b.name === 'rivexport-dispatch'));
});

test('流程变量：内置 cwd/project + 声明顺序展开，脚本参数与浏览器 vars 都被插值', async () => {
  const { flow } = store.loadOrchestration('rivexport');
  const cwd = join(tmpdir(), 'rive-demo-proj').replace(/\\/g, '/');
  const vars = resolveFlowVars(flow, cwd);
  assert.equal(vars.cwd, cwd);
  assert.equal(vars.project, 'rive-demo-proj');
  assert.equal(vars.outDir, `${cwd}/output`);
  assert.equal(vars.revFile, `${cwd}/output/rive-demo-proj.rev`);
  assert.equal(vars.revName, 'rive-demo-proj.rev');
  assert.equal(vars.rivFile, `${cwd}/output/rive-demo-proj.riv`);
  assert.equal(vars.rivName, 'rive-demo-proj.riv');

  const calls = [];
  const r = await executeOrchestration(flow, {
    cwd,
    scriptRunner: async (name, opts) => {
      calls.push(['script', name, opts]);
      return { script: name, path: '/x', code: 0, stdout: 'ok', stderr: '' };
    },
    browserRunner: async (name, opts) => {
      calls.push(['browser', name, opts]);
      return { ok: true, workflow: name, nodes: [], vars: {} };
    },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(
    calls.map((c) => [c[0], c[1]]),
    [
      ['script', 'rivexport-build'],
      ['browser', 'rivexport-dispatch'],
      ['script', 'rivexport-check'],
    ],
  );
  assert.deepEqual(calls[0][2].args, [`--project=${cwd}`, `--out-dir=${cwd}/output`]);
  assert.deepEqual(calls[1][2].set, {
    revFile: `${cwd}/output/rive-demo-proj.rev`,
    revName: 'rive-demo-proj.rev',
    rivFile: `${cwd}/output/rive-demo-proj.riv`,
    rivName: 'rive-demo-proj.riv',
  });
  assert.deepEqual(calls[2][2].args, [`--project=${cwd}`, `--out-dir=${cwd}/output`]);
});

test('流程变量支持 $ENV:NAME：内置案例可引用运行环境，不把个人信息写进数据', () => {
  process.env.NXNX_TEST_EMAIL = 'demo@example.com';
  try {
    const vars = resolveFlowVars(
      {
        version: 1,
        name: 'env-flow',
        nodes: [],
        edges: [],
        vars: { email: '$ENV:NXNX_TEST_EMAIL', outDir: '{{cwd}}/output' },
      },
      'C:/work/rive-demo',
    );
    assert.equal(vars.email, 'demo@example.com');
    assert.equal(vars.outDir, 'C:/work/rive-demo/output');
  } finally {
    delete process.env.NXNX_TEST_EMAIL;
  }
});

test('存储：内置案例并列显示，同名保存生成用户副本，内置案例本身不可删除', async () => {
  await withHome(async () => {
    const list = await dispatch('list', {});
    const builtin = list.items.find((i) => i.name === 'rivexport');
    assert.ok(builtin, 'list 应包含内置案例 rivexport');
    assert.equal(builtin.builtin, true);

    const show = await dispatch('show', { name: 'rivexport' });
    assert.equal(show.builtin, true);
    assert.match(show.path, /assets[\\/]orchestrate[\\/]cases[\\/]rivexport\.json$/);

    // 保存同名编排 = 用户副本覆盖内置案例
    const copy = { ...show.flow, description: '我的副本' };
    await dispatch('save', { name: 'rivexport', text: JSON.stringify(copy) });
    const afterSave = await dispatch('list', {});
    const mine = afterSave.items.filter((i) => i.name === 'rivexport');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].builtin, undefined);
    assert.equal(mine[0].description, '我的副本');
    const shown = await dispatch('show', { name: 'rivexport' });
    assert.equal(shown.builtin, undefined);

    // 删除用户副本后又回退到内置案例
    await dispatch('remove', { name: 'rivexport' });
    const afterRemove = await dispatch('show', { name: 'rivexport' });
    assert.equal(afterRemove.builtin, true);

    // 没有用户副本时，内置案例不能被删除
    await assert.rejects(() => dispatch('remove', { name: 'rivexport' }), /内置案例不可删除/);
  });
});

test('CLI: orchestrate list / validate / show 认内置案例', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-rxcase-cli-'));
  try {
    const env = { NX_NX_HOME: home };
    const list = await cli(['orchestrate', 'list'], env);
    assert.match(list.stdout, /rivexport \[内置案例\]/);
    const valid = await cli(['orchestrate', 'validate', '--name', 'rivexport'], env);
    assert.match(valid.stdout, /n1 → n2 → n3/);
    const show = await cli(['orchestrate', 'show', '--name', 'rivexport'], env);
    assert.match(show.stdout, /"name": "rivexport"/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('脚本 rivexport-build：假 rive CLI 成功产出 .rev；失败清掉旧产物并给登录提示', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-rxbuild-'));
  try {
    const project = join(dir, 'project');
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, 'main.rml'), 'example');
    const fake = join(dir, 'fake-rive.mjs');
    writeFileSync(fake, FAKE_RIVE);
    const rev = join(project, 'output', basename(project) + '.rev');

    const env = { NX_NX_HOME: dir };
    const okRun = await cli(['script', 'run', 'rivexport-build', '--project', project, '--rive-bin', fake], env);
    assert.equal(okRun.code, 0, okRun.stdout + okRun.stderr);
    assert.match(okRun.stdout, /已生成 \.rev/);
    assert.match(readFileSync(rev, 'utf8'), /FAKE-REV-CONTENT/);

    const failRun = await cli(
      ['script', 'run', 'rivexport-build', '--project', project, '--rive-bin', fake],
      { ...env, FAKE_RIVE_FAIL: '1' },
    );
    assert.equal(failRun.code, 1);
    const text = failRun.stdout + failRun.stderr;
    assert.match(text, /rive 退出码 3/);
    assert.match(text, /rive login/);
    assert.equal(existsSync(rev), false, '构建失败时不能留下上一次的 .rev');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('脚本 rivexport-check：.rev 与 .riv 都存在且非空才通过', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-rxcheck-'));
  try {
    const project = join(dir, 'project');
    const out = join(project, 'output');
    mkdirSync(out, { recursive: true });
    const rev = join(out, basename(project) + '.rev');
    const riv = join(out, basename(project) + '.riv');
    writeFileSync(rev, 'REV');
    writeFileSync(riv, 'RIV');

    const env = { NX_NX_HOME: dir };
    const okRun = await cli(['script', 'run', 'rivexport-check', '--project', project], env);
    assert.equal(okRun.code, 0, okRun.stdout + okRun.stderr);
    assert.match(okRun.stdout, /产物齐全/);

    writeFileSync(riv, '');
    const emptyRun = await cli(['script', 'run', 'rivexport-check', '--project', project], env);
    assert.equal(emptyRun.code, 1);
    assert.match(emptyRun.stdout + emptyRun.stderr, /空文件/);

    rmSync(riv);
    const missingRun = await cli(['script', 'run', 'rivexport-check', '--project', project], env);
    assert.equal(missingRun.code, 1);
    assert.match(missingRun.stdout + missingRun.stderr, /缺少 \.riv/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
