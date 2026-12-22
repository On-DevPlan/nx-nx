// 列表通用件：筛选框、游标分页条、拖拽手柄与本地持久化排序。
//
// 面板里的列表统一遵守三条约定：
//   1. 顶部必须有筛选框（关键字过滤走服务端 q，静态小列表也可本地过滤）；
//   2. 列表最后一项是「添加」入口（只读列表没有添加）；
//   3. 条目带拖拽手柄，顺序落 localStorage（只影响展示顺序，不改服务端数据）。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DragEvent as ReactDragEvent } from 'react';
import { Icon } from '../icons/index.js';

// ---- 筛选框 ----

interface FilterBoxProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  ariaLabel?: string;
}

export function FilterBox({ value, onChange, placeholder = '筛选…', ariaLabel = '筛选列表' }: FilterBoxProps) {
  return (
    <div className="filter-box">
      <Icon name="action-search" size={13} className="filter-icon" />
      <input
        className="filter-input"
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          className="filter-clear"
          aria-label="清空筛选"
          title="清空筛选"
          onClick={() => onChange('')}
        >
          <Icon name="action-close" size={12} />
        </button>
      )}
    </div>
  );
}

// ---- 游标分页条 ----

interface PagerProps {
  total: number;
  shown: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

export function Pager({ total, shown, hasPrev, hasNext, onPrev, onNext }: PagerProps) {
  if (!total && !hasPrev && !hasNext) return null;
  return (
    <div className="list-pager">
      <span className="muted">
        共 {total} 项 · 本页 {shown}
      </span>
      <span className="list-pager-acts">
        <button type="button" className="icon-btn" aria-label="上一页" title="上一页" disabled={!hasPrev} onClick={onPrev}>
          ‹
        </button>
        <button type="button" className="icon-btn" aria-label="下一页" title="下一页" disabled={!hasNext} onClick={onNext}>
          ›
        </button>
      </span>
    </div>
  );
}

// ---- 本地持久化排序 ----

function readOrder(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 以 ids（服务端返回的当前条目）为基准套用本地顺序：
 * 已有顺序按 stored 排；新出现的 id 保持服务端相对顺序排在后面。
 */
export function useListOrder(key: string, ids: readonly string[]) {
  const [stored, setStored] = useState<string[]>(() => readOrder(key));

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(stored));
    } catch {
      /* 隐私模式等场景静默降级 */
    }
  }, [key, stored]);

  const orderedIds = useMemo(() => {
    const rank = new Map(stored.map((id, i) => [id, i]));
    const big = Number.MAX_SAFE_INTEGER;
    return [...ids].sort((a, b) => (rank.get(a) ?? big) - (rank.get(b) ?? big));
  }, [stored, ids]);

  const setOrder = useCallback((next: string[]) => {
    setStored((prev) => {
      const nextSet = new Set(next);
      const queue = [...next];
      const used = new Set<string>();
      const out: string[] = [];
      // 隐藏/不在本页的 id 原位保留；可见 id 的槽位按新顺序依次填回。
      for (const id of prev) {
        if (!nextSet.has(id)) {
          out.push(id);
          continue;
        }
        const replacement = queue.shift();
        if (replacement !== undefined && !used.has(replacement)) {
          out.push(replacement);
          used.add(replacement);
        }
      }
      for (const id of queue) {
        if (!used.has(id)) {
          out.push(id);
          used.add(id);
        }
      }
      return out;
    });
  }, []);

  return { orderedIds, setOrder };
}

// ---- 拖拽排序 ----

export interface DragSort {
  dragging: string | null;
  handleProps: (id: string) => {
    draggable: true;
    onDragStart: (e: ReactDragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
  };
  dropProps: (id: string) => {
    onDragOver: (e: ReactDragEvent<HTMLElement>) => void;
    onDrop: (e: ReactDragEvent<HTMLElement>) => void;
  };
}

/** HTML5 拖拽：手柄可拖，条目容器接住落点后把源条目移动到目标位置。 */
export function useDragSort(orderedIds: string[], onReorder: (next: string[]) => void): DragSort {
  const [dragging, setDragging] = useState<string | null>(null);

  const move = useCallback(
    (from: string, to: string) => {
      if (from === to) return;
      const next = [...orderedIds];
      const fi = next.indexOf(from);
      const ti = next.indexOf(to);
      if (fi < 0 || ti < 0) return;
      next.splice(fi, 1);
      next.splice(ti, 0, from);
      onReorder(next);
    },
    [orderedIds, onReorder],
  );

  return {
    dragging,
    handleProps: (id) => ({
      draggable: true,
      onDragStart: (e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
        setDragging(id);
      },
      onDragEnd: () => setDragging(null),
    }),
    dropProps: (id) => ({
      onDragOver: (e) => {
        if (dragging) e.preventDefault();
      },
      onDrop: (e) => {
        e.preventDefault();
        const from = dragging || e.dataTransfer.getData('text/plain');
        if (from) move(from, id);
        setDragging(null);
      },
    }),
  };
}

export function DragHandle({ id, sort }: { id: string; sort: DragSort }) {
  return (
    <button
      type="button"
      className="drag-handle"
      aria-label="拖拽排序"
      title="按住拖拽调整顺序"
      onClick={(e) => e.stopPropagation()}
      {...sort.handleProps(id)}
    >
      <Icon name="action-drag" size={14} />
    </button>
  );
}
