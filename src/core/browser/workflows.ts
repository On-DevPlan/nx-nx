// Workflow 定义的读取：随包分发的 assets/browser/workflows/<name>.json，
// 或运行期任意 --file 指向的 JSON。只做定位 / 读取 / 校验，不执行。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { badInput, notFound } from '../errors/index.js';
import { parseWorkflow, type Workflow } from './schema.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** 内置 workflow 目录（源码与 dist 布局到仓库根都是三层）。 */
export function workflowsDir(): string {
  const candidates = [
    join(HERE, '..', '..', '..', 'assets', 'browser', 'workflows'),
    join(process.cwd(), 'assets', 'browser', 'workflows'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0] ?? join(process.cwd(), 'assets', 'browser', 'workflows');
}

function safeName(name: unknown): string {
  if (!name || typeof name !== 'string' || /[\\/]|^\.\./.test(name)) {
    throw badInput('workflow 名称非法（应为不含路径分隔符的名字）');
  }
  return name;
}

/** 列出内置 workflows（名字 = 文件名去掉 .json）。 */
export function listWorkflows(): { name: string; path: string }[] {
  const dir = workflowsDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ name: f.replace(/\.json$/, ''), path: join(dir, f) }));
}

/** 按名字取内置 workflow 的路径。 */
export function workflowPath(name: unknown): string {
  const p = join(workflowsDir(), safeName(name) + '.json');
  if (!existsSync(p)) throw notFound(`workflow 不存在: ${safeName(name)}`);
  return p;
}

/** 读取并校验一份 workflow：name 走内置目录，file 走显式路径（file 优先）。 */
export function loadWorkflow(opts: { name?: string; file?: string }): { workflow: Workflow; path: string } {
  let path: string;
  if (opts.file) {
    path = isAbsolute(opts.file) ? opts.file : resolve(process.cwd(), opts.file);
    if (!existsSync(path)) throw notFound(`workflow 文件不存在: ${opts.file}`);
  } else if (opts.name) {
    path = workflowPath(opts.name);
  } else {
    throw badInput('需要 --name 或 --file 指定 workflow');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw badInput(`workflow JSON 解析失败: ${path}（${(err as Error).message}）`);
  }
  return { workflow: parseWorkflow(parsed), path };
}
