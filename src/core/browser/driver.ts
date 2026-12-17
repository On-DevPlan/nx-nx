// Playwright 驱动：把 core/browser 的步骤动词翻译成真实的浏览器操作。
//
// 为什么单独一层：Playwright 只是**可选的运行依赖**（仓库里它是 devDependency，
// 生产环境未必装）。这里在 driver 内懒加载，core 的其余部分（schema / executor）
// 零依赖可单测；缺依赖时给出可操作的错误，而不是让整个 nx-nx 装载失败。
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { external } from '../errors/index.js';
import type { ModeSource } from './mode.js';
import type { BrowserStep } from './schema.js';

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
    };
  };
  screenshot(opts?: { path?: string }): Promise<unknown>;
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

  const reports: StepReport[] = [];
  const vars: Record<string, string> = {};
  let page: PageLike | undefined;
  try {
    page = await context.newPage();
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
      await page.screenshot({ path });
      return `截图 → ${path}`;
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
  }
}

function requireSelector(step: BrowserStep): asserts step is BrowserStep & { selector: string } {
  if (!step.selector) throw external(`${step.action} 步骤缺 selector`);
}

/** 步骤级 when 与节点级同语法；插值后判断非空/相等。 */
function evalStepWhen(step: BrowserStep, vars: Record<string, string>): boolean {
  if (!step.when) return true;
  const expr = step.when.trim().replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_m, k: string) => vars[k] ?? '');
  const m = expr.match(/^(.*?)\s*(==|!=)\s*(.*)$/);
  if (!m) return expr.length > 0 && expr !== 'false' && expr !== '0';
  const left = (m[1] ?? '').trim();
  const right = (m[3] ?? '').trim();
  return m[2] === '==' ? left === right : left !== right;
}
