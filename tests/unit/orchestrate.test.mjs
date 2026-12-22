// 编排模块单测：单链约束 / 资源引用执行器 / JSON 资产存储 / service 与 CLI 接线。
// 执行器用注入的假 runner——不真跑脚本、不开浏览器。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
const graph = await import(new URL('../../src/core/orchestrate/graph.ts', import.meta.url).href);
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

test('画布编辑：连边守住单链（重复 / 多条出入边 / 自连 / 成环都拒绝）', () => {
  // 编辑函数只做增量校验，故意用「a→b 的半成品」测试——真实保存前还有全量校验兜底。
  const flow = baseFlow({ edges: [{ from: 'a', to: 'b' }] });

  // a→b 已存在，再连同一条边
  assert.throws(() => graph.connectEdge(flow, 'a', 'b'), /已存在/);
  // a 已有出边
  assert.throws(() => graph.connectEdge(flow, 'a', 'c'), /已有出边/);
  // b 已有入边
  assert.throws(() => graph.connectEdge(flow, 'c', 'b'), /已有入边/);
  // 自连
  assert.throws(() => graph.connectEdge(flow, 'c', 'c'), /连到自己/);
  // 成环：c→a 后 a→b→c… 这里先接 b→c，再试 c→a
  const chained = graph.connectEdge(flow, 'b', 'c');
  assert.deepEqual(chained.edges, [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
  ]);
  assert.throws(() => graph.connectEdge(chained, 'c', 'a'), /成环/);
  // 不存在的节点
  assert.throws(() => graph.connectEdge(flow, 'a', 'zzz'), /节点不存在/);
});

test('画布编辑：删节点接回链路、删边、移动夹紧、加节点自动接链尾', () => {
  const flow = parseOrchestration(baseFlow()).flow;
  const cut = graph.removeNode(flow, 'b');
  assert.deepEqual(
    cut.nodes.map((n) => n.id),
    ['a', 'c'],
  );
  assert.deepEqual(cut.edges, [{ from: 'a', to: 'c' }]);

  // 删头 / 尾不会留下悬空边
  assert.deepEqual(graph.removeNode(flow, 'a').edges, [{ from: 'b', to: 'c' }]);
  assert.deepEqual(graph.removeNode(flow, 'c').edges, [{ from: 'a', to: 'b' }]);

  // 删边：命中才变；不存在的边原样返回同一对象
  assert.deepEqual(graph.removeEdge(flow, 'a', 'b').edges, [{ from: 'b', to: 'c' }]);
  assert.equal(graph.removeEdge(flow, 'c', 'a'), flow);

  // 移动：取整 + 负坐标夹到 0
  const moved = graph.moveNode(flow, 'a', -12.6, 33.4);
  assert.deepEqual(
    moved.nodes.find((n) => n.id === 'a'),
    { ...flow.nodes[0], x: 0, y: 33 },
  );

  // 加节点：接在链尾，并给出不重叠的落点
  const added = graph.addNode(flow, {
    id: graph.nextNodeId(flow),
    type: 'script',
    x: graph.nextNodePosition(flow).x,
    y: graph.nextNodePosition(flow).y,
    config: { script: 'three', args: [] },
  });
  assert.equal(added.nodes.at(-1).id, 'n1');
  assert.deepEqual(added.edges.at(-1), { from: 'c', to: 'n1' });
  assert.equal(graph.nextNodeId(added), 'n2');
  // 空编排：加第一个节点不产生边
  const fresh = parseOrchestration({ version: 1, name: 'fresh', nodes: [], edges: [] }).flow;
  assert.deepEqual(
    graph.addNode(fresh, { id: 'n1', type: 'script', x: 0, y: 0, config: { script: 's', args: [] } }).edges,
    [],
  );
});

test('画布编辑：整理布局按链顺序竖直排开（链路不合法时退回数组顺序）', () => {
  const flow = parseOrchestration(
    baseFlow({
      nodes: baseFlow().nodes.map((n, i) => ({ ...n, x: 500 - i * 40, y: 300 })),
    }),
  ).flow;
  const arranged = graph.arrangeChain(flow);
  assert.deepEqual(
    arranged.nodes.map((n) => [n.id, n.x, n.y]),
    [
      ['a', 40, 28],
      ['b', 40, 144],
      ['c', 40, 260],
    ],
  );

  // 坏链路：chainOrder 抛错，但布局仍按 nodes 数组顺序给出（不阻断编辑）
  const broken = baseFlow({ edges: [] });
  assert.deepEqual(
    graph.arrangeChain(broken).nodes.map((n) => n.y),
    [28, 144, 260],
  );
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

test('render：浏览器节点的全部步骤都展示，不截断到 12 行', () => {
  const output = ['[wf] ok', ...Array.from({ length: 14 }, (_, i) => `  ✔ step-${i}`)].join('\n');
  const text = render({
    op: 'run',
    ok: true,
    flow: 'demo',
    nodes: [{ id: 'b', type: 'browser', title: 'wf', resource: 'wf', status: 'ok', durationMs: 1, output }],
  });
  assert.match(text, /step-13/);
});

test('资源清单：脚本只列可运行的长脚本，浏览器列出内置工作流', () => {
  const res = resources();
  assert.ok(res.scripts.some((s) => s.name === 'sync-nx-skills'));
  assert.ok(res.scripts.some((s) => s.name === 'rivexport-build'));
  assert.ok(res.scripts.some((s) => s.name === 'rivexport-check'));
  assert.ok(!res.scripts.some((s) => s.name.endsWith('.shared')));
  assert.ok(res.browsers.some((b) => b.name === 'rivexport-convert' && b.stepCount === 10));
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
    assert.deepEqual(store.listOrchestrations().map((f) => f.name), ['demo', 'rivexport', 'variable-pass']);

    assert.throws(
      () => store.saveOrchestration('other', baseFlow()),
      /name（demo）与保存名（other）不一致/,
    );
    assert.throws(() => store.loadOrchestration('missing'), /编排不存在/);
    store.removeOrchestration('demo');
    assert.deepEqual(store.listOrchestrations().map((f) => f.name), ['rivexport', 'variable-pass']);
  } finally {
    if (prev === undefined) delete process.env.NX_NX_HOME;
    else process.env.NX_NX_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
});

test('存储：删除进回收箱可恢复；list 支持关键字过滤与游标分页', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nxnx-orch-page-'));
  const prev = process.env.NX_NX_HOME;
  process.env.NX_NX_HOME = home;
  try {
    for (const name of ['pg-alpha', 'pg-beta', 'pg-gamma']) {
      store.saveOrchestration(name, baseFlow({ name }));
    }
    // 用 pg- 关键字隔离内置案例（rivexport / variable-pass）；列表按更新时间倒序，
    // 同一毫秒内保存的先后不稳定——断言集合与分页拼接，不钉具体顺序。
    const all = await dispatch('list', { q: 'pg-' });
    assert.deepEqual(all.items.map((f) => f.name).sort(), ['pg-alpha', 'pg-beta', 'pg-gamma']);
    assert.equal(all.total, 3);

    const first = await dispatch('list', { q: 'pg-', limit: 2 });
    assert.equal(first.op, 'list');
    assert.equal(first.items.length, 2);
    assert.equal(first.total, 3);
    assert.ok(first.nextCursor);

    const second = await dispatch('list', { q: 'pg-', limit: 2, cursor: first.nextCursor });
    assert.equal(second.items.length, 1);
    assert.equal(second.nextCursor, undefined);
    assert.deepEqual(
      [...first.items, ...second.items].map((f) => f.name).sort(),
      ['pg-alpha', 'pg-beta', 'pg-gamma'],
    );

    const filtered = await dispatch('list', { q: 'PG-BET' });
    assert.deepEqual(filtered.items.map((f) => f.name), ['pg-beta']);
    assert.equal(filtered.total, 1);

    const removed = await dispatch('remove', { name: 'pg-beta' });
    assert.equal(removed.op, 'remove');
    assert.ok(existsSync(removed.trash));
    assert.ok(!(await dispatch('list', { q: 'pg-' })).items.some((f) => f.name === 'pg-beta'));

    const restored = await dispatch('restore', { trash: removed.trashId });
    assert.equal(restored.op, 'restore');
    assert.equal(restored.name, 'pg-beta');
    assert.ok((await dispatch('list', { q: 'pg-' })).items.some((f) => f.name === 'pg-beta'));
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
      ['rivexport', 'variable-pass'],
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

// ---- 节点间参数 / 变量传递 ----

const { extractScriptOutputs } = await import(
  new URL('../../src/core/orchestrate/executor.ts', import.meta.url).href
);

test('变量传递：上游脚本 stdout 的 key=value / JSON 输出被下游参数引用并拿到值', async () => {
  const flow = parseOrchestration({
    version: 1,
    name: 'pass-vars',
    vars: { prefix: 'pre' },
    nodes: [
      {
        id: 'n1',
        type: 'script',
        x: 0,
        y: 0,
        outputs: ['token', 'url'],
        config: { script: 'produce', args: [] },
      },
      {
        id: 'n2',
        type: 'script',
        x: 0,
        y: 100,
        config: { script: 'consume', args: ['--token={{n1.token}}', '--url={{ n1.url }}', '--out={{n1.output}}'] },
      },
      {
        id: 'n3',
        type: 'browser',
        x: 0,
        y: 200,
        config: { workflow: 'wf', vars: { auth: '{{n2.exported}}', tok: '{{n1.token}}' } },
      },
      {
        id: 'n4',
        type: 'script',
        x: 0,
        y: 300,
        config: { script: 'final', args: ['--wf={{n3.result}}', '--pre={{prefix}}'] },
      },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n3' },
      { from: 'n3', to: 'n4' },
    ],
  }).flow;

  const calls = [];
  const scriptRunner = async (name, opts) => {
    calls.push(['script', name, opts]);
    if (name === 'produce') {
      return { script: name, path: '/x', code: 0, stdout: 'token=tok-42\nurl=https://x/y\n', stderr: '', heap: [] };
    }
    if (name === 'consume') {
      return { script: name, path: '/x', code: 0, stdout: JSON.stringify({ exported: 'from-n2' }), stderr: '', heap: [] };
    }
    return { script: name, path: '/x', code: 0, stdout: 'done', stderr: '', heap: [] };
  };
  const browserRunner = async (name, opts) => {
    calls.push(['browser', name, opts]);
    return { ok: true, workflow: name, nodes: [], vars: { ...opts.set, result: 'browser-ok' } };
  };

  const r = await executeOrchestration(flow, { scriptRunner, browserRunner, cwd: 'D:/proj/demo' });
  assert.equal(r.ok, true);
  assert.deepEqual(calls[1][2].args, [
    '--token=tok-42',
    '--url=https://x/y',
    '--out=token=tok-42\nurl=https://x/y',
  ]);
  assert.deepEqual(calls[2][2].set, { auth: 'from-n2', tok: 'tok-42' });
  assert.deepEqual(calls[3][2].args, ['--wf=browser-ok', '--pre=pre']);
  // 运行结果里带出每个节点的输出变量，面板可读
  assert.equal(r.nodes[0].outputs.token, 'tok-42');
  assert.equal(r.nodes[0].outputs.url, 'https://x/y');
  assert.equal(r.nodes[1].outputs.exported, 'from-n2');
  assert.equal(r.nodes[2].outputs.result, 'browser-ok');
});

test('变量传递：未定义引用原样保留；声明的 outputs 缺失时补空串', async () => {
  assert.deepEqual(extractScriptOutputs('a=1\n"b"=x\n', ['a', 'missing']), {
    output: 'a=1\n"b"=x',
    a: '1',
    missing: '',
  });
  assert.deepEqual(extractScriptOutputs('{"n":2,"s":"ok"}', ['n']), { output: '{"n":2,"s":"ok"}', n: '2', s: 'ok' });

  const flow = parseOrchestration({
    version: 1,
    name: 'missing-ref',
    nodes: [
      { id: 'n1', type: 'script', x: 0, y: 0, config: { script: 'a', args: ['{{n2.nope}}'] } },
      { id: 'n2', type: 'script', x: 0, y: 100, outputs: ['ghost'], config: { script: 'b', args: [] } },
    ],
    edges: [{ from: 'n1', to: 'n2' }],
  }).flow;
  const seen = [];
  const r = await executeOrchestration(flow, {
    scriptRunner: async (name, opts) => {
      seen.push([name, opts.args]);
      return { script: name, path: '/x', code: 0, stdout: '', stderr: '', heap: [] };
    },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(seen[0][1], ['{{n2.nope}}']);
  assert.equal(r.nodes[1].outputs.ghost, '');
});

test('画布规则：validateConnect 给原因；availableVarsFor 只列上游输出', () => {
  const flow = parseOrchestration({
    version: 1,
    name: 'vars',
    vars: { outDir: '/tmp' },
    nodes: [
      { id: 'a', type: 'script', x: 0, y: 0, outputs: ['token'], config: { script: 'one', args: [] } },
      { id: 'b', type: 'browser', x: 0, y: 100, config: { workflow: 'wf', vars: {} } },
      { id: 'c', type: 'script', x: 0, y: 200, config: { script: 'two', args: [] } },
    ],
    edges: [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
  }).flow;

  // 完整链里 a 已有出边，a→c 被单链规则拒绝
  assert.match(graph.validateConnect(flow, 'a', 'c'), /已有出边/);
  assert.match(graph.validateConnect(flow, 'a', 'b'), /已存在/);
  assert.match(graph.validateConnect(flow, 'a', 'zzz'), /节点不存在/);
  assert.match(graph.validateConnect(flow, 'c', 'a'), /已有出边|已有入边|成环/);
  // 只连了 b→c 时，a→b 是合法补链
  const partial = { ...flow, edges: [{ from: 'b', to: 'c' }] };
  assert.equal(graph.validateConnect(partial, 'a', 'b'), null);

  const keysForC = graph.availableVarsFor(flow, 'c').map((r) => r.key);
  assert.ok(keysForC.includes('cwd'));
  assert.ok(keysForC.includes('outDir'));
  assert.ok(keysForC.includes('a.token'));
  assert.ok(keysForC.includes('a.output'));
  assert.ok(keysForC.includes('b.output'));
  assert.ok(!keysForC.includes('c.output'), '不能引用自己的输出');
  assert.ok(!graph.availableVarsFor(flow, 'a').some((r) => r.kind === 'node'));
});

test('画布拖线重排：relinkEdge 总能产出合法单链（相邻/跨节点/断链补回/非法原因）', () => {
  const flow = parseOrchestration(baseFlow()).flow;

  // 已连好的链上跨节点拖线：把目标节点挪到源节点后面，其余相对顺序不变
  const aToC = graph.relinkEdge(flow, 'a', 'c');
  assert.deepEqual(
    chainOrder(aToC).map((n) => n.id),
    ['a', 'c', 'b'],
  );
  assert.deepEqual(aToC.edges, [
    { from: 'a', to: 'c' },
    { from: 'c', to: 'b' },
  ]);

  // 头尾反向拖：c → a 把 a 挪到 c 后面
  const cToA = graph.relinkEdge(flow, 'c', 'a');
  assert.deepEqual(
    chainOrder(cToA).map((n) => n.id),
    ['b', 'c', 'a'],
  );

  // 已有连线直接拖：提示已存在；自连与不存在节点给出原因
  assert.match(graph.relinkError(flow, 'a', 'b'), /已存在/);
  assert.match(graph.relinkError(flow, 'a', 'a'), /连到自己/);
  assert.match(graph.relinkError(flow, 'a', 'zzz'), /节点不存在/);
  assert.throws(() => graph.relinkEdge(flow, 'a', 'b'), /已存在/);

  // 断链（删掉 b→c，c 孤立）时拖 b → c：按段顺序把 c 接回链尾
  const broken = graph.removeEdge(flow, 'b', 'c');
  const healed = graph.relinkEdge(broken, 'b', 'c');
  assert.deepEqual(
    chainOrder(healed).map((n) => n.id),
    ['a', 'b', 'c'],
  );

  // 断成两段（删 a→b）时拖 c → a：把孤立的 a 接到 c 后面
  const twoSeg = graph.removeEdge(flow, 'a', 'b');
  const joined = graph.relinkEdge(twoSeg, 'c', 'a');
  assert.deepEqual(
    chainOrder(joined).map((n) => n.id),
    ['b', 'c', 'a'],
  );
});
