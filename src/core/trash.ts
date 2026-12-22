// 本机回收箱：删除先落盘到数据目录的 trash/<kind>/，再由调用方决定恢复或忽略。
//
// 为什么不在 UI 上反复确认删除：可撤销的操作确认框是噪音。删除立即执行，
// 把原内容写进回收箱，接口返回回收箱地址与条目 id，面板在提示条里给出「撤回」
// 按钮与地址；撤回 = 调 restore 把记录写回原位。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 与编排存储一致的数据根：NX_NX_HOME（测试隔离）优先，否则 ~/.nx-nx。 */
export function dataHome(): string {
  return process.env.NX_NX_HOME || join(homedir(), '.nx-nx');
}

export function trashRoot(): string {
  return join(dataHome(), 'trash');
}

export function trashDir(kind: string): string {
  return join(trashRoot(), kind);
}

export interface TrashRecord<T = unknown> {
  id: string;
  kind: string;
  name: string;
  deletedAt: string;
  payload: T;
}

function newTrashId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 写一条回收箱记录，返回 id 与绝对路径（路径直接展示给用户）。 */
export function putInTrash<T>(kind: string, name: string, payload: T): { id: string; path: string } {
  const dir = trashDir(kind);
  mkdirSync(dir, { recursive: true });
  const id = newTrashId();
  const path = join(dir, id + '.json');
  const record: TrashRecord<T> = {
    id,
    kind,
    name,
    deletedAt: new Date().toISOString(),
    payload,
  };
  writeFileSync(path, JSON.stringify(record, null, 2) + '\n', 'utf8');
  return { id, path };
}

function readRecord<T>(path: string): TrashRecord<T> | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as TrashRecord<T>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 读取指定 id 的回收箱记录；不存在返回 null。 */
export function readTrash<T>(kind: string, id: string): { record: TrashRecord<T>; path: string } | null {
  if (!id || /[\\/]/.test(id) || id.includes('..')) return null;
  const path = join(trashDir(kind), id + '.json');
  if (!existsSync(path)) return null;
  const record = readRecord<T>(path);
  return record ? { record, path } : null;
}

/** 找出某名字最近一条回收箱记录（撤销时不传 id 也能按名字恢复）。 */
export function latestTrash<T>(kind: string, name: string): { record: TrashRecord<T>; path: string } | null {
  const dir = trashDir(kind);
  if (!existsSync(dir)) return null;
  let hit: { record: TrashRecord<T>; path: string } | null = null;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const path = join(dir, file);
    const record = readRecord<T>(path);
    if (!record || record.name !== name) continue;
    if (!hit || record.deletedAt > hit.record.deletedAt) hit = { record, path };
  }
  return hit;
}

/** 恢复成功后清掉回收箱记录。 */
export function dropTrashRecord(path: string): void {
  if (existsSync(path)) rmSync(path);
}
