import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

const { parseWorkflow, interpolate, parseBrowserConfig } = await import(
  new URL('../../src/core/browser/schema.ts', import.meta.url).href
);
const { loadWorkflow } = await import(
  new URL('../../src/core/browser/workflows.ts', import.meta.url).href
);
const { parseBilibiliCommentUrl, defaultBilibiliOutDir } = await import(
  new URL('../../src/core/browser/bilibili.ts', import.meta.url).href
);
const { dispatch, render } = await import(
  new URL('../../src/modules/browser/service.ts', import.meta.url).href
);

const pw = await import('playwright').then(() => true).catch(() => false);

test('B 站评论分享链接解析：归一 comment_root_id / #reply，拒绝非 B 站与无楼 id', () => {
  const raw = 'https://www.bilibili.com/video/BV1CJUVz2EVj?comment_on=1&comment_root_id=327530264672&share_tag=s_i#reply327530264672';
  const t = parseBilibiliCommentUrl(raw);
  assert.equal(t.rootId, '327530264672');
  assert.equal(t.videoId, 'BV1CJUVz2EVj');
  assert.equal(new URL(t.url).searchParams.get('comment_on'), '1');
  assert.equal(new URL(t.url).searchParams.get('comment_root_id'), '327530264672');
  assert.equal(new URL(t.url).hash, '#reply327530264672');

  const byHash = parseBilibiliCommentUrl('https://m.bilibili.com/video/BV1CJUVz2EVj#reply327530264672');
  assert.equal(byHash.rootId, '327530264672');
  assert.equal(new URL(byHash.url).searchParams.get('comment_root_id'), '327530264672');
  assert.equal(defaultBilibiliOutDir('327530264672'), join('output', 'bilibili-327530264672'));

  assert.throws(() => parseBilibiliCommentUrl('https://example.com/video/BV1#reply123'), /不是 B 站链接/);
  assert.throws(() => parseBilibiliCommentUrl('https://www.bilibili.com/video/BV1CJUVz2EVj'), /缺少评论楼 id/);
  assert.throws(() => parseBilibiliCommentUrl('not a url'), /不是合法的 URL/);
});

test('内置 bilibili-comments / bilibili-login 是 YAML 且结构合法', () => {
  const comments = loadWorkflow({ name: 'bilibili-comments' });
  assert.equal(comments.format, 'yaml');
  assert.equal(comments.workflow.nodes.length, 1);
  const cfg = parseBrowserConfig(comments.workflow.nodes[0].config);
  assert.equal(cfg.session, '{{session}}');
  const actions = cfg.steps.map((s) => s.action);
  assert.deepEqual(
    actions,
    ['open', 'wait', 'wait', 'probe', 'wait', 'fail', 'wait', 'wait', 'probe', 'click', 'wait', 'screenshot', 'paginate'],
  );
  const paginate = cfg.steps.at(-1);
  assert.equal(paginate.path, '{{out}}/thread-page-{{page}}.png');
  assert.equal(paginate.as, 'pages');
  assert.match(paginate.selector, /bili-comment-replies-renderer #pagination-body/);
  assert.match(paginate.contentSelector, /bili-comment-reply-renderer/);
  assert.match(paginate.screenshotSelector, /bili-comment-thread-renderer:first-of-type/);

  const login = loadWorkflow({ name: 'bilibili-login' });
  assert.equal(login.format, 'yaml');
  assert.equal(parseBrowserConfig(login.workflow.nodes[0].config).headless, false);
  assert.equal(login.workflow.vars.session, 'bilibili');
});

test('service comments / login：解析链接、注入 waitLogin、按模式持久化会话', async () => {
  const list = await dispatch('list', {});
  assert.ok(list.items.some((w) => w.name === 'bilibili-comments'));
  assert.ok(list.items.some((w) => w.name === 'bilibili-login'));

  // 不触网：只测 dry/validate 与错误分支；真正 comments 执行由端到端夹具覆盖。
  const dry = await dispatch('dry', { name: 'bilibili-comments', set: ['url=https://x'] });
  assert.equal(dry.op, 'dry');
  assert.equal(dry.nodes[0].steps[0].url, 'https://x');
  const validate = await dispatch('validate', { name: 'bilibili-login' });
  assert.equal(validate.ok, true);
  assert.match(render(validate), /结构合法/);
  assert.rejects(() => dispatch('comments', {}), /需要 B 站评论分享链接/);
  assert.rejects(() => dispatch('comments', { url: 'https://example.com/#reply123' }), /不是 B 站链接/);
});

// ---- 真 Playwright 驱动的本地夹具：仿 B 站 open shadow DOM + 分页 ----
function mockBiliPage(loggedIn = true) {
  const html = `<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8"><title>评论楼夹具</title>
<style>body{font-family:sans-serif} bili-text-button{border:1px solid #06f;padding:4px 8px;margin:0 4px;cursor:pointer}</style></head>
<body><h1>视频标题</h1><bili-comments></bili-comments><script>
const loggedIn = ${loggedIn ? 'true' : 'false'};
const pages = [['回复 A1', '回复 A2'], ['回复 B1', '回复 B2'], ['回复 C1', '回复 C2']];
let idx = 0;
const host = document.querySelector('bili-comments');
const sr = host.attachShadow({mode:'open'});
function render() {
  const mask = loggedIn ? '' : '<div id="limit-mask">登录后查看 197 条评论</div>';
  let footer;
  if (idx === -1) footer = '<div id="view-more"><span>共6条回复，</span><bili-text-button>点击查看</bili-text-button></div>';
  else {
    const items = pages[idx].map(t => '<bili-comment-reply-renderer><div>' + t + '</div></bili-comment-reply-renderer>').join('');
    const next = idx < pages.length - 1 ? '<bili-text-button id="next">下一页</bili-text-button>' : '';
    const prev = idx > 0 ? '<bili-text-button id="prev">上一页</bili-text-button>' : '';
    footer = items + '<div id="pagination"><div id="pagination-body">' + prev + next + '</div></div>';
  }
  sr.innerHTML = '<div id="feed"><bili-comment-thread-renderer><bili-comment-renderer id="comment">根评论</bili-comment-renderer><div id="replies"><bili-comment-replies-renderer></bili-comment-replies-renderer></div></bili-comment-thread-renderer></div>' + mask;
  const rr = sr.querySelector('bili-comment-replies-renderer');
  const rsr = rr.attachShadow({mode:'open'});
  rsr.innerHTML = '<div id="expander-footer">' + footer + '</div>';
  rsr.querySelector('#view-more bili-text-button')?.addEventListener('click', () => { idx = 0; render(); });
  rsr.querySelector('#next')?.addEventListener('click', () => { idx += 1; render(); });
  rsr.querySelector('#prev')?.addEventListener('click', () => { idx -= 1; render(); });
}
idx = loggedIn ? -1 : 0;
render();
</script></body></html>`;
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  return {
    async start() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${server.address().port}/`;
    },
    async stop() {
      await new Promise((r) => server.close(r));
    },
  };
}

test('真 Playwright driver：展开折叠回复 → 逐页翻页 → 每页截整个评论楼', { skip: !pw }, async () => {
  const mock = mockBiliPage(true);
  const url = await mock.start();
  const out = mkdtempSync(join(tmpdir(), 'nxnx-bili-capture-'));
  try {
    const { workflow } = loadWorkflow({ name: 'bilibili-comments' });
    const raw = parseBrowserConfig(workflow.nodes[0].config);
    const steps = interpolate(raw.steps, { url, out, session: 'test', waitLogin: '' });
    const { runBrowserSteps } = await import(new URL('../../src/core/browser/driver.ts', import.meta.url).href);
    const r = await runBrowserSteps(steps, { headless: true, channel: 'chrome', timeout: 30000 });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.vars.pages, '3');
    assert.match(r.steps.at(-1).detail, /共 3 页，截图 3 张/);
    assert.match(r.steps.at(-1).detail, /thread-page-01\.png/);
    assert.match(r.steps.at(-1).detail, /thread-page-03\.png/);
    assert.deepEqual(readdirSync(out).sort(), [
      'context-full.png', 'thread-page-01.png', 'thread-page-02.png', 'thread-page-03.png',
    ]);
    assert.ok(existsSync(join(out, 'thread-page-02.png')));
  } finally {
    await mock.stop();
    rmSync(out, { recursive: true, force: true });
  }
});

test('真 Playwright driver：未登录遮罩存在时无头快速失败并提示 browser login', { skip: !pw }, async () => {
  const mock = mockBiliPage(false);
  const url = await mock.start();
  try {
    const { workflow } = loadWorkflow({ name: 'bilibili-comments' });
    const raw = parseBrowserConfig(workflow.nodes[0].config);
    const steps = interpolate(raw.steps, { url, out: mkdtempSync(join(tmpdir(), 'nxnx-bili-fail-')), session: 'test', waitLogin: '' });
    const { runBrowserSteps } = await import(new URL('../../src/core/browser/driver.ts', import.meta.url).href);
    const r = await runBrowserSteps(steps, { headless: true, channel: 'chrome', timeout: 30000 });
    assert.equal(r.ok, false);
    assert.match(r.error, /browser login/);
    assert.equal(r.steps.find((s) => s.action === 'fail')?.ok, false);
  } finally {
    await mock.stop();
  }
});

test('paginate schema：max / settleMs / screenshotSelector / as 均通过 zod 校验', () => {
  const wf = parseWorkflow({
    name: 'p',
    steps: [{
      action: 'paginate',
      selector: 'button.next',
      contentSelector: '.reply',
      screenshotSelector: '.thread',
      path: 'out/page-{{page}}.png',
      max: 12,
      settleMs: 100,
      as: 'pages',
    }],
  });
  const step = parseBrowserConfig(wf.nodes[0].config).steps[0];
  assert.equal(step.max, 12);
  assert.equal(step.settleMs, 100);
  assert.equal(step.as, 'pages');
  assert.equal(interpolate(step.path, {}), 'out/page-{{page}}.png');
});
