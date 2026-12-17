// 编排模块单测：单链约束 / 资源引用执行器 / JSON 资产存储 / service 与 CLI 接线。
// 执行器用注入的假 runner——不真跑脚本、不开浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const ROOT = join(import.meta.dirname, '..', '..');
const exec = promisify(execFile);
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

const { parseOrchestration, chainOrder } = await import(
  new URL('../../src/core/orchestrate/schema.ts', import.meta.url).href
);
const { executeOrchestration } = await import(
  new URL('../../src/core/orchestrate/executor.ts', import.meta.url).href
);
const store = await import(new URL('../../src/core/orchestrate/store.ts', import.meta.url).href);
const { dispatch, render, resources } = await import(
  new URL('../../src/modules/orchestrate/service.ts', import.meta.url).href
);

function baseFlow(extra = {}) {
  return {
    version: 1,
    name: 'demo',
    nodes: [
      { id: 'a', type: 'script', x: 0, y: 0, config: { script: 'one', args: [] } },
      { id: 'b', type: 'browser', x: 0, y: 120, config: { workflow: 'wf', vars: {} } },
      { id: 'c', type: 'script', x: 0, y: 240, config: { script: 'two', args: ['--x=1'] } },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
    ...extra,
  };
}

test('单链：按连线求顺序；分支 / 环 / 孤立节点都直接报错', () => {
  const { order } = parseOrchestration(baseFlow());
  assert.deepEqual(order.map((n) => n.id), ['a', 'b', 'c']);

  assert.throws(
    () => chainOrder(parseOrchestration(baseFlow({ edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] })).flow),
    /单链/,
  );
  assert.throws(
    () =>
      chainOrder(
        parseOrchestration(baseFlow({ edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }] })).flow,
      ),
    /有环|成环/,
  );
  assert.throws(
    () => chainOrder(parseOrchestration(baseFlow({ edges: [{ from: 'a', to: 'b' }] })).flow),
    /不在主链上/,
  );
  assert.throws(
    () => chainOrder(parseOrchestration(baseFlow({ edges: [{ from: 'a', to: 'zzz' }] })).flow),
    /不存在的节点/,
  );
});

test('空编排合法（新建后先保存，画布还没加节点）', () => {
  const { order } = parseOrchestration({ version: 1, name: 'empty', nodes: [], edges: [] });
  assert.deepEqual(order, []);
});

test('执行器：脚本与浏览器节点按链顺序跑，资源名原样交给 runner', async () => {
  const { flow } = parseOrchestration(baseFlow());
  const calls = [];
  const scriptRunner = async (name, opts) => {
    calls.push(['script', name, opts]);
    return { script: name, path: '/x', code: 0, stdout: `ran ${name}`, stderr: '', heap: [] };
  };
  const browserRunner = async (name, opts) => {
    calls.push(['browser', name, opts]);
    return { ok: true, workflow: name, nodes: [], vars: {} };
  };
  const r = await executeOrchestration(flow, { scriptRunner, browserRunner });
  assert.equal(r.ok, true);
  assert.deepEqual(
    calls.map((c) => [c[0], c[1]]),
    [
      ['script', 'one'],
      ['browser', 'wf'],
      ['script', 'two'],
    ],
  );
  assert.deepEqual(calls[2][2].args, ['--x=1']);
  assert.equal(r.nodes.length, 3);
  assert.equal(r.nodes[0].output, 'ran one');
  assert.ok(r.nodes.every((n) => n.status === 'ok'));
});

test('执行器：脚本非零退出码即中止，后续节点不跑', async () => {
  const { flow } = parseOrchestration(baseFlow());
  let browserCalled = false;
  const scriptRunner = async () => ({
    script: 'one',
    path: '/x',
    code: 2,
    stdout: '',
    stderr: 'boom',
    heap: [],
  });
  const browserRunner = async () => {
    browserCalled = true;
    return { ok: true, workflow: 'wf', nodes: [], vars: {} };
  };
  const r = await executeOrchestration(flow, { scriptRunner, browserRunner });
  assert.equal(r.ok, false);
  assert.match(r.error, /退出码 2/);
  assert.equal(browserCalled, false);
  assert.equal(r.nodes.length, 1);
  assert.equal(r.nodes[0].status, 'failed');
  assert.match(r.nodes[0].output, /boom/);
});

test('执行器：浏览器节点失败会把步骤摘要带出来并中止', async () => {
  const { flow } = parseOrchestration(baseFlow({ edges: [{ from: 'b', to: 'c' }], nodes: baseFlow().nodes.slice(1) }));
  const browserRunner = async () => ({
    ok: false,
    workflow: 'wf',
    error: 'selector not found',
    vars: {},
    nodes: [
      {
        id: 'main',
        type: 'browser',
        status: 'failed',
        browser: { ok: false, steps: [{ action: 'click', ok: false, detail: '#no', durationMs: 1 }], vars: {}, headless: true },
      },
    ],
  });
  const r = await executeOrchestration(flow, {
    scriptRunner: async () => ({ code: 0, stdout: '', stderr: '' }),
    browserRunner,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /selector not found/);
  assert.match(r.nodes[0].output, /✘ click — #no/);
});

test('资源清单：脚本只列可运行的长脚本，浏览器列出内置工作流', () => {
  const res = resources();
  assert.ok(res.scripts.some((s) => s.name === 'sync-nx-skills'));
  assert.ok(res.scripts.some((s) => s.name === 'rivexport-build'));
  assert.ok(res.scripts.some((s) => s.name === 'rivexport-check'));
  assert.ok(!res.scripts.some((s) => s.name.endsWith('.shared')));
  assert.ok(res.browsers.some((b) => b.name === 'rivexport-convert' && b.stepCount === 9));
  assert.ok(res.browsers.some((b) => b.name === 'rivexport-dispatch'));
});

test('存储：save / show / list / remove 走数据目录，名字与正文不一致直接拒', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-orch-'));
  const prev = process.env.NX_NX_HOME;
  process.env.NX_NX_HOME = home;
  try {
    const saved = store.saveOrchestration('demo', baseFlow());
    assert.match(saved.path, /orchestrations[\\/]demo\.json$/);
    const loaded = store.loadOrchestration('demo');
    assert.deepEqual(loaded.flow.nodes.map((n) => n.id), ['a', 'b', 'c']);
    assert.deepEqual(store.listOrchestrations().map((f) => f.name), ['demo', 'rivexport']);

    assert.throws(
      () => store.saveOrchestration('other', baseFlow()),
      /name（demo）与保存名（other）不一致/,
    );
    assert.throws(() => store.loadOrchestration('missing'), /编排不存在/);
    store.removeOrchestration('demo');
    assert.deepEqual(store.listOrchestrations().map((f) => f.name), ['rivexport']);
  } finally {
    if (prev === undefined) delete process.env.NX_NX_HOME;
    else process.env.NX_NX_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
});

test('service：list / validate / save / show / remove 接线一致', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-orch-'));
  const prev = process.env.NX_NX_HOME;
  process.env.NX_NX_HOME = home;
  try {
    const text = JSON.stringify(baseFlow());
    const save = await dispatch('save', { name: 'demo', text });
    assert.equal(save.op, 'save');
    assert.equal(save.nodeCount, 3);

    const list = await dispatch('list', {});
    assert.equal(list.op, 'list');
    assert.equal(list.items[0].name, 'demo');
    assert.match(render(list), /demo/);

    const valid = await dispatch('validate', { name: 'demo' });
    assert.equal(valid.ok, true);
    assert.deepEqual(valid.order, ['a', 'b', 'c']);

    const bad = await dispatch('validate', { text: JSON.stringify(baseFlow({ edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] })) });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /单链/);

    const show = await dispatch('show', { name: 'demo' });
    assert.equal(show.op, 'show');
    assert.match(show.text, /"version": 1/);

    const removed = await dispatch('remove', { name: 'demo' });
    assert.equal(removed.ok, true);
    assert.deepEqual(
      (await dispatch('list', {})).items.map((i) => i.name),
      ['rivexport'],
    );
  } finally {
    if (prev === undefined) delete process.env.NX_NX_HOME;
    else process.env.NX_NX_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
});

// ---- 真进程：CLI 接线 ----
async function cli(args, env = {}) {
  const { stdout } = await exec(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
  });
  return stdout;
}

test('CLI: save → validate → show → run（真实脚本，dry 模式不写盘）→ remove', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-orch-cli-'));
  const env = { NX_NX_HOME: home };
  const flow = {
    version: 1,
    name: 'cli-flow',
    description: 'CLI 全链路',
    nodes: [
      {
        id: 'n1',
        type: 'script',
        title: '扫一下（dry）',
        x: 40,
        y: 28,
        config: { script: 'sync-nx-skills', args: ['--root', home, '--dry'] },
      },
    ],
    edges: [],
  };
  try {
    const saved = await cli(['orchestrate', 'save', '--name', 'cli-flow', '--text', JSON.stringify(flow)], env);
    assert.match(saved, /已保存 cli-flow/);

    assert.match(await cli(['orchestrate', 'validate', '--name', 'cli-flow'], env), /1 节点.*n1/);
    assert.match(await cli(['orchestrate', 'show', '--name', 'cli-flow'], env), /"name": "cli-flow"/);
    assert.match(await cli(['orchestrate', 'list'], env), /cli-flow/);
    const run = await cli(['orchestrate', 'run', '--name', 'cli-flow'], env);
    assert.match(run, /✔ 编排 cli-flow/);
    assert.match(run, /sync-nx-skills/);

    const json = JSON.parse(await cli(['orchestrate', 'run', '--name', 'cli-flow', '--json'], env));
    assert.equal(json.op, 'run');
    assert.equal(json.ok, true);
    assert.equal(json.nodes[0].resource, 'sync-nx-skills');

    assert.match(await cli(['orchestrate', 'remove', '--name', 'cli-flow'], env), /已删除 cli-flow/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('CLI: 编排结构与正文名不一致时拦住（不会写出半份资产）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-orch-cli-'));
  try {
    await assert.rejects(
      exec(
        process.execPath,
        ['--import', 'tsx', CLI, 'orchestrate', 'save', '--name', 'x', '--text', JSON.stringify(baseFlow())],
        { cwd: ROOT, env: { ...process.env, NX_NX_HOME: home } },
      ),
      (err) => {
        assert.match(String(err.stdout || err.stderr), /不一致/);
        return true;
      },
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
