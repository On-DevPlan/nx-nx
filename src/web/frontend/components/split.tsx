// 工作台分栏：把主页面里几个并排模块从「固定宽度的卡片岛屿」改成同一块工作台，
// 列与列之间只隔一条 1px 细线——这条线可以拖（改列宽）、双击/按 Home 复位、
// 键盘 ←/→ 微调，宽度按页面落 localStorage。窄屏由 CSS 退回上下堆叠。
//
// 指针捕获、边界夹取沿用 App.tsx 侧栏 resizer 的思路；纯计算在 split-model.ts。
import { Children, Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import {
  fitPaneWidths,
  isFlexPane,
  paneMax,
  paneMin,
  resetWithHandle,
  resizeWithHandle,
  sanitizeWidths,
  splitStorageKey,
  type SplitPaneSpec,
} from './split-model.js';

export type { SplitPaneSpec };

interface SplitLayoutProps {
  /** 页面标识：localStorage 键为 nx-nx-split-<storage> */
  storage: string;
  /** 从左到右的列定义（恰好一列不给 width，作为弹性主栏） */
  panes: readonly SplitPaneSpec[];
  /** 与 panes 一一对应的模块内容 */
  children: ReactNode;
  className?: string;
}

interface DragState {
  index: number;
  startX: number;
  startWidths: Record<string, number>;
  containerW: number;
}

function readStored(storage: string, panes: readonly SplitPaneSpec[]): Record<string, number> {
  try {
    const raw = localStorage.getItem(splitStorageKey(storage));
    return sanitizeWidths(raw ? (JSON.parse(raw) as unknown) : null, panes);
  } catch {
    return sanitizeWidths(null, panes);
  }
}

export function SplitLayout({ storage, panes, children, className }: SplitLayoutProps) {
  const items = useMemo(() => Children.toArray(children), [children]);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hostW, setHostW] = useState(0);
  const [widths, setWidths] = useState<Record<string, number>>(() => readStored(storage, panes));
  // 切换页面（storage 变化）时重读该页自己的宽度
  const lastStorage = useRef(storage);
  useEffect(() => {
    if (lastStorage.current === storage) return;
    lastStorage.current = storage;
    setWidths(readStored(storage, panes));
  }, [storage, panes]);

  useEffect(() => {
    try {
      localStorage.setItem(splitStorageKey(storage), JSON.stringify(widths));
    } catch {
      /* 隐私模式等场景静默降级 */
    }
  }, [storage, widths]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => setHostW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const display = useMemo(() => fitPaneWidths(widths, panes, hostW), [widths, panes, hostW]);

  const dragRef = useRef<DragState | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const apply = useCallback(
    (index: number, delta: number, base: Record<string, number>, containerW: number) => {
      const patch = resizeWithHandle(panes, base, index, delta, { containerWidth: containerW });
      if (!Object.keys(patch).length) return;
      setWidths((prev) => ({ ...prev, ...patch }));
    },
    [panes],
  );

  const onPointerDown = (index: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      index,
      startX: e.clientX,
      startWidths: fitPaneWidths(widths, panes, hostW),
      containerW: hostW,
    };
    setDragIndex(index);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    apply(d.index, e.clientX - d.startX, d.startWidths, d.containerW);
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragIndex(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const resetAt = useCallback(
    (index: number) => {
      const patch = resetWithHandle(panes, index);
      if (!Object.keys(patch).length) return;
      setWidths((prev) => ({ ...prev, ...patch }));
    },
    [panes],
  );

  const onKeyDown = (index: number) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const step = (e.shiftKey ? 48 : 16) * (e.key === 'ArrowRight' ? 1 : -1);
      const cur = fitPaneWidths(widths, panes, hostW);
      apply(index, step, cur, hostW);
      e.preventDefault();
    } else if (e.key === 'Home') {
      resetAt(index);
      e.preventDefault();
    }
  };

  return (
    <div
      ref={hostRef}
      className={'split-grid' + (dragIndex !== null ? ' is-resizing' : '') + (className ? ' ' + className : '')}
      data-split={storage}
    >
      {panes.map((pane, i) => {
        const flex = isFlexPane(pane);
        const w = display[pane.key];
        const style: CSSProperties = flex
          ? { flex: '1 1 0', minWidth: 0 }
          : { flex: `0 0 ${w ?? pane.width ?? 0}px`, width: w ?? pane.width ?? 0 };
        const sepLabel =
          i < panes.length - 1
            ? `调整「${pane.label ?? pane.key}」与「${panes[i + 1]!.label ?? panes[i + 1]!.key}」的列宽`
            : undefined;
        // 分隔线的 aria 数值取相邻固定列（优先左列）
        const ariaPane: SplitPaneSpec =
          !flex ? pane : i + 1 < panes.length && panes[i + 1] && !isFlexPane(panes[i + 1]!) ? panes[i + 1]! : pane;
        const ariaVal = display[ariaPane.key] ?? ariaPane.width ?? 0;
        return (
          <Fragment key={pane.key}>
            <div
              className={'split-pane' + (flex ? ' is-flex' : '')}
              data-pane-key={pane.key}
              data-testid={`split-pane-${pane.key}`}
              style={style}
            >
              {items[i]}
            </div>
            {i < panes.length - 1 && (
              <div
                className={'split-sep' + (dragIndex === i ? ' is-dragging' : '')}
                role="separator"
                aria-orientation="vertical"
                aria-label={sepLabel}
                aria-valuenow={Math.round(ariaVal)}
                aria-valuemin={paneMin(ariaPane)}
                aria-valuemax={paneMax(ariaPane)}
                tabIndex={0}
                title={`${sepLabel}（拖动调整 · 双击恢复默认）`}
                data-testid={`split-sep-${pane.key}-${panes[i + 1]!.key}`}
                onPointerDown={onPointerDown(i)}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onDoubleClick={() => resetAt(i)}
                onKeyDown={onKeyDown(i)}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
