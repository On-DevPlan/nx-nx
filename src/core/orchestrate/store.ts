// 编排流程的落盘：一个流程一个 JSON，放数据目录（NX_NX_HOME，默认 ~/.nx-nx）。
//
// 为什么不做进通用 store：编排是「用户资产」，一条命令一个文件才方便备份 / 进 git /
// 手工改；通用 store 是单文件，混进去会让编排冲突时整份数据都回滚。
//
// 另有一层**内置业务案例**（assets/orchestrate/cases/<name>.json）：只是编排数据，
// 不是模块代码——列表里并列展示，load/run 在用户目录找不到同名文件时回退到它；
// 用户保存同名编排即覆盖（生成自己的副本），内置案例本身不可删除。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { badInput, conflict, notFound } from '../errors/index.js';
import { dropTrashRecord, latestTrash, putInTrash, readTrash, type TrashRecord } from '../trash.js';
import { assertFlowName, parseOrchestration, type Orchestration } from './schema.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export function orchestrationsDir(): string {
  const home = process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
  return join(home, 'orchestrations');
}

/** 内置业务案例目录：assets/orchestrate/cases（随包分发的编排数据）。 */
export function casesDir(): string {
  const envDir = process.env.NX_NX_ORCH_CASES;
  if (envDir) {
    const abs = isAbsolute(envDir) ? envDir : resolve(process.cwd(), envDir);
    if (existsSync(abs)) return abs;
  }
  const candidates = [
    join(HERE, '..', '..', '..', 'assets', 'orchestrate', 'cases'),
    join(process.cwd(), 'assets', 'orchestrate', 'cases'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0]!;
}

function fileOf(name: unknown): string {
  return join(orchestrationsDir(), assertFlowName(name) + '.json');
}

export interface FlowSummary {
  name: string;
  description: string;
  nodeCount: number;
  edgeCount: number;
  updatedAt: number;
  /** 来自 assets/orchestrate/cases（随包分发的业务案例，只读） */
  builtin?: boolean;
  error?: string;
}

function listDirFlows(dir: string, builtin: boolean): FlowSummary[] {
  if (!existsSync(dir)) return [];
  const items: FlowSummary[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const name = f.slice(0, -'.json'.length);
    const path = join(dir, f);
    const updatedAt = builtin ? 0 : statSync(path).mtimeMs;
    const tag = builtin ? { builtin: true } : {};
    try {
      const { flow } = parseOrchestration(JSON.parse(readFileSync(path, 'utf8')));
      items.push({
        name: flow.name,
        description: flow.description ?? '',
        nodeCount: flow.nodes.length,
        edgeCount: flow.edges.length,
        updatedAt,
        ...tag,
      });
    } catch (err) {
      items.push({
        name,
        description: '',
        nodeCount: 0,
        edgeCount: 0,
        updatedAt,
        ...tag,
        error: (err as Error).message,
      });
    }
  }
  return items;
}

export function listOrchestrations(): FlowSummary[] {
  const user = listDirFlows(orchestrationsDir(), false).sort((a, b) => b.updatedAt - a.updatedAt);
  const taken = new Set(user.map((f) => f.name));
  const builtin = listDirFlows(casesDir(), true)
    .filter((f) => !taken.has(f.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...user, ...builtin];
}

function readFlowFile(path: string, builtin: boolean): { flow: Orchestration; path: string; text: string; builtin?: boolean } {
  const text = readFileSync(path, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw badInput(`编排 JSON 解析失败: ${path}（${(err as Error).message}）`);
  }
  const { flow } = parseOrchestration(raw);
  return builtin ? { flow, path, text, builtin: true } : { flow, path, text };
}

export function loadOrchestration(name: unknown): { flow: Orchestration; path: string; text: string; builtin?: boolean } {
  const safe = assertFlowName(name);
  const userPath = fileOf(safe);
  if (existsSync(userPath)) return readFlowFile(userPath, false);
  const builtinPath = join(casesDir(), safe + '.json');
  if (existsSync(builtinPath)) return readFlowFile(builtinPath, true);
  throw notFound(`编排不存在: ${String(name)}（用户编排 ${userPath}；内置案例 ${builtinPath}）`);
}

/**
 * 保存：名字可以来自参数（改名的场景由调用方自己删旧的），正文先校验后落盘。
 * 原子写（临时文件 + rename）：面板保存到一半崩掉不会留下半份编排。
 */
export function saveOrchestration(name: unknown, input: unknown): { flow: Orchestration; path: string } {
  const safe = assertFlowName(name);
  const { flow } = parseOrchestration(input);
  if (flow.name !== safe) {
    throw badInput(`编排正文里的 name（${flow.name}）与保存名（${safe}）不一致`);
  }
  const dir = orchestrationsDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, safe + '.json');
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(flow, null, 2) + '\n', 'utf8');
  renameSync(tmp, path);
  return { flow, path };
}

/** 回收箱里的编排快照：恢复时按原样写回 orchestrations/<name>.json。 */
export interface OrchestrationTrashPayload {
  text: string;
}

export function removeOrchestration(name: unknown): {
  name: string;
  path: string;
  trashId: string;
  trash: string;
} {
  const safe = assertFlowName(name);
  const path = fileOf(safe);
  if (existsSync(path)) {
    const text = readFileSync(path, 'utf8');
    const trash = putInTrash<OrchestrationTrashPayload>('orchestrations', safe, { text });
    rmSync(path);
    return { name: safe, path, trashId: trash.id, trash: trash.path };
  }
  const builtinPath = join(casesDir(), safe + '.json');
  if (existsSync(builtinPath)) {
    throw badInput(`内置案例不可删除: ${safe}（可另存为其他名字后再改）`);
  }
  throw notFound(`编排不存在: ${safe}`);
}

/** 从回收箱恢复编排（按 trash id 或名字取最近一条）；目标已存在则拒绝。 */
export function restoreOrchestration(ref: { trash?: string; name?: unknown }): {
  name: string;
  path: string;
  trash: string;
} {
  let hit: { record: TrashRecord<OrchestrationTrashPayload>; path: string } | null = null;
  if (ref.trash) {
    hit = readTrash<OrchestrationTrashPayload>('orchestrations', ref.trash);
  } else if (ref.name !== undefined) {
    const safe = assertFlowName(ref.name);
    hit = latestTrash<OrchestrationTrashPayload>('orchestrations', safe);
  } else {
    throw badInput('恢复编排需要回收箱 id 或编排名');
  }
  if (!hit) throw notFound('回收箱里没有这条编排记录');
  const safe = assertFlowName(hit.record.name);
  const { flow } = parseOrchestration(JSON.parse(hit.record.payload.text));
  const path = fileOf(safe);
  if (existsSync(path)) throw conflict(`目标编排已存在，无法恢复: ${safe}`);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, hit.record.payload.text, 'utf8');
  renameSync(tmp, path);
  dropTrashRecord(hit.path);
  return { name: flow.name, path, trash: hit.path };
}

/** 由正文解析（CLI --text / 面板传入 JSON）——顺带得到执行顺序。 */
export function parseFlowText(text: unknown): Orchestration {
  if (typeof text !== 'string' || !text.trim()) throw badInput('缺少编排正文（JSON）');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw badInput(`编排 JSON 解析失败: ${(err as Error).message}`);
  }
  return parseOrchestration(raw).flow;
}
