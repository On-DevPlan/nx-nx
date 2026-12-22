// 工作台分栏的纯宽度计算（不碰 React / DOM，单测直接跑）。
//
// 一列要么是「固定列」（给默认 width，可拖、可持久化），要么是「弹性列」
// （不给 width，吃掉剩余空间）。页面里一般只有中间的主工作区是弹性列。
// 分隔线宽度固定 1px，与 §7「区块只靠 1px 边框线划分」同一条线。

export interface SplitPaneSpec {
  /** 同一 storage 下唯一的列标识 */
  key: string;
  /** 无障碍名称（用于分隔线的 aria-label） */
  label?: string;
  /** 默认宽度 px；省略 = 弹性列（吃掉剩余空间） */
  width?: number;
  /** 最小宽度 px（默认 120） */
  min?: number;
  /** 最大宽度 px（默认不设上限，由容器宽度兜底） */
  max?: number;
}

export const SPLIT_SEP_WIDTH = 1;
const DEFAULT_MIN = 120;
const DEFAULT_MAX = 4000;

export function isFlexPane(pane: SplitPaneSpec): boolean {
  return typeof pane.width !== 'number';
}

export function paneMin(pane: SplitPaneSpec): number {
  return Math.max(0, Math.round(pane.min ?? DEFAULT_MIN));
}

export function paneMax(pane: SplitPaneSpec): number {
  return Math.max(paneMin(pane), Math.round(pane.max ?? DEFAULT_MAX));
}

export function clampWidth(pane: SplitPaneSpec, value: number): number {
  if (!Number.isFinite(value)) return paneMin(pane);
  return Math.round(Math.min(paneMax(pane), Math.max(paneMin(pane), value)));
}

/** 默认宽度表：固定列按声明的 width（夹到 min/max），弹性列不记。 */
export function defaultWidths(panes: readonly SplitPaneSpec[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of panes) {
    if (!isFlexPane(p)) out[p.key] = clampWidth(p, p.width as number);
  }
  return out;
}

/**
 * 把 localStorage 读出来的任意值收拾成合法的固定列宽度表：
 * 只认已知列、只认有限数字，缺的补默认值，越界的夹回 min/max。
 */
export function sanitizeWidths(raw: unknown, panes: readonly SplitPaneSpec[]): Record<string, number> {
  const defaults = defaultWidths(panes);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const rec = raw as Record<string, unknown>;
  const out: Record<string, number> = { ...defaults };
  for (const p of panes) {
    if (isFlexPane(p)) continue;
    const v = rec[p.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[p.key] = clampWidth(p, v);
  }
  return out;
}

/**
 * 按容器实际宽度算出「显示用」固定列宽度：
 * 优先满足弹性列的 min，再把固定列按超出比例压向各自的 min（不修改存储值）。
 */
export function fitPaneWidths(
  widths: Record<string, number>,
  panes: readonly SplitPaneSpec[],
  containerWidth: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of panes) {
    if (!isFlexPane(p)) out[p.key] = clampWidth(p, widths[p.key] ?? (p.width as number));
  }
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return out;

  const seps = Math.max(0, panes.length - 1) * SPLIT_SEP_WIDTH;
  const flex = panes.find(isFlexPane);
  const fixedTotal = Object.values(out).reduce((a, b) => a + b, 0);
  const budget = containerWidth - seps - (flex ? paneMin(flex) : 0);
  if (fixedTotal <= budget) return out;

  const reducible = panes.filter((p) => !isFlexPane(p)).reduce((sum, p) => {
    const w = out[p.key]!;
    return sum + Math.max(0, w - paneMin(p));
  }, 0);
  if (reducible <= 0) return out;
  const excess = Math.min(fixedTotal - budget, reducible);
  if (excess <= 0) return out;

  for (const p of panes) {
    if (isFlexPane(p)) continue;
    const w = out[p.key]!;
    const room = Math.max(0, w - paneMin(p));
    // 向下取整，保证压缩后的固定列总和不超过预算，弹性列至少拿到自己的 min
    out[p.key] = Math.max(paneMin(p), Math.floor(Math.min(w, w - (excess * room) / reducible)));
  }
  return out;
}

export interface ResizeOptions {
  /** 分隔线右侧是弹性列时，只改左侧固定列 */
  containerWidth?: number;
}

/**
 * 拖动第 index 条分隔线（panes[index] | panes[index+1]）后的新宽度。
 * delta 为指针向右移动的像素数。返回只包含受影响固定列的部分表。
 */
export function resizeWithHandle(
  panes: readonly SplitPaneSpec[],
  widths: Record<string, number>,
  index: number,
  delta: number,
  options: ResizeOptions = {},
): Record<string, number> {
  if (index < 0 || index >= panes.length - 1) return {};
  const left = panes[index]!;
  const right = panes[index + 1]!;
  const lf = isFlexPane(left);
  const rf = isFlexPane(right);
  if (lf && rf) return {};

  const cur = fitPaneWidths(widths, panes, options.containerWidth ?? 0);
  const cw = options.containerWidth ?? 0;
  const seps = Math.max(0, panes.length - 1) * SPLIT_SEP_WIDTH;

  if (!lf && !rf) {
    const l0 = cur[left.key]!;
    const r0 = cur[right.key]!;
    const lMin = paneMin(left);
    const lMax = paneMax(left);
    const rMin = paneMin(right);
    const rMax = paneMax(right);
    const dMin = Math.max(lMin - l0, r0 - rMax);
    const dMax = Math.min(lMax - l0, r0 - rMin);
    const d = Math.min(dMax, Math.max(dMin, delta));
    return {
      [left.key]: Math.round(l0 + d),
      [right.key]: Math.round(r0 - d),
    };
  }

  if (!lf && rf) {
    // 左侧固定、右侧弹性：拖右 = 加宽左列，弹性列被压缩（不能压到它的 min 以下）
    const l0 = cur[left.key]!;
    const otherFixed = fixedTotalExcept(cur, panes, left.key);
    const flexMin = paneMin(right);
    const byContainer = cw > 0 ? cw - seps - flexMin - otherFixed : Number.POSITIVE_INFINITY;
    const hi = Math.max(paneMin(left), Math.min(paneMax(left), byContainer));
    return { [left.key]: clampWidth(left, Math.min(hi, Math.max(paneMin(left), l0 + delta))) };
  }

  // 左侧弹性、右侧固定：拖右 = 加宽弹性列（右列变窄）
  const r0 = cur[right.key]!;
  const otherFixed = fixedTotalExcept(cur, panes, right.key);
  const flexMin = paneMin(left);
  const byContainer = cw > 0 ? cw - seps - flexMin - otherFixed : Number.POSITIVE_INFINITY;
  const hi = Math.max(paneMin(right), Math.min(paneMax(right), byContainer));
  return { [right.key]: clampWidth(right, Math.min(hi, Math.max(paneMin(right), r0 - delta))) };
}

function fixedTotalExcept(
  widths: Record<string, number>,
  panes: readonly SplitPaneSpec[],
  exceptKey: string,
): number {
  let sum = 0;
  for (const p of panes) {
    if (isFlexPane(p) || p.key === exceptKey) continue;
    sum += widths[p.key] ?? 0;
  }
  return sum;
}

/** 双击分隔线 / 按 Home：把两侧固定列恢复到默认宽度，返回部分表。 */
export function resetWithHandle(
  panes: readonly SplitPaneSpec[],
  index: number,
): Record<string, number> {
  if (index < 0 || index >= panes.length - 1) return {};
  const out: Record<string, number> = {};
  for (const p of [panes[index]!, panes[index + 1]!]) {
    if (!isFlexPane(p)) out[p.key] = clampWidth(p, p.width as number);
  }
  return out;
}

export function splitStorageKey(storage: string): string {
  return `nx-nx-split-${storage}`;
}
