// browser 模块的 service 门面：action 只调这里，core/browser 做实际工作。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { badInput } from '../../core/errors/index.js';
import { matchesQuery, paginate } from '../../core/paging.js';
import {
  executeWorkflow,
  parseSet,
  previewWorkflow,
  type ExecutionResult,
  type PreviewResult,
} from '../../core/browser/executor.js';
import {
  defaultBilibiliOutDir,
  parseBilibiliCommentUrl,
  type BilibiliCommentTarget,
} from '../../core/browser/bilibili.js';
import {
  listWorkflows,
  loadWorkflow,
  type WorkflowFormat,
} from '../../core/browser/workflows.js';
import { parseBrowserConfig, type BrowserStep, type Workflow } from '../../core/browser/schema.js';
import {
  BROWSER_HEADLESS_ENV,
  modeLabel,
  resolveBrowserMode,
  type ModeSource,
} from '../../core/browser/mode.js';

interface Ref {
  name?: string;
  file?: string;
  set?: string[];
  /** 显式模式覆盖（--headed / --headless / 面板选择）；undefined = 交给 env / 流程。 */
  headless?: boolean;
  /** comments / login 的 B 站链接（位置参数或 --url）。 */
  url?: string;
  /** comments 的截图输出目录；缺省 output/bilibili-<rootId>。 */
  out?: string;
  /** 浏览器持久化会话名；缺省 bilibili（登录态就存在这个目录里）。 */
  session?: string;
  /** list：关键字过滤（名字 / 描述） */
  q?: string;
  /** list：上一页返回的 nextCursor */
  cursor?: string;
  /** list：每页条数（缺省 = 全部，兼容 CLI） */
  limit?: number;
}

export interface ModeInfo {
  headless: boolean;
  source: ModeSource;
  envVar: string;
}

export interface WorkflowSummary {
  name: string;
  path: string;
  format: WorkflowFormat;
  description: string;
  nodeCount: number;
  stepCount: number;
  error?: string;
}

export type DispatchResult =
  | {
      op: 'list';
      ok: true;
      items: WorkflowSummary[];
      total: number;
      nextCursor?: string;
      /** 服务端默认模式（env 决定；面板拿它来标「跟随默认」跟的是什么）。 */
      defaultMode: ModeInfo;
    }
  | {
      op: 'show';
      ok: true;
      name: string;
      path: string;
      format: WorkflowFormat;
      text: string;
      workflow: Workflow;
    }
  | {
      op: 'validate';
      ok: boolean;
      name: string;
      nodeCount: number;
      stepCount: number;
      format?: WorkflowFormat;
      error?: string;
    }
  | ({ op: 'dry'; format: WorkflowFormat } & PreviewResult)
  | ({ op: 'run' } & ExecutionResult)
  | ({ op: 'login' } & ExecutionResult & { session: string; sessionDir?: string })
  | ({ op: 'comments' } & ExecutionResult & {
        out: string;
        rootId: string;
        videoId?: string;
        manifestPath?: string;
        screenshots: string[];
      });

function countSteps(workflow: Workflow): number {
  let total = 0;
  for (const n of workflow.nodes) {
    if (n.type !== 'browser') continue;
    try {
      total += parseBrowserConfig(n.config).steps.length;
    } catch {
      // 配置不合法的节点由 validate 报错；这里能数几步数几步
    }
  }
  return total;
}

function summarize(item: { name: string; path: string; format: WorkflowFormat }): WorkflowSummary {
  try {
    const { workflow } = loadWorkflow({ name: item.name });
    return {
      ...item,
      description: workflow.description ?? '',
      nodeCount: workflow.nodes.length,
      stepCount: countSteps(workflow),
    };
  } catch (err) {
    return {
      ...item,
      description: '',
      nodeCount: 0,
      stepCount: 0,
      error: (err as Error).message,
    };
  }
}

export async function dispatch(op: string | undefined, ref: Ref): Promise<DispatchResult> {
  switch (op ?? 'run') {
    case 'list': {
      // 只解析 env / 内置默认：这是「没显式选时服务端会怎么跑」，不含具体流程的选择。
      const mode = resolveBrowserMode();
      const all = listWorkflows().map(summarize).filter((w) => matchesQuery(ref.q, w.name, w.description));
      const page = paginate(all, { q: ref.q, cursor: ref.cursor, limit: ref.limit });
      return {
        op: 'list',
        ok: true,
        items: page.items,
        total: page.total,
        nextCursor: page.nextCursor,
        defaultMode: { headless: mode.headless, source: mode.source, envVar: BROWSER_HEADLESS_ENV },
      };
    }
    case 'show': {
      const { workflow, path, format, text } = loadWorkflow(ref);
      return { op: 'show', ok: true, name: workflow.name, path, format, text, workflow };
    }
    case 'validate': {
      try {
        const { workflow, format } = loadWorkflow(ref);
        return {
          op: 'validate',
          ok: true,
          name: workflow.name,
          nodeCount: workflow.nodes.length,
          stepCount: countSteps(workflow),
          format,
        };
      } catch (err) {
        return {
          op: 'validate',
          ok: false,
          name: ref.name ?? ref.file ?? '(unknown)',
          nodeCount: 0,
          stepCount: 0,
          error: (err as Error).message,
        };
      }
    }
    case 'dry': {
      const { workflow, format } = loadWorkflow(ref);
      return {
        op: 'dry',
        format,
        ...previewWorkflow(workflow, { set: parseSet(ref.set), headless: ref.headless }),
      };
    }
    case 'run': {
      const { workflow } = loadWorkflow(ref);
      return {
        op: 'run',
        ...(await executeWorkflow(workflow, { set: parseSet(ref.set), headless: ref.headless })),
      };
    }
    case 'login': {
      const url = ref.url?.trim() || 'https://www.bilibili.com/';
      const session = ref.session?.trim() || 'bilibili';
      const { workflow } = loadWorkflow({ name: 'bilibili-login' });
      const result = await executeWorkflow(workflow, { set: { url, session }, headless: false });
      return {
        op: 'login',
        ...result,
        session,
        sessionDir: result.nodes[0]?.browser?.sessionDir,
      };
    }
    case 'comments': {
      if (!ref.url?.trim()) {
        throw badInput('browser comments 需要 B 站评论分享链接：nx-nx browser comments <url>');
      }
      const target = parseBilibiliCommentUrl(ref.url);
      const session = ref.session?.trim() || 'bilibili';
      const out = ref.out?.trim() || defaultBilibiliOutDir(target.rootId);
      // 有头模式（--headed 或 env 指定）未登录时等用户扫码；无头模式快速失败。
      const mode = resolveBrowserMode({ override: ref.headless, workflow: true });
      const set = {
        url: target.url,
        out,
        session,
        waitLogin: mode.headless ? '' : '1',
      };
      const { workflow } = loadWorkflow({ name: 'bilibili-comments' });
      const result = await executeWorkflow(workflow, { set, headless: ref.headless });
      const pages = Number(result.vars.pages ?? 0);
      const manifest = result.ok
        ? writeCommentsManifest(out, target, session, pages)
        : { manifestPath: undefined, screenshots: [] };
      return {
        op: 'comments',
        ...result,
        out,
        rootId: target.rootId,
        videoId: target.videoId,
        ...manifest,
      };
    }
    default:
      throw badInput(
        `未知 browser 子操作: ${op}（可用：list | show | validate | dry | run | login | comments）`,
      );
  }
}

/** 成功后把证据清单写到输出目录：URL / rootId / 采集时间 / 页数 / 实际落盘的截图。 */
function writeCommentsManifest(
  out: string,
  target: BilibiliCommentTarget,
  session: string,
  pages: number,
): { manifestPath: string; screenshots: string[] } {
  const outAbs = resolve(process.cwd(), out);
  mkdirSync(outAbs, { recursive: true });
  const expected = ['context-full.png'];
  for (let i = 1; i <= pages; i++) expected.push(`thread-page-${String(i).padStart(2, '0')}.png`);
  const screenshots = expected.filter((f) => existsSync(join(outAbs, f)));
  const manifestPath = join(outAbs, 'manifest.json');
  const manifest = {
    kind: 'bilibili-comment-thread-evidence',
    capturedAt: new Date().toISOString(),
    url: target.url,
    rootId: target.rootId,
    videoId: target.videoId,
    session,
    pages,
    screenshots,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { manifestPath, screenshots };
}

/** 步骤的一行摘要（CLI dry 输出用）。 */
function stepSummary(s: BrowserStep): string {
  const bits: string[] = [];
  if (s.url) bits.push(s.url);
  if (s.selector) bits.push(s.selector);
  if (s.value !== undefined) bits.push(`= ${s.value}`);
  if (s.files?.length) bits.push(s.files.join(', '));
  if (s.waitForMs !== undefined) bits.push(`${s.waitForMs}ms`);
  if (s.waitFor) bits.push(`wait ${s.waitFor}`);
  if (s.as) bits.push(`→ ${s.as}`);
  if (s.when) bits.push(`当 ${s.when}`);
  return bits.join(' · ');
}

/** CLI 文本渲染：一步一行，失败的步骤带详情。 */
export function render(r: DispatchResult): string {
  switch (r.op) {
    case 'list': {
      const modeLine =
        `默认模式: ${modeLabel(r.defaultMode.headless)}` +
        (r.defaultMode.source === 'env' ? `  （来自 ${r.defaultMode.envVar}）` : '  （未设置 env，内置默认）');
      if (!r.items.length) return `（暂无内置 workflow）\n${modeLine}`;
      return [
        ...r.items.map((w) => {
          const head = `  ${w.name.padEnd(24)} [${w.format}] ${w.nodeCount} 节点 / ${w.stepCount} 步`;
          if (w.error) return `${head}  ✘ ${w.error}`;
          return w.description ? `${head}  — ${w.description}` : head;
        }),
        modeLine,
      ].join('\n');
    }
    case 'show':
      return r.text;
    case 'validate':
      return r.ok
        ? `✔ ${r.name}: ${r.nodeCount} 个节点 / ${r.stepCount} 步${r.format ? `（${r.format}）` : ''}，结构合法`
        : `✘ ${r.name}: ${r.error ?? '结构非法'}`;
    case 'dry': {
      const lines = [`✔ 预览 ${r.workflow}${r.format ? `（${r.format}）` : ''}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : '—';
        const mode = n.browser ? `  · ${modeLabel(n.browser.headless)}（${n.browser.modeSource}）` : '';
        lines.push(`  ${mark} ${n.id} (${n.type})${n.when ? `  当 ${n.when}` : ''}${mode}`);
        if (n.set) {
          for (const [k, v] of Object.entries(n.set)) lines.push(`      ${k} = ${v}`);
        }
        for (const [i, step] of (n.steps ?? []).entries()) {
          const summary = stepSummary(step);
          lines.push(
            `      ${i + 1}. ${step.action}${step.label ? ` 「${step.label}」` : ''}` +
              (summary ? ` — ${summary}` : ''),
          );
        }
      }
      return lines.join('\n');
    }
    case 'run': {
      const lines = [`${r.ok ? '✔' : '✘'} 工作流 ${r.workflow}:`];
      for (const n of r.nodes) {
        const mark = n.status === 'ok' ? '✔' : n.status === 'skipped' ? '—' : '✘';
        const mode = n.browser ? `  · ${modeLabel(n.browser.headless)}（${n.browser.modeSource}）` : '';
        lines.push(`  ${mark} ${n.id} (${n.type})${mode}`);
        for (const s of n.browser?.steps ?? []) {
          lines.push(
            `      ${s.ok ? '✔' : '✘'} ${s.label ?? s.action}${s.detail ? ` — ${s.detail}` : ''}`,
          );
        }
        if (n.detail) lines.push(`      ${n.detail}`);
      }
      return lines.join('\n');
    }
    case 'login':
      return [
        `${r.ok ? '✔' : '✘'} B 站登录（会话 ${r.session}）:`,
        ...render((() => {
          const { op: _op, session: _session, sessionDir: _sessionDir, ...rest } = r;
          return { op: 'run' as const, ...rest };
        })()).split('\n').slice(1),
        ...(r.sessionDir ? [`  会话目录: ${r.sessionDir}`] : []),
      ].join('\n');
    case 'comments': {
      const margin = [
        `评论楼 rootId: ${r.rootId}${r.videoId ? ` · 视频 ${r.videoId}` : ''}`,
        `证据目录: ${r.out}`,
      ];
      if (r.ok) {
        margin.push(
          `共采集 ${r.vars.pages ?? 0} 页 / ${r.screenshots.length} 张截图`,
          `清单: ${r.manifestPath ?? ''}`,
        );
      }
      return [
        `${r.ok ? '✔' : '✘'} B 站评论楼留证:`,
        ...margin.map((m) => `  ${m}`),
        ...render((() => {
          const { op: _op, out: _out, rootId: _rootId, videoId: _videoId, manifestPath: _manifestPath, screenshots: _screenshots, ...rest } = r;
          return { op: 'run' as const, ...rest };
        })()).split('\n').slice(1),
      ].join('\n');
    }
  }
}
