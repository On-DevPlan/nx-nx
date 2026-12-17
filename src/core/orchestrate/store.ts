// 编排流程的落盘：一个流程一个 JSON，放数据目录（NX_NX_HOME，默认 ~/.nx-nx）。
//
// 为什么不做进通用 store：编排是「用户资产」，一条命令一个文件才方便备份 / 进 git /
// 手工改；通用 store 是单文件，混进去会让编排冲突时整份数据都回滚。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { badInput, notFound } from '../errors/index.js';
import { assertFlowName, parseOrchestration, type Orchestration } from './schema.js';

export function orchestrationsDir(): string {
  const home = process.env.NX_NX_HOME ?? join(homedir(), '.nx-nx');
  return join(home, 'orchestrations');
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
  error?: string;
}

export function listOrchestrations(): FlowSummary[] {
  const dir = orchestrationsDir();
  if (!existsSync(dir)) return [];
  const items: FlowSummary[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const name = f.slice(0, -'.json'.length);
    const path = join(dir, f);
    const updatedAt = statSync(path).mtimeMs;
    try {
      const { flow } = parseOrchestration(JSON.parse(readFileSync(path, 'utf8')));
      items.push({
        name: flow.name,
        description: flow.description ?? '',
        nodeCount: flow.nodes.length,
        edgeCount: flow.edges.length,
        updatedAt,
      });
    } catch (err) {
      items.push({
        name,
        description: '',
        nodeCount: 0,
        edgeCount: 0,
        updatedAt,
        error: (err as Error).message,
      });
    }
  }
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadOrchestration(name: unknown): { flow: Orchestration; path: string; text: string } {
  const path = fileOf(name);
  if (!existsSync(path)) throw notFound(`编排不存在: ${String(name)}（${path}）`);
  const text = readFileSync(path, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw badInput(`编排 JSON 解析失败: ${path}（${(err as Error).message}）`);
  }
  const { flow } = parseOrchestration(raw);
  return { flow, path, text };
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

export function removeOrchestration(name: unknown): { name: string; path: string } {
  const safe = assertFlowName(name);
  const path = fileOf(safe);
  if (!existsSync(path)) throw notFound(`编排不存在: ${safe}`);
  rmSync(path);
  return { name: safe, path };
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
