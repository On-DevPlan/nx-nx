// browser 模块的纯逻辑单测：workflow 解析 / 插值 / 节点编排 / 条件 / 失败上报。
// 不碰真实浏览器——driver 注入假实现，验证串行顺序与变量传递。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');
const { parseWorkflow, interpolate, evalWhen, parseBrowserConfig } = await import(
  new URL('../../src/core/browser/schema.ts', import.meta.url).href
);
const { executeWorkflow, parseSet } = await import(
  new URL('../../src/core/browser/executor.ts', import.meta.url).href
);
const { listWorkflows, loadWorkflow } = await import(
  new URL('../../src/core/browser/workflows.ts', import.meta.url).href
);

test('workflow JSON 解析：内置 rivexport-convert 结构合法', () => {
  const { workflow } = loadWorkflow({ name: 'rivexport-convert' });
  assert.equal(workflow.version, 1);
  assert.equal(workflow.nodes.length, 1);
  assert.deepEqual(workflow.nodes[0].type, 'browser');
  const cfg = parseBrowserConfig(workflow.nodes[0].config);
  assert.equal(cfg.session, '{{session}}');
  assert.ok(cfg.steps.some((s) => s.action === 'upload'));
  assert.ok(cfg.steps.some((s) => s.action === 'click'));
});

test('listWorkflows 找到内置流程', () => {
  assert.ok(listWorkflows().some((w) => w.name === 'rivexport-convert'));
});

test('{{var}} 插值：字符串 / 数组 / 对象递归，未定义变量原样保留', () => {
  const vars = { email: 'a@b.com', file: 'x.rev' };
  assert.equal(interpolate('{{email}} / {{missing}}', vars), 'a@b.com / {{missing}}');
  assert.deepEqual(interpolate(['{{file}}', 'static'], vars), ['x.rev', 'static']);
  assert.deepEqual(
    interpolate({ selector: '{{email}}', files: ['{{file}}'] }, vars),
    { selector: 'a@b.com', files: ['x.rev'] },
  );
});

test('when 条件：存在 / 相等 / 不等', () => {
  const vars = { flag: '1', env: 'prod' };
  assert.equal(evalWhen('{{flag}}', vars), true);
  assert.equal(evalWhen('{{flag}} == 1', vars), true);
  assert.equal(evalWhen('{{env}} == dev', vars), false);
  assert.equal(evalWhen('{{env}} != dev', vars), true);
  assert.equal(evalWhen('', vars), true);
});

test('--set k=v 解析，重复键后者覆盖', () => {
  assert.deepEqual(parseSet(['email=a@b.com', 'file=x.rev', 'file=y.rev']), {
    email: 'a@b.com',
    file: 'y.rev',
  });
  assert.throws(() => parseSet(['oops']), /k=v/);
});

test('节点顺序串联 + 变量跨节点传递 + set 节点', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'chain',
    vars: { base: 'A' },
    nodes: [
      { id: 'one', type: 'browser', config: { steps: [{ action: 'open', url: '{{base}}.site' }] } },
      { id: 'two', type: 'set', config: { token: 'T-{{base}}' } },
      {
        id: 'three',
        type: 'browser',
        config: {
          steps: [{ action: 'fill', selector: '#x', value: '{{token}}' }],
        },
      },
    ],
  });
  const seen = [];
  const fake = async (steps) => {
    seen.push(steps);
    return { ok: true, steps: [], vars: {} };
  };
  const result = await executeWorkflow(wf, { driver: fake, homeDir: ROOT });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.nodes.map((n) => n.status),
    ['ok', 'ok', 'ok'],
  );
  assert.equal(seen[0][0].url, 'A.site');
  assert.equal(seen[1][0].value, 'T-A');
  assert.equal(result.vars.token, 'T-A');
});

test('browser driver 的 vars 回写能被后续节点看到', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'vars-flow',
    vars: {},
    nodes: [
      {
        id: 'read',
        type: 'browser',
        config: {
          steps: [{ action: 'text', selector: '#title', as: 'title' }],
        },
      },
      {
        id: 'use',
        type: 'browser',
        config: { steps: [{ action: 'open', url: 'https://x/{{title}}' }] },
      },
    ],
  });
  const seen = [];
  const fake = async (steps) => {
    seen.push(steps);
    if (steps[0].action === 'text') {
      return {
        ok: true,
        steps: [],
        vars: { title: 'hello' },
      };
    }
    return { ok: true, steps: [], vars: {} };
  };
  const result = await executeWorkflow(wf, { driver: fake, homeDir: ROOT });
  assert.equal(result.ok, true);
  assert.equal(seen[1][0].url, 'https://x/hello');
});

test('节点失败即中止，后续节点不执行；报告带失败详情', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'fail',
    vars: {},
    nodes: [
      { id: 'bad', type: 'browser', config: { steps: [{ action: 'click', selector: '#no' }] } },
      { id: 'never', type: 'browser', config: { steps: [{ action: 'open', url: 'https://x' }] } },
    ],
  });
  let calls = 0;
  const fake = async () => {
    calls += 1;
    return { ok: false, steps: [], vars: {}, error: 'selector not found' };
  };
  const result = await executeWorkflow(wf, { driver: fake, homeDir: ROOT });
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
  assert.equal(result.error, 'selector not found');
  assert.equal(result.nodes[0].status, 'failed');
});

test('when 不满足的节点被跳过，不调用 driver', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'skip',
    vars: { run: '0' },
    nodes: [
      {
        id: 'skip-me',
        type: 'browser',
        when: '{{run}} == 1',
        config: { steps: [{ action: 'open', url: 'https://x' }] },
      },
    ],
  });
  let called = false;
  const fake = async () => {
    called = true;
    return { ok: true, steps: [], vars: {} };
  };
  const result = await executeWorkflow(wf, { driver: fake, homeDir: ROOT });
  assert.equal(result.ok, true);
  assert.equal(called, false);
  assert.equal(result.nodes[0].status, 'skipped');
});
