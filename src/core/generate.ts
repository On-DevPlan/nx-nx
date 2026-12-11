// 项目生成器：把模板树渲染到目标目录。
//
// 关键设计：**从上游模板目录直接读、直接写目标**，不做「先整树读进内存再写」。
// 原因有二：
//   1. 模板可能含二进制资产（图片、字体），读成 'utf8' 字符串再写会损坏
//   2. 生成是流式的，模板再大也不吃内存
// 只有**文本**文件走 {{var}} 替换；判断依据是扩展名白名单 + 内容无 NUL 字节。
//
// **列表变量**：当某个变量的值是数组，路径里包含它的文件会被复制成多份——
// 例如 `files/a_{{lang}}/doc/README.md` 与 `vars.lang = ['ts','go']` 会在目标目录里
// 铺出 `a_ts/doc/README.md` 与 `a_go/doc/README.md`，文本里的 {{lang}} 用各副本
// 的对应标量值替换。这是「多份相同骨架」类模板（std-a-lang 的四象限铺多个语言）的
// 原生机制；钩子侧不再需要「母版-复制」那套 workaround。
import fsp from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { blocked, badInput } from './errors/index.js';
import { renderString } from './templates.js';
import { isTextPath } from './skills/text-util.js';
import type { AbsolutePath } from './brand.js';

// 模板里不该带过去的东西
const SKIP_NAMES = new Set(['.git', 'node_modules', '.DS_Store', 'template.json']);
const SKIP_EXTS = new Set(['.log', '.tmp']);

// 递归遍历模板树，产出相对路径清单（不读内容）。
// dry-run 预览与实际生成共用它，因此「预览看到的」与「实际写出的」必然一致。
export async function walkTemplate(root: AbsolutePath, { rel = '' }: { rel?: string } = {}): Promise<string[]> {
  const out: string[] = [];
  const here = join(root, rel);
  const entries = await fsp.readdir(here, { withFileTypes: true });

  for (const e of entries) {
    if (SKIP_NAMES.has(e.name)) continue;
    const childRel = rel ? rel + '/' + e.name : e.name;
    const dot = e.name.lastIndexOf('.');
    const ext = dot <= 0 ? '' : e.name.slice(dot).toLowerCase();
    if (SKIP_EXTS.has(ext)) continue;

    if (e.isDirectory()) {
      out.push(...(await walkTemplate(root, { rel: childRel })));
    } else if (e.isFile()) {
      out.push(childRel);
    }
  }
  return out;
}

// 是否在跳过清单里：**目录级**语义——命中 `src/web` 就等于跳过它下面全部文件。
// 按「路径段相等」判定而不是 startsWith，避免 `src/web2` 被 `src/web` 误伤。
export function isSkipped(rel: string, skip: readonly string[] = []): boolean {
  const norm = rel.replace(/\\/g, '/');
  return skip.some((entry) => norm === entry || norm.startsWith(entry + '/'));
}

// 目标目录安全检查：**存在且非空**就直接拒绝，绝不静默覆盖。
// 生成器覆盖用户已有目录是不可逆事故，宁可在这一步烦人。
export async function assertTargetUsable(dir: AbsolutePath): Promise<{ exists: boolean }> {
  if (!existsSync(dir)) return { exists: false };
  const entries = await fsp.readdir(dir);
  if (entries.length) {
    throw blocked(
      `目标目录已存在且非空: ${dir}（共 ${entries.length} 项）。` +
        '请换一个目录，或先清空它——生成器不会覆盖已有内容。'
    );
  }
  return { exists: true };
}

export interface GenerateInput {
  templateDir: AbsolutePath; // 模板根（含 files/）
  targetDir: AbsolutePath; // 输出目录（绝对路径）
  vars: Record<string, unknown>; // resolveVars 的产物
  dryRun?: boolean; // true 时只算不写
  /**
   * 模板相对路径的跳过清单（来自 hooks 的 skipFiles，见 core/template-hooks.ts）。
   * 一项命中即整棵子树不参与生成——目录级排除靠它，别再往模板里塞 `if` 分支。
   */
  skip?: readonly string[];
  /**
   * overlay 模板：目标目录允许非空（往现有项目里补子模块），
   * 但任何将要写出的文件已存在时整体拒绝——绝不覆盖。
   */
  allowExisting?: boolean;
}

export interface GenerateResult {
  files: string[];
  created: number;
  dryRun: boolean;
}

export async function generate({
  templateDir,
  targetDir,
  vars,
  dryRun = false,
  skip = [],
  allowExisting = false,
}: GenerateInput): Promise<GenerateResult> {
  const srcRoot = join(templateDir, 'files');
  if (!existsSync(srcRoot)) {
    throw badInput(`模板缺少 files/ 目录: ${templateDir}`);
  }

  // 普通模板：目标目录必须为空——这个检查必须在渲染变量/路径之前，
  // 否则「目录非空」会被更早的变量错误盖掉（旧行为与用户预期都是先报目录）。
  if (!dryRun && !allowExisting) await assertTargetUsable(targetDir);

  const rels = (await walkTemplate(srcRoot as AbsolutePath)).filter((rel) => !isSkipped(rel, skip));
  const targetRoot = resolve(targetDir);
  // 先展开成完整计划：路径校验与「已存在文件」预检都在写盘之前完成，
  // overlay 模板不会出现「写了前几个文件才发现冲突」的半成品。
  const plan = rels.flatMap((rel) =>
    listVarExpansions(rel, vars).map((e) => ({ rel, outRel: e.path, replicaVars: e.vars })),
  );

  if (!dryRun && allowExisting) {
    const conflicts: string[] = [];
    for (const item of plan) {
      const abs = resolveSafeTarget({ targetDir, targetRoot, outRel: item.outRel, rel: item.rel });
      if (existsSync(abs)) conflicts.push(item.outRel);
    }
    if (conflicts.length) {
      const shown = conflicts.slice(0, 8).join(', ');
      const more = conflicts.length > 8 ? ` 等 ${conflicts.length} 个` : '';
      throw blocked(
        `overlay 模板不会覆盖已存在的文件: ${shown}${more}。` +
          '如需更新，请先删除模板自己的子目录（例如 .tool/js-controller）或逐项确认后重跑。',
      );
    }
  }

  const written: string[] = [];

  for (const { rel, outRel, replicaVars } of plan) {
    const abs = resolveSafeTarget({ targetDir, targetRoot, outRel, rel });

    written.push(outRel);
    if (dryRun) continue;

    await fsp.mkdir(dirname(abs), { recursive: true });

    const srcAbs = join(srcRoot, rel);
    if (isTextPath(rel)) {
      const text = await fsp.readFile(srcAbs, 'utf8');
      await fsp.writeFile(abs, renderString(text, replicaVars), 'utf8');
    } else {
      await fsp.copyFile(srcAbs, abs);
    }
  }

  return { files: written, created: written.length, dryRun };
}

// 渲染后的每一段都必须是正常路径段；解析后必须仍落在目标目录内。
// overlay 模板允许目标目录非空，但路径安全的尺度与普通模板完全一致。
function resolveSafeTarget({
  targetDir,
  targetRoot,
  outRel,
  rel,
}: {
  targetDir: string;
  targetRoot: string;
  outRel: string;
  rel: string;
}): string {
  const norm = outRel.split('/').join(sep);

  if (norm.split(sep).some((s) => s === '..' || s === '.' || /^[A-Za-z]:$/.test(s))) {
    throw badInput(`渲染后的路径含非法段（.. 或 . 或盘符）: ${rel} → ${outRel}`);
  }

  const abs = resolve(targetDir, norm);
  if (abs !== targetRoot && !abs.startsWith(targetRoot + sep)) {
    throw badInput(`渲染后的路径越出目标目录: ${rel} → ${outRel}`);
  }
  return abs;
}

// 相对路径工具：面板展示用（绝对路径太长）
export function relTo(base: string, p: string): string {
  return relative(base, p).split(sep).join('/');
}

/**
 * 列表变量展开：路径里包含数组变量时，按数组各元素复制出多份副本。
 *
 * 没有列表变量：单副本，vars 不动。
 * 有列表变量：按列表元素的笛卡尔积展开；副本内列表变量降为标量、其余同全局 vars。
 * 多份副本各自走路径安全检查（越出目标目录 / 含非法段都会当场报错），
 * 文本渲染也用各副本的 vars，因此 README 里的 {{lang}} 会落到对应语言。
 *
 * 边界：模板里有不在列表变量子树下的文件时（路径不含列表变量），那份文件
 * 仍按全局 vars 渲染——若全局 vars 里列表变量本身仍是数组，那次渲染会把数组
 * 字符串化（`String(['ts','go'])`）。约定：模板作者要么把全部内容放进列表
 * 子树，要么确保列表变量在「不展开」的副本里不会被引用。
 */
export function listVarExpansions(
  rel: string,
  vars: Record<string, unknown>,
): { path: string; vars: Record<string, unknown> }[] {
  const keys = extractKeyNames(rel);
  const listKeys = keys.filter((k) => Array.isArray(vars[k]));
  if (listKeys.length === 0) {
    return [{ path: renderString(rel, vars), vars }];
  }
  const lists = listKeys.map((k) => vars[k] as unknown[]);
  const out: { path: string; vars: Record<string, unknown> }[] = [];
  for (const combo of cartesian(lists)) {
    const sub: Record<string, unknown> = { ...vars };
    listKeys.forEach((key, idx) => {
      sub[key] = combo[idx];
    });
    out.push({ path: renderString(rel, sub), vars: sub });
  }
  return out;
}

function extractKeyNames(rel: string): string[] {
  const out: string[] = [];
  const re = /\{\{([\w-]+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rel))) out.push(m[1]!);
  return out;
}

function cartesian(arrays: unknown[][]): unknown[][] {
  if (!arrays.length) return [[]];
  let acc: unknown[][] = [[]];
  for (const arr of arrays) {
    const next: unknown[][] = [];
    for (const a of acc) for (const x of arr) next.push([...a, x]);
    acc = next;
  }
  return acc;
}
