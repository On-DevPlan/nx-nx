// browser 模块的纯逻辑单测：workflow 解析（JSON/YAML） / 插值 / 节点编排 / 条件 /
// 干跑预览 / 失败上报。不碰真实浏览器——driver 注入假实现，验证串行顺序与变量传递。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..');
const { parseWorkflow, interpolate, evalWhen, parseBrowserConfig, resolveEnvRefs } = await import(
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
    ['open', 'wait', 'probe', 'fail', 'fill', 'click', 'wait', 'upload', 'wait', 'click'],
  );
  assert.equal(cfg.steps[0].url, '{{site}}');
  assert.equal(cfg.steps[2].as, 'needsLogin');
  assert.equal(cfg.steps[3].action, 'fail');
  assert.match(cfg.steps[3].when, /\{\{email\}\}/);
  assert.match(cfg.steps[3].message, /RIVEXPORT_EMAIL/);
  assert.equal(cfg.steps[4].when, '{{needsLogin}} == 1');
  assert.equal(cfg.steps[4].value, '{{email}}');
  // 内置数据不落个人邮箱：email 声明为 $ENV:RIVEXPORT_EMAIL，运行期取值。
  assert.equal(workflow.vars.email, '$ENV:RIVEXPORT_EMAIL');
  assert.equal(cfg.steps[4].when, '{{needsLogin}} == 1');
  assert.deepEqual(cfg.steps[7].files, ['{{revFile}}']);
  assert.equal(cfg.steps[9].selector, "button:has-text('转换')");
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
  assert.equal(item.stepCount, 10);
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
  assert.equal(node.steps.length, 10);
  assert.equal(node.steps[0].url, 'https://rivexport.ltd/');
  // 邮箱来自环境变量，内置数据里没有值；本机未设置时插值为空。
  assert.equal(node.steps[4].value, process.env.RIVEXPORT_EMAIL ?? '');
  assert.deepEqual(node.steps[7].files, ['D:/tmp/export/sand-fill.rev']);
  assert.match(render(dry), /预览 rivexport-convert/);

  const overridden = await dispatch('dry', { name: 'rivexport-convert', set: ['email=x@y.com'] });
  assert.equal(overridden.op, 'dry');
  assert.equal(overridden.nodes[0].steps[4].value, 'x@y.com');
});

test('$ENV:NAME 变量引用：整值匹配才取值，未设置得空串，不参与字符串内展开', () => {
  assert.deepEqual(
    resolveEnvRefs({ email: '$ENV:RIVEXPORT_EMAIL', plain: 'a@b.com' }, { RIVEXPORT_EMAIL: 'x@y.com' }),
    { email: 'x@y.com', plain: 'a@b.com' },
  );
  assert.deepEqual(resolveEnvRefs({ email: '$ENV:RIVEXPORT_EMAIL' }, {}), { email: '' });
  assert.deepEqual(resolveEnvRefs({ s: 'prefix-$ENV:RIVEXPORT_EMAIL' }, { RIVEXPORT_EMAIL: 'x@y.com' }), {
    s: 'prefix-$ENV:RIVEXPORT_EMAIL',
  });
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

// ---- 有头 / 无头模式：优先级、预演、执行器传参、CLI 开关 ----
const { parseModeValue, resolveBrowserMode, envHeadless, BROWSER_HEADLESS_ENV } = await import(
  new URL('../../src/core/browser/mode.ts', import.meta.url).href
);

test('模式值解析：布尔/0|1/headless|headed 都认，拼错返回 undefined', () => {
  assert.equal(parseModeValue(true), true);
  assert.equal(parseModeValue(0), false);
  assert.equal(parseModeValue('1'), true);
  assert.equal(parseModeValue('0'), false);
  assert.equal(parseModeValue('headless'), true);
  assert.equal(parseModeValue('HEADED'), false);
  assert.equal(parseModeValue('无头'), true);
  assert.equal(parseModeValue('有界面'), false);
  assert.equal(parseModeValue('hl'), undefined);
  assert.equal(parseModeValue(undefined), undefined);
  assert.equal(envHeadless({ [BROWSER_HEADLESS_ENV]: '0' }), false);
  assert.equal(envHeadless({}), undefined);
});

test('优先级：显式 override > env > 流程 config > 内置默认', () => {
  const env = (v) => ({ [BROWSER_HEADLESS_ENV]: v });
  // override 压过一切
  assert.deepEqual(resolveBrowserMode({ override: false, workflow: true, env: env('1') }), {
    headless: false,
    source: 'override',
    envVar: BROWSER_HEADLESS_ENV,
  });
  // env 压过流程
  assert.equal(resolveBrowserMode({ workflow: false, env: env('1') }).headless, true);
  assert.equal(resolveBrowserMode({ workflow: false, env: env('1') }).source, 'env');
  // 没有 env 时流程说了算
  assert.equal(resolveBrowserMode({ workflow: false, env: {} }).headless, false);
  assert.equal(resolveBrowserMode({ workflow: false, env: {} }).source, 'workflow');
  // 什么都没有 → 无头
  assert.deepEqual(resolveBrowserMode({ env: {} }), {
    headless: true,
    source: 'default',
    envVar: BROWSER_HEADLESS_ENV,
  });
});

test('previewWorkflow：headless 覆盖后看板显示最终模式与来源', () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'mode-prev',
    nodes: [{ id: 'n', type: 'browser', config: { steps: [{ action: 'open', url: 'https://x' }] } }],
  });
  const auto = previewWorkflow(wf);
  assert.equal(auto.nodes[0].browser.headless, true);
  assert.equal(auto.nodes[0].browser.modeSource, 'workflow');
  const headed = previewWorkflow(wf, { headless: false });
  assert.equal(headed.nodes[0].browser.headless, false);
  assert.equal(headed.nodes[0].browser.modeSource, 'override');
});

test('执行器把解析后的 headless 与来源交给 driver（不是原始 config）', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'mode-run',
    nodes: [
      {
        id: 'n',
        type: 'browser',
        config: { headless: true, steps: [{ action: 'open', url: 'https://x' }] },
      },
    ],
  });
  const calls = [];
  const fake = async (steps, opts) => {
    calls.push(opts);
    return { ok: true, steps: [], vars: {}, headless: opts.headless, modeSource: opts.modeSource };
  };
  const headed = await executeWorkflow(wf, { driver: fake, homeDir: ROOT, headless: false });
  assert.equal(headed.ok, true);
  assert.equal(calls[0].headless, false);
  assert.equal(calls[0].modeSource, 'override');
  assert.equal(headed.nodes[0].browser.headless, false);

  const prev = process.env[BROWSER_HEADLESS_ENV];
  process.env[BROWSER_HEADLESS_ENV] = '0';
  try {
    await executeWorkflow(wf, { driver: fake, homeDir: ROOT });
    assert.equal(calls[1].headless, false);
    assert.equal(calls[1].modeSource, 'env');
  } finally {
    if (prev === undefined) delete process.env[BROWSER_HEADLESS_ENV];
    else process.env[BROWSER_HEADLESS_ENV] = prev;
  }
});

test('service list 带服务端默认模式（env 生效时标 env 来源）', async () => {
  const prev = process.env[BROWSER_HEADLESS_ENV];
  try {
    delete process.env[BROWSER_HEADLESS_ENV];
    const auto = await dispatch('list', {});
    assert.equal(auto.defaultMode.headless, true);
    assert.equal(auto.defaultMode.source, 'default');
    assert.equal(auto.defaultMode.envVar, BROWSER_HEADLESS_ENV);
    assert.match(render(auto), /默认模式: 无头/);

    process.env[BROWSER_HEADLESS_ENV] = '0';
    const headed = await dispatch('list', {});
    assert.equal(headed.defaultMode.headless, false);
    assert.equal(headed.defaultMode.source, 'env');
    assert.match(render(headed), /有头/);
  } finally {
    if (prev === undefined) delete process.env[BROWSER_HEADLESS_ENV];
    else process.env[BROWSER_HEADLESS_ENV] = prev;
  }
});

// 真进程：启动开关与运行开关在 CLI 表面上真的接上了
const { execFile } = await import('node:child_process');
const { promisify } = await import('node:util');
const exec = promisify(execFile);
const CLI = join(ROOT, 'src', 'runtime', 'cli.ts');

async function cli(args, env = {}) {
  const { stdout } = await exec(
    process.execPath,
    ['--import', 'tsx', CLI, ...args],
    { cwd: ROOT, env: { ...process.env, ...env } },
  );
  return stdout;
}

test('CLI: browser dry --headed 让预演显示有头，来源 override', async () => {
  const out = await cli(['browser', 'dry', '--name', 'rivexport-convert', '--headed', '--json']);
  const data = JSON.parse(out);
  assert.equal(data.op, 'dry');
  assert.equal(data.nodes[0].browser.headless, false);
  assert.equal(data.nodes[0].browser.modeSource, 'override');

  const text = await cli(['browser', 'dry', '--name', 'rivexport-convert', '--headed']);
  assert.match(text, /有头（有界面）（override）/);
});

test('CLI: NX_NX_BROWSER_HEADLESS=0 让 dry 默认有头，--headless 可压回无头', async () => {
  const env = { [BROWSER_HEADLESS_ENV]: '0' };
  const byEnv = JSON.parse(await cli(['browser', 'dry', '--name', 'rivexport-convert', '--json'], env));
  assert.equal(byEnv.nodes[0].browser.headless, false);
  assert.equal(byEnv.nodes[0].browser.modeSource, 'env');

  const forced = JSON.parse(
    await cli(['browser', 'dry', '--name', 'rivexport-convert', '--headless', '--json'], env),
  );
  assert.equal(forced.nodes[0].browser.headless, true);
  assert.equal(forced.nodes[0].browser.modeSource, 'override');
});

test('CLI: --headed 与 --headless 同时给 → INVALID_INPUT，不开浏览器', async () => {
  await assert.rejects(
    exec(
      process.execPath,
      ['--import', 'tsx', CLI, 'browser', 'run', '--name', 'rivexport-convert', '--headed', '--headless', '--json'],
      { cwd: ROOT },
    ),
    (err) => {
      const payload = JSON.parse(err.stdout);
      assert.equal(payload.code, 'INVALID_INPUT');
      assert.match(payload.error, /二选一/);
      return true;
    },
  );
});

test('CLI: serve --help 里有有头/无头启动开关', async () => {
  const out = await cli(['help', 'serve']);
  assert.match(out, /--headed/);
  assert.match(out, /--headless/);
  assert.match(out, /NX_NX_BROWSER_HEADLESS/);
});

test('CLI: 显式 --headed=false 等价于「不要有头」→ 无头（false 不是「没给」）', async () => {
  const data = JSON.parse(
    await cli(['browser', 'dry', '--name', 'rivexport-convert', '--headed=false', '--json']),
  );
  assert.equal(data.nodes[0].browser.headless, true);
  assert.equal(data.nodes[0].browser.modeSource, 'override');
});

test('内置 rivexport-dispatch：上传 → 转换 → 等结果 → 下载 .riv 的完整链', () => {
  const { workflow, format } = loadWorkflow({ name: 'rivexport-dispatch' });
  assert.equal(format, 'yaml');
  assert.equal(workflow.nodes.length, 1);
  const cfg = parseBrowserConfig(workflow.nodes[0].config);
  assert.equal(cfg.session, '{{session}}');
  assert.deepEqual(
    cfg.steps.map((s) => s.action),
    ['open', 'wait', 'probe', 'fail', 'fill', 'click', 'wait', 'wait', 'upload', 'wait', 'wait', 'click', 'wait', 'download'],
  );
  const missingEmail = cfg.steps[3];
  assert.equal(missingEmail.action, 'fail');
  assert.match(missingEmail.when, /\{\{email\}\}/);
  assert.match(missingEmail.message, /RIVEXPORT_EMAIL/);
  // 队列列表异步渲染：上传前先等它加载完，避免上传回包与首刷相撞导致「转换」没提交。
  assert.equal(cfg.steps[7].waitForMs, 2000);
  // 「转换」也锁定本次任务行（第一行 + 文件名），不点历史行里的按钮。
  const convertWait = cfg.steps[9];
  assert.match(convertWait.selector, /\.row-wrap:first-child/);
  assert.match(convertWait.selector, /\.row__name\[title='\{\{revName\}\}'\]/);
  assert.match(convertWait.selector, /text-is\('转换'\)/);
  assert.equal(convertWait.timeout, 120000);
  const convertClick = cfg.steps[11];
  assert.equal(convertClick.selector, convertWait.selector);
  const waitDone = cfg.steps[12];
  assert.equal(waitDone.timeout, 600000);
  // 队列里有历史任务行：必须锁定「第一行 + 本次上传的文件名」，不能只匹配文本。
  // 用 title 属性做纯 CSS 匹配（Playwright 文本伪类放进 :has() 不生效）。
  assert.match(waitDone.selector, /\.row-wrap:first-child/);
  assert.match(waitDone.selector, /\.row__name\[title='\{\{revName\}\}'\]/);
  assert.match(waitDone.selector, /text-is\('下载'\)/);
  const dl = cfg.steps[13];
  assert.equal(dl.path, '{{rivFile}}');
  assert.equal(dl.expect, '{{rivName}}');
  assert.match(dl.selector, /\.row-wrap:first-child/);
  assert.match(dl.selector, /\.row__name\[title='\{\{revName\}\}'\]/);
  assert.match(dl.selector, /text-is\('下载'\)/);
  // 下载步骤与其它步骤走同一张 schema，不需要额外解析分支
  assert.equal(dl.timeout, 120000);
  // 内置数据不带邮箱
  assert.equal(workflow.vars.email, '$ENV:RIVEXPORT_EMAIL');
});

test('fail 步骤：未登录且邮箱为空时立即失败，消息可读且带 RIVEXPORT_EMAIL', async () => {
  const { workflow } = loadWorkflow({ name: 'rivexport-dispatch' });
  const steps = parseBrowserConfig(workflow.nodes[0].config).steps;
  const interpolated = interpolate(steps, { email: '', needsLogin: '1' });
  const fail = interpolated.find((s) => s.action === 'fail');
  assert.ok(fail);
  assert.match(fail.message, /RIVEXPORT_EMAIL/);
  // interpolate 已把 when 展开为字面条件；fail 早退只看插值后的条件本身。
  const failWhen = interpolate([fail.when], { email: '', needsLogin: '1' })[0];
  assert.equal(failWhen, "1 == 1 and  == ''");
  const { runBrowserSteps } = await import(new URL('../../src/core/browser/driver.ts', import.meta.url).href);
  const started = Date.now();
  const result = await runBrowserSteps([{ ...fail, when: failWhen }], { headless: true, channel: 'chrome', timeout: 30000 });
  assert.equal(result.ok, false);
  assert.equal(result.error, fail.message);
  assert.match(result.error, /RIVEXPORT_EMAIL/);
  assert.equal(result.steps.at(-1)?.action, 'fail');
  // 真站流程里 open/wait/probe 先跑（约 1.5s），fail 命中后立即终止而不是等 120s 节点超时。
  assert.ok(Date.now() - started < 10000, 'fail 诊断不应空等到节点超时');
});

test('evalWhen 支持 and 组合：两个条件都满足才执行', () => {
  assert.equal(evalWhen("1 == 1 and  == ''", {}), true);
  assert.equal(evalWhen("1 == 1 and x == ''", {}), false);
  assert.equal(evalWhen("0 == 1 and  == ''", {}), false);
});


test('session 也做 {{var}} 插值（不再把字面量 {{session}} 当目录名）', async () => {
  const wf = parseWorkflow({
    version: 1,
    name: 'sess',
    vars: { session: 'demo-sess' },
    nodes: [
      {
        id: 'n',
        type: 'browser',
        config: { session: '{{session}}', steps: [{ action: 'open', url: 'https://x' }] },
      },
    ],
  });
  assert.equal(previewWorkflow(wf).nodes[0].browser.session, 'demo-sess');
  let seen;
  const fake = async (_steps, opts) => {
    seen = opts;
    return { ok: true, steps: [], vars: {} };
  };
  const dir = mkdtempSync(join(tmpdir(), 'nxnx-sess-'));
  try {
    await executeWorkflow(wf, { driver: fake, homeDir: dir });
    assert.match(seen.sessionDir, /demo-sess$/);
    assert.doesNotMatch(seen.sessionDir, /\{\{/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
