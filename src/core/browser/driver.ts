// Playwright 驱动：把 core/browser 的步骤动词翻译成真实的浏览器操作。
//
// 为什么单独一层：Playwright 只是**可选的运行依赖**（仓库里它是 devDependency，
// 生产环境未必装）。这里在 driver 内懒加载，core 的其余部分（schema / executor）
// 零依赖可单测；缺依赖时给出可操作的错误，而不是让整个 nx-nx 装载失败。
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { external } from '../errors/index.js';
import type { ModeSource } from './mode.js';
import type { BrowserStep } from './schema.js';
import { evalWhen } from './schema.js';

export interface DriverOptions {
  sessionDir?: string;
  headless: boolean;
  /** headless 来自哪一层（override / env / workflow / default），随结果回传。 */
  modeSource?: ModeSource;
  channel: string;
  timeout: number;
}

export interface StepReport {
  action: string;
  label?: string;
  ok: boolean;
  detail?: string;
  durationMs: number;
}

export interface RunBrowserResult {
  ok: boolean;
  steps: StepReport[];
  sessionDir?: string;
  /** 实际使用的模式：面板据此显示「这次是开着窗口跑的」而不是靠猜。 */
  headless: boolean;
  modeSource?: ModeSource;
  vars: Record<string, string>;
  error?: string;
}

// 只认这几种前端形态；类型用结构约束避免过度 any。
interface PageLike {
  goto(url: string, opts?: { waitUntil?: string; timeout?: number }): Promise<unknown>;
  waitForSelector(sel: string, opts?: { state?: string; timeout?: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<unknown>;
  fill(sel: string, value: string, opts?: { timeout?: number }): Promise<unknown>;
  click(sel: string, opts?: { timeout?: number }): Promise<unknown>;
  selectOption(sel: string, value: string, opts?: { timeout?: number }): Promise<unknown>;
  setInputFiles(sel: string, files: string | string[], opts?: { timeout?: number }): Promise<unknown>;
  locator(sel: string): {
    count(): Promise<number>;
    first(): {
      textContent(opts?: { timeout?: number }): Promise<string | null>;
      click(opts?: { timeout?: number }): Promise<void>;
      screenshot?(opts?: { path?: string }): Promise<unknown>;
      isVisible?(): Promise<boolean>;
      isEnabled?(): Promise<boolean>;
    };
    // 多元素求值：paginate 用它算「翻页后内容是否真的变了」的指纹（可穿透 shadow DOM）。
    evaluateAll?<R>(fn: (els: unknown[]) => R, arg?: unknown): Promise<R>;
  };
  screenshot(opts?: { path?: string }): Promise<unknown>;
  evaluate<R>(fn: (arg: unknown) => R, arg?: unknown): Promise<R>;
  /** 页面侧字符串求值（穿透 shadow DOM 计算指纹；避开 esbuild 注入的 __name）。 */
  evaluateString?<R>(expr: string): Promise<R>;
  // download 步骤需要等真实下载事件；老版本 Playwright 没有就报可操作的错。
  waitForEvent?(name: string, opts?: { timeout?: number }): Promise<unknown>;
  accessibility?: { snapshot(opts?: unknown): Promise<unknown> };
  url(): string;
}

interface ContextLike {
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

interface BrowserModule {
  chromium: {
    launchPersistentContext(
      userDataDir: string,
      opts: Record<string, unknown>,
    ): Promise<ContextLike>;
  };
}

async function loadPlaywright(): Promise<BrowserModule> {
  for (const specifier of ['playwright', 'playwright-core']) {
    try {
      return (await import(specifier)) as BrowserModule;
    } catch {
      // 试下一个包名
    }
  }
  throw external(
    '未找到 playwright / playwright-core：请先 pnpm add -D playwright，' +
      '并用 channel=chrome 指向本机 Chrome（本模块不下载浏览器）。',
  );
}

/** 执行一串（已插值的）浏览器步骤；登录态由 sessionDir 持久化。 */
export async function runBrowserSteps(
  steps: BrowserStep[],
  opts: DriverOptions,
): Promise<RunBrowserResult> {
  const pw = await loadPlaywright();
  const sessionDir = opts.sessionDir
    ? isAbsolute(opts.sessionDir)
      ? opts.sessionDir
      : resolve(process.cwd(), opts.sessionDir)
    : undefined;
  if (sessionDir) mkdirSync(sessionDir, { recursive: true });

  // 未指定 session 时用系统临时目录，绝不把 Chrome profile 落进 cwd/仓库。
  const tempSession = sessionDir ? undefined : mkdtempSync(join(tmpdir(), 'nx-nx-browser-'));
  const profileDir = sessionDir ?? tempSession ?? '';

  const meta = { headless: opts.headless, modeSource: opts.modeSource };
  const context = await pw.chromium.launchPersistentContext(profileDir, {
    channel: opts.channel,
    headless: opts.headless,
    args: ['--no-sandbox'],
    timeout: opts.timeout,
  });
  // page.evaluate(fn, arg) 在本机 Playwright 上对函数序列化有兼容问题，
  // 这里挂一个纯页面侧字符串求值薄桥（只解可执行 JS，不引入外部依赖）。
  const pageBridge = (p: PageLike): PageLike =>
    Object.assign(Object.create(Object.getPrototypeOf(p) as object), p, {
      evaluateString: (expr: string) => p.evaluate((code: unknown) => eval(code as string), expr),
    });

  const reports: StepReport[] = [];
  const vars: Record<string, string> = {};
  let page: PageLike | undefined;
  try {
    page = pageBridge(await context.newPage());
    for (const step of steps) {
      const started = Date.now();
      if (!evalStepWhen(step, vars)) {
        reports.push({
          action: step.action,
          label: step.label,
          ok: true,
          detail: '(条件不满足，跳过)',
          durationMs: Date.now() - started,
        });
        continue;
      }
      const t = step.timeout ?? opts.timeout;
      try {
        const detail = await runStep(page, step, t, vars);
        reports.push({
          action: step.action,
          label: step.label,
          ok: true,
          detail,
          durationMs: Date.now() - started,
        });
      } catch (err) {
        const message = (err as Error)?.message ?? String(err);
        reports.push({
          action: step.action,
          label: step.label,
          ok: false,
          detail: message,
          durationMs: Date.now() - started,
        });
        return { ok: false, steps: reports, sessionDir, ...meta, vars, error: message };
      }
    }
    return { ok: true, steps: reports, sessionDir, ...meta, vars };
  } finally {
    await context.close();
    if (tempSession) rmSync(tempSession, { recursive: true, force: true });
  }
}

async function runStep(
  page: PageLike,
  step: BrowserStep,
  timeout: number,
  vars: Record<string, string>,
): Promise<string | undefined> {
  switch (step.action) {
    case 'open': {
      if (!step.url) throw external('open 步骤缺 url');
      await page.goto(step.url, { waitUntil: 'domcontentloaded', timeout });
      return `${page.url()}`;
    }
    case 'wait': {
      if (step.waitForMs !== undefined) {
        await page.waitForTimeout(step.waitForMs);
        return `等待 ${step.waitForMs}ms`;
      }
      if (!step.selector) throw external('wait 步骤缺 selector 或 waitForMs');
      await page.waitForSelector(step.selector, {
        state: step.waitFor ?? 'visible',
        timeout,
      });
      return `等待 ${step.selector}（${step.waitFor ?? 'visible'}）`;
    }
    case 'fill': {
      requireSelector(step);
      await page.fill(step.selector, step.value ?? '', { timeout });
      return `填写 ${step.selector}`;
    }
    case 'click': {
      requireSelector(step);
      await page.click(step.selector, { timeout });
      return `点击 ${step.selector}`;
    }
    case 'upload': {
      requireSelector(step);
      if (!step.files?.length) throw external('upload 步骤缺 files');
      await page.setInputFiles(step.selector, step.files, { timeout });
      return `上传 ${step.files.join(', ')}`;
    }
    case 'select': {
      requireSelector(step);
      await page.selectOption(step.selector, step.value ?? '', { timeout });
      return `选择 ${step.selector} = ${step.value}`;
    }
    case 'text': {
      requireSelector(step);
      const text = await page.locator(step.selector).first().textContent({ timeout });
      const value = text?.trim() ?? '';
      if (step.as) vars[step.as] = value;
      return `${step.selector} → ${step.as ?? 'text'}${step.as ? ` = ${value}` : ''}`;
    }
    case 'snapshot': {
      if (!page.accessibility) throw external('当前 Playwright 版本不支持 accessibility.snapshot');
      const snap = (await page.accessibility.snapshot()) as { role?: string; name?: string } | null;
      return snap ? `${snap.role ?? ''}: ${snap.name ?? ''}`.trim() : '(empty snapshot)';
    }
    case 'screenshot': {
      if (!step.path && !vars._screenshotPath) throw external('screenshot 步骤缺 path');
      const path = step.path ?? vars._screenshotPath;
      if (!path) throw external('screenshot 步骤缺 path');
      await shoot(page, step.selector, path);
      return `${step.selector ? `元素截图 ${step.selector}` : '截图'} → ${path}`;
    }
    case 'paginate': {
      requireSelector(step);
      const max = step.max ?? 200;
      const pathTemplate = step.path;
      const settleMs = step.settleMs ?? 0;
      let pages = 0;
      // 先截第 1 页，再循环点「下一页」并等内容变化后截下一页。
      for (let pageNo = 1; pageNo <= max; pageNo++) {
        if (pageNo > 1) {
          const next = page.locator(step.selector);
          if ((await next.count()) === 0) break;
          const first = next.first();
          if (first.isVisible && !(await first.isVisible())) break;
          if (first.isEnabled && !(await first.isEnabled())) break;
          const before = step.contentSelector ? await fingerprint(page, step.contentSelector) : '';
          await first.click({ timeout });
          if (step.contentSelector) {
            await waitForChange(page, step.contentSelector, before, timeout);
          } else {
            await page.waitForTimeout(Math.max(settleMs, 300));
          }
        }
        if (settleMs) await page.waitForTimeout(settleMs);
        if (pathTemplate) await shoot(page, step.screenshotSelector, formatPagePath(pathTemplate, pageNo));
        pages = pageNo;
      }
      if (step.as) vars[step.as] = String(pages);
      const shotNote = pathTemplate
        ? `，截图 ${pages} 张 → ${formatPagePath(pathTemplate, 1)}` +
          (pages > 1 ? ` … ${formatPagePath(pathTemplate, pages)}` : '')
        : '';
      return `共 ${pages} 页${shotNote}`;
    }
    case 'download': {
      requireSelector(step);
      if (!step.path && !vars._downloadPath) throw external('download 步骤缺 path');
      if (!page.waitForEvent) {
        throw external('当前 Playwright 版本不支持 waitForEvent，无法接收下载');
      }
      const target = step.path ?? vars._downloadPath;
      if (!target) throw external('download 步骤缺 path');
      // 先挂监听再点击：下载可能在 click 返回前就触发，晚挂会漏掉事件。
      const wait = page.waitForEvent('download', { timeout });
      await page.click(step.selector, { timeout });
      const dl = (await wait) as {
        saveAs(path: string): Promise<void>;
        cancel?(): Promise<void>;
        suggestedFilename?(): string;
      };
      const suggested = dl.suggestedFilename?.();
      // expect：站点用 suggestedFilename 表明「这是哪个产物」。队列里常有旧任务行，
      // 一旦点错行，下载事件照样会成功，只是内容是别人的 —— 这里在落盘前拦下，
      // 并清掉目标路径，免得把上一次的旧产物留在原位冒充本次结果。
      if (step.expect && suggested && basename(suggested).toLowerCase() !== basename(step.expect).toLowerCase()) {
        await dl.cancel?.();
        rmSync(target, { force: true });
        throw external(
          `download 产物名不符：期望 ${basename(step.expect)}，站点给出 ${basename(suggested)}` +
            `（可能点到了队列里的旧任务行：确认 selector 锁定了本次上传的那一行）`,
        );
      }
      await dl.saveAs(target);
      return `下载 → ${target}${suggested ? `（${suggested}）` : ''}`;
    }
    case 'probe': {
      requireSelector(step);
      const count = await page.locator(step.selector).count();
      const found = count > 0;
      if (step.as) vars[step.as] = found ? '1' : '0';
      return `${step.selector} → ${found ? '存在' : '不存在'}${step.as ? ` (${step.as}=${found ? '1' : '0'})` : ''}`;
    }
    case 'fail': {
      // 步骤级 when 已由 evalStepWhen 判定；命中就把消息作为可读错误终止流程。
      throw external(step.message ?? 'fail 步骤未提供 message');
    }
  }
}

function requireSelector(step: BrowserStep): asserts step is BrowserStep & { selector: string } {
  if (!step.selector) throw external(`${step.action} 步骤缺 selector`);
}

/** 截图：有 selector 时截该元素（如整个评论楼），否则截整页；目录不存在自动创建。 */
async function shoot(page: PageLike, selector: string | undefined, path: string): Promise<void> {
  mkdirSync(dirname(path), { recursive: true });
  if (selector) {
    const loc = page.locator(selector).first();
    if (!loc.screenshot) throw external('当前 Playwright 版本不支持元素截图（locator.screenshot）');
    await loc.screenshot({ path });
    return;
  }
  await page.screenshot({ path });
}

/** paginate 的路径模板：{{page}} → 两位补零（01、02…），{{pageNum}} → 不补零。 */
function formatPagePath(template: string, pageNo: number): string {
  return template
    .replace(/\{\{\s*page\s*\}\}/g, String(pageNo).padStart(2, '0'))
    .replace(/\{\{\s*pageNum\s*\}\}/g, String(pageNo));
}

/**
 * 取一段 CSS 选择器命中元素的文本指纹（递归穿透 open shadow DOM）——
 * 翻页是否真的换页靠它判断，而不是固定 sleep 或假设页面结构。
 *
 * 走 page.evaluateString：Playwright 的 CSS 选择器本身能穿透 open shadow root，
 * 但 document.querySelectorAll 不会；这里按空格分段逐层展开 shadowRoot。
 */
async function fingerprint(page: PageLike, selector: string): Promise<string> {
  const expr = `(function(){
    var sel = ${JSON.stringify(selector)};
    function textOf(root) {
      var out = '';
      function walk(node) {
        if (node.nodeType === 3) { out += node.textContent || ''; return; }
        if (node.nodeType !== 1) return;
        var tag = (node.tagName || '').toUpperCase();
        if (tag === 'STYLE' || tag === 'SCRIPT') return;
        if (node.shadowRoot) {
          for (var i = 0; i < node.shadowRoot.childNodes.length; i++) walk(node.shadowRoot.childNodes[i]);
        }
        for (var j = 0; j < node.childNodes.length; j++) walk(node.childNodes[j]);
      }
      walk(root);
      return out.replace(/\\s+/g, ' ').trim();
    }
    // B 站的回复列表挂在 bili-comment-replies-renderer 的 shadowRoot 下；
    // 该组件本身没有 shadowRoot（它落在子元素上），逐层展开时要把子元素的 shadowRoot 一并纳入。
    function expand(el, next) {
      next.push({ node: el, scope: el.shadowRoot || el });
      if (el.shadowRoot) next.push({ node: el.shadowRoot, scope: el.shadowRoot });
      var hosts = el.shadowRoot ? el.shadowRoot.children : el.children;
      for (var ci = 0; ci < hosts.length; ci++) {
        var child = hosts[ci];
        if (child.shadowRoot) next.push({ node: child.shadowRoot, scope: child.shadowRoot });
      }
      if (el.tagName === 'BILI-COMMENT-THREAD-RENDERER') {
        var rr = el.querySelector('bili-comment-replies-renderer');
        if (rr && rr.shadowRoot) {
          next.push({ node: rr.shadowRoot, scope: rr.shadowRoot });
          for (var ri = 0; ri < rr.shadowRoot.children.length; ri++) {
            var rc = rr.shadowRoot.children[ri];
            next.push({ node: rc, scope: rc.shadowRoot || rc });
          }
        }
      }
    }
    var frontier = [{ node: document, scope: document }];
    var segs = sel.split(' ');
    for (var si = 0; si < segs.length; si++) {
      var seg = segs[si];
      var tag = seg.split('#')[0].split(':')[0].toLowerCase();
      var id = seg.indexOf('#') >= 0 ? seg.slice(seg.indexOf('#') + 1).split(':')[0] : '';
      var firstOfType = seg.indexOf(':first-of-type') >= 0;
      var next = [];
      for (var fi = 0; fi < frontier.length; fi++) {
        var scope = frontier[fi].scope;
        var els = scope.querySelectorAll('*');
        for (var ei = 0; ei < els.length; ei++) {
          var el = els[ei];
          if (tag && el.tagName.toLowerCase() !== tag) continue;
          if (id && el.id !== id) continue;
          if (firstOfType) {
            var sibs = el.parentNode ? Array.prototype.slice.call(el.parentNode.children)
              .filter(function(x){ return x.tagName === el.tagName; }) : [el];
            if (sibs[0] !== el) continue;
          }
          expand(el, next);
        }
      }
      frontier = next;
    }
    return frontier.map(function(f){ return textOf(f.node); }).join('\\u0001');
  })()`;
  if (page.evaluateString) return page.evaluateString<string>(expr);
  return page.evaluate<string>((code: unknown) => eval(code as string), expr);
}

async function waitForChange(
  page: PageLike,
  selector: string,
  before: string,
  timeout: number,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const now = await fingerprint(page, selector);
    if (now !== before) return;
    await page.waitForTimeout(150);
  }
  throw external(`paginate 等待翻页内容变化超时（${selector}）`);
}

/** 步骤级 when：先把未定义变量替换成空串（保持原语义），再用节点级同一套条件解析。 */
function evalStepWhen(step: BrowserStep, vars: Record<string, string>): boolean {
  if (!step.when) return true;
  const resolved = step.when.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, k: string) => vars[k] ?? '');
  return evalWhen(resolved, vars);
}
