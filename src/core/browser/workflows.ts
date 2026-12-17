// Workflow 定义的读取：随包分发的 assets/browser/workflows/<name>.{yaml,yml,json}，
// 或运行期任意 --file 指向的 JSON / YAML。只做定位 / 读取 / 解析 / 校验，不执行。
//
// YAML 是同一份 Workflow 契约的第二种序列化（不是第二套模型）：
// 解析成对象后交给同一个 parseWorkflow() 校验，执行器完全不知道文件格式。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { badInput, conflict, notFound } from '../errors/index.js';
import { parseWorkflow, type Workflow } from './schema.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export type WorkflowFormat = 'json' | 'yaml';

/** 内置 workflow 目录（源码与 dist 布局到仓库根都是三层）。 */
export function workflowsDir(): string {
  const candidates = [
    join(HERE, '..', '..', '..', 'assets', 'browser', 'workflows'),
    join(process.cwd(), 'assets', 'browser', 'workflows'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0] ?? join(process.cwd(), 'assets', 'browser', 'workflows');
}

export function formatOf(path: string): WorkflowFormat {
  return extname(path).toLowerCase() === '.json' ? 'json' : 'yaml';
}

function safeName(name: unknown): string {
  if (!name || typeof name !== 'string' || /[\\/]|^\.\./.test(name)) {
    throw badInput('workflow 名称非法（应为不含路径分隔符的名字）');
  }
  return name;
}

/** 列表去重后按名字排序；同名多格式文件是配置错误，直接报出来而不是静默挑一个。 */
export function listWorkflows(): { name: string; path: string; format: WorkflowFormat }[] {
  const dir = workflowsDir();
  if (!existsSync(dir)) return [];
  const byName = new Map<string, string[]>();
  for (const f of readdirSync(dir).filter((f) => /\.(ya?ml|json)$/i.test(f))) {
    const base = f.replace(/\.(ya?ml|json)$/i, '');
    byName.set(base, [...(byName.get(base) ?? []), join(dir, f)]);
  }
  const out: { name: string; path: string; format: WorkflowFormat }[] = [];
  for (const name of [...byName.keys()].sort()) {
    const hits = byName.get(name) ?? [];
    if (hits.length > 1) {
      throw conflict(`内置 workflow 同名冲突: ${name}（${hits.join(', ')}），请只保留一个`);
    }
    const path = hits[0]!;
    out.push({ name, path, format: formatOf(path) });
  }
  return out;
}

/** 按名字解析内置 workflow 路径：可带或不带扩展名（.yaml / .yml / .json）。 */
export function workflowPath(name: unknown): string {
  const raw = safeName(name);
  const dir = workflowsDir();
  const extMatch = raw.match(/\.(ya?ml|json)$/i);
  const base = extMatch ? raw.slice(0, -extMatch[0].length) : raw;
  if (!base) throw badInput('workflow 名称非法');
  const exts = extMatch ? [extMatch[0].toLowerCase()] : ['.yaml', '.yml', '.json'];
  const hits = exts.map((e) => join(dir, base + e)).filter((p) => existsSync(p));
  if (hits.length > 1) {
    throw conflict(`内置 workflow 同名冲突: ${base}（${hits.join(', ')}），请只保留一个`);
  }
  if (!hits.length) throw notFound(`workflow 不存在: ${raw}`);
  return hits[0]!;
}

/** 把文件正文解析成原始对象（JSON 或 YAML，按扩展名分流）。 */
function parseSource(text: string, path: string): unknown {
  if (formatOf(path) === 'json') {
    try {
      return JSON.parse(text);
    } catch (err) {
      throw badInput(`workflow JSON 解析失败: ${path}（${(err as Error).message}）`);
    }
  }
  try {
    return parseYaml(text);
  } catch (err) {
    throw badInput(`workflow YAML 解析失败: ${path}（${(err as Error).message}）`);
  }
}

/** 读取并校验一份 workflow：name 走内置目录，file 走显式路径（file 优先）。 */
export function loadWorkflow(opts: {
  name?: string;
  file?: string;
}): { workflow: Workflow; path: string; format: WorkflowFormat; text: string } {
  let path: string;
  if (opts.file) {
    path = isAbsolute(opts.file) ? opts.file : resolve(process.cwd(), opts.file);
    if (!existsSync(path)) throw notFound(`workflow 文件不存在: ${opts.file}`);
  } else if (opts.name) {
    path = workflowPath(opts.name);
  } else {
    throw badInput('需要 --name 或 --file 指定 workflow');
  }
  const text = readFileSync(path, 'utf8');
  const parsed = parseSource(text, path);
  return { workflow: parseWorkflow(parsed), path, format: formatOf(path), text: text.trimEnd() };
}
