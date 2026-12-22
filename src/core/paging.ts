// 列表筛选 + 游标分页：脚本 / 编排 / 浏览器工作流三个列表共用同一套语义。
//
// 为什么游标而不是页码：列表数据是「按名字或更新时间排好的快照」，游标记的是
// 下一次从哪个偏移继续取（base64url 编码，客户端不需要理解内容）。不传 limit
// 时不分页 —— CLI 的 `list` 仍然打印全量，面板显式传 limit 才走分页。
import { badInput } from './errors/index.js';

export interface PageQuery {
  /** 关键字过滤：名字 / 描述 / 用法（大小写不敏感） */
  q?: string;
  /** 上一次返回的 nextCursor；缺省 = 第一页 */
  cursor?: string;
  /** 每页条数；缺省 = 不分页（返回全部） */
  limit?: number;
}

export interface PageResult<T> {
  items: T[];
  /** 过滤后的总条数（不是当前页条数） */
  total: number;
  /** 下一页游标；没有更多时为 undefined */
  nextCursor?: string;
}

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): number {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw badInput(`非法游标: ${cursor}`);
  return n;
}

/** 关键字是否命中任一字段（忽略大小写、空白；空关键字视为全部命中）。 */
export function matchesQuery(q: string | undefined, ...fields: (string | undefined | null)[]): boolean {
  const kw = (q ?? '').trim().toLowerCase();
  if (!kw) return true;
  return fields.some((f) => (f ?? '').toLowerCase().includes(kw));
}

/**
 * 对已经过滤并排好序的条目做游标分页。
 * - limit 缺省 / <= 0：不分页，返回全部（兼容 CLI 默认行为）
 * - limit 大于 MAX_PAGE_LIMIT 时夹到上限，避免一次拖垮前端
 */
export function paginate<T>(items: readonly T[], opts: PageQuery = {}): PageResult<T> {
  const total = items.length;
  const rawLimit = opts.limit;
  if (rawLimit === undefined || rawLimit === null || Number.isNaN(rawLimit) || rawLimit <= 0) {
    return { items: [...items], total };
  }
  const limit = Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.floor(rawLimit)));
  const offset = opts.cursor ? decodeCursor(opts.cursor) : 0;
  const page = items.slice(offset, offset + limit);
  const next = offset + page.length;
  return {
    items: page,
    total,
    ...(next < total ? { nextCursor: encodeCursor(next) } : {}),
  };
}
