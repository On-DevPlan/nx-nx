// browser 模块的纯逻辑单测：workflow 解析（JSON/YAML） / 插值 / 节点编排 / 条件 /
// 干跑预览 / 失败上报。不碰真实浏览器——driver 注入假实现，验证串行顺序与变量传递。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');
const { parseWorkflow, interpolate, evalWhen, parseBrowserConfig } = await import(
  new URL('../../src/core/browser/schema.ts', import.meta.url).href
);
const { executeWorkflow, previewWorkflow, parseSet } = await import(
  new URL('../../src/core/browser/executor.ts', import.meta.url).href
);
const { listWorkflows, loadWorkflow } = await import(
  new URL('../../src/core/browser/workflows.ts', import.meta.url).href
);
const { dispatch, render } = await import(
  new URL('../../src/modules/browser/service.ts', import.meta.url).href
);

test('内置 rivexport-convert 是 YAML，步骤序列与真站验证顺序一致', () => {
  const { workflow, format, path } = loadWorkflow({ name: 'rivexport-convert' });
  assert.equal(format, 'yaml');
  assert.match(path, /rivexport-convert\.yaml$/);
  assert.equal(workflow.version, 1);
  assert.equal(workflow.nodes.length, 1);
  assert.equal(workflow.nodes[0].type, 'browser');
  const cfg = parseBrowserConfig(workflow.nodes[0].config);
  assert.equal(cfg.session, '{{session}}');
  assert.equal(cfg.timeout, 60000);
  assert.deepEqual(
    cfg.steps.map((s) => s.action),
    ['open', 'wait', 'probe', 'fill', 'click', 'wait', 'upload', 'wait', 'click'],
  );
  assert.equal(cfg.steps[0].url, '{{site}}');
  assert.equal(cfg.steps[2].as, 'needsLogin');
  assert.equal(cfg.steps[3].when, '{{needsLogin}} == 1');
  assert.equal(cfg.steps[3].value, '{{email}}');
  assert.equal(cfg.steps[4].when, '{{needsLogin}} == 1');
  assert.deepEqual(cfg.steps[6].files, ['{{revFile}}']);
  assert.equal(cfg.steps[8].selector, "button:has-text('转换')");
});

test('listWorkflows 找到内置流程并带格式', () => {
  const hit = listWorkflows().find((w) => w.name === 'rivexport-convert');
  assert.ok(hit);
  assert.equal(hit.format, 'yaml');
});

test('YAML 简写：顶层 steps + session/timeout 归一成单个 browser 节点', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-browser-'));
  const file = join(dir, 'short.yaml');
  writeFileSync(
    file,
    [
      'name: short-flow',
      'description: 简写',
      'vars:',
      '  email: a@b.com',
      'session: demo',
      'timeout: 5000',
      'steps:',
      '  - action: open',
      '    url: https://example.com',
      '  - action: fill',
      '    selector: "#email"',
      '    value: "{{email}}"',
    ].join('\n'),
  );
  const { workflow, format } = loadWorkflow({ file });
  assert.equal(format, 'yaml');
  assert.equal(workflow.description, '简写');
  assert.equal(workflow.nodes.length, 1);
  assert.equal(workflow.nodes[0].id, 'main');
  assert.equal(workflow.nodes[0].type, 'browser');
  const cfg = parseBrowserConfig(workflow.nodes[0].config);
  assert.equal(cfg.session, 'demo');
  assert.equal(cfg.timeout, 5000);
  assert.equal(cfg.channel, 'chrome');
  assert.equal(cfg.headless, true);
  assert.equal(cfg.steps.length, 2);
  assert.equal(cfg.steps[1].value, '{{email}}');
  rmSync(dir, { recursive: true, force: true });
});

test('JSON 文件仍可加载（.json 走 JSON 解析，同一份 schema）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-browser-'));
  const file = join(dir, 'flow.json');
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      name: 'json-flow',
      vars: { site: 'https://x' },
      nodes: [{ id: 'n', type: 'browser', config: { steps: [{ action: 'open', url: '{{site}}' }] } }],
    }),
  );
  const { workflow, format } = loadWorkflow({ file });
  assert.equal(format, 'json');
  assert.equal(workflow.name, 'json-flow');
  assert.equal(workflow.nodes[0].config.steps[0].url, '{{site}}');
  rmSync(dir, { recursive: true, force: true });
});

test('非法 YAML 报解析错误；缺字段由 schema 拦下', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-browser-'));
  const bad = join(dir, 'bad.yaml');
  writeFileSync(bad, 'name: [unclosed');
  assert.throws(() => loadWorkflow({ file: bad }), /YAML 解析失败/);

  const missing = join(dir, 'missing.yaml');
  writeFileSync(missing, 'version: 1\nname: x\nvars: {}\n');
  const res = await dispatch('validate', { file: missing });
  assert.equal(res.op, 'validate');
  assert.equal(res.ok, false);
  assert.match(res.error, /nodes/);
  rmSync(dir, { recursive: true, force: true });
});

test('previewWorkflow：插值 + 节点 when 跳过 + set 传值 + when 原文保留', () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'prev',
    vars: { base: 'A', flag: '0' },
    nodes: [
      { id: 'n1', type: 'set', config: { token: 'T-{{base}}' } },
      {
        id: 'n2',
        type: 'browser',
        config: {
          session: 's-{{base}}',
          steps: [{ action: 'fill', selector: '#x', value: '{{token}}', when: '{{flag}} == 1' }],
        },
      },
      {
        id: 'n3',
        type: 'browser',
        when: '{{flag}} == 1',
        config: { steps: [{ action: 'open', url: 'https://x/{{token}}' }] },
      },
    ],
  });
  const p = previewWorkflow(wf);
  assert.equal(p.ok, true);
  assert.equal(p.vars.token, 'T-A');
  assert.equal(p.nodes[0].set.token, 'T-A');
  assert.equal(p.nodes[1].browser.session, 's-A');
  assert.equal(p.nodes[1].steps[0].value, 'T-A');
  assert.equal(p.nodes[1].steps[0].when, '{{flag}} == 1');
  assert.equal(p.nodes[2].status, 'skipped');
  assert.equal(p.nodes[2].when, '{{flag}} == 1');
});

test('service list / show / dry：报 YAML 格式并给出插值后的步骤', async () => {
  const list = await dispatch('list', {});
  assert.equal(list.op, 'list');
  assert.equal(list.ok, true);
  const item = list.items.find((w) => w.name === 'rivexport-convert');
  assert.ok(item, 'list 应包含 rivexport-convert');
  assert.equal(item.format, 'yaml');
  assert.equal(item.nodeCount, 1);
  assert.equal(item.stepCount, 9);
  assert.ok(item.description.length > 0);

  const show = await dispatch('show', { name: 'rivexport-convert' });
  assert.equal(show.op, 'show');
  assert.equal(show.format, 'yaml');
  assert.match(show.text, /action: open/);
  assert.equal(show.workflow.name, 'rivexport-convert');

  const dry = await dispatch('dry', { name: 'rivexport-convert' });
  assert.equal(dry.op, 'dry');
  assert.equal(dry.nodes.length, 1);
  const node = dry.nodes[0];
  assert.equal(node.browser.session, 'rivexport');
  assert.equal(node.steps.length, 9);
  assert.equal(node.steps[0].url, 'https://rivexport.ltd/');
  assert.equal(node.steps[3].value, 'flowot6@gmail.com');
  assert.deepEqual(node.steps[6].files, ['D:/tmp/export/sand-fill.rev']);
  assert.match(render(dry), /预览 rivexport-convert/);

  const overridden = await dispatch('dry', { name: 'rivexport-convert', set: ['email=x@y.com'] });
  assert.equal(overridden.op, 'dry');
  assert.equal(overridden.nodes[0].steps[3].value, 'x@y.com');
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
