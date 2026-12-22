// 工作台分栏（SplitLayout）的纯宽度计算测试：
//   sanitizeWidths   — 本地存储里的脏值不会把页面撑坏
//   fitPaneWidths    — 容器变窄时压缩固定列、保住弹性主栏的 min
//   resizeWithHandle — 拖线只改相邻列；固定|固定 保持两列之和，固定|弹性 与 弹性|固定 被 min 拦住
//   resetWithHandle  — 双击 / Home 回到声明的默认宽度
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultWidths,
  fitPaneWidths,
  paneMin,
  resetWithHandle,
  resizeWithHandle,
  sanitizeWidths,
  splitStorageKey,
} from '../../src/web/frontend/components/split-model.js';

const PANES = [
  { key: 'flows', width: 210, min: 150, max: 380 },
  { key: 'res', width: 250, min: 170, max: 420 },
  { key: 'canvas', min: 320 },
  { key: 'inspector', width: 300, min: 220, max: 460 },
];

test('sanitizeWidths: 缺省补默认、越界夹回、脏数据丢弃、弹性列不记', () => {
  assert.deepEqual(defaultWidths(PANES), { flows: 210, res: 250, inspector: 300 });
  assert.deepEqual(sanitizeWidths(null, PANES), { flows: 210, res: 250, inspector: 300 });
  assert.deepEqual(sanitizeWidths('not-an-object', PANES), { flows: 210, res: 250, inspector: 300 });
  assert.deepEqual(sanitizeWidths([1, 2], PANES), { flows: 210, res: 250, inspector: 300 });
  assert.deepEqual(sanitizeWidths({ flows: 9999, res: 1, canvas: 500, bogus: 88 }, PANES), {
    flows: 380,
    res: 170,
    inspector: 300,
  });
  assert.deepEqual(sanitizeWidths({ flows: 'x', res: NaN, inspector: 333 }, PANES), {
    flows: 210,
    res: 250,
    inspector: 333,
  });
  assert.equal(splitStorageKey('orchestrate'), 'nx-nx-split-orchestrate');
});

test('fitPaneWidths: 容器够宽保持原值；够窄时压缩固定列、保住弹性列 min', () => {
  const widths = defaultWidths(PANES);
  // 固定列 760 + 3 条分隔线 + 弹性 min 320 = 1083
  assert.deepEqual(fitPaneWidths(widths, PANES, 1134), { flows: 210, res: 250, inspector: 300 });
  assert.deepEqual(fitPaneWidths(widths, PANES, 0), { flows: 210, res: 250, inspector: 300 });

  // 容器压到 1080：固定列总和最多 1080 - 3 - 320 = 757，三列按比例各让一点
  const tight = fitPaneWidths(widths, PANES, 1080);
  const fixedSum = tight.flows + tight.res + tight.inspector;
  assert.ok(fixedSum <= 757, `固定列总和 ${fixedSum} 不应超过 757`);
  assert.ok(tight.flows < 210 && tight.res < 250 && tight.inspector < 300);

  // 压缩按可缩空间比例分配：每列仍不低于自己的 min
  const narrower = fitPaneWidths(widths, PANES, 1000);
  const pane = (key) => PANES.find((p) => p.key === key);
  assert.ok(narrower.flows >= paneMin(pane('flows')));
  assert.ok(narrower.res >= paneMin(pane('res')));
  assert.ok(narrower.inspector >= paneMin(pane('inspector')));
  assert.ok(narrower.flows + narrower.res + narrower.inspector <= 1000 - 3 - 320);

  // 容器窄到固定列全压到 min 也放不下弹性列 min：固定列保持 min，不继续压爆
  const floor = fitPaneWidths(widths, PANES, 700);
  assert.deepEqual(floor, { flows: 150, res: 170, inspector: 220 });
});

test('resizeWithHandle: 固定|固定 两列之和不变，各自夹在 min/max', () => {
  const widths = defaultWidths(PANES);
  const next = resizeWithHandle(PANES, widths, 0, 60, { containerWidth: 1134 });
  assert.deepEqual(next, { flows: 270, res: 190 });
  assert.equal(next.flows + next.res, widths.flows + widths.res);

  // 拖过头：被右侧 res 的 min 拦住（250 -> 170 最多让出 80），flows 只到 290
  const farRight = resizeWithHandle(PANES, widths, 0, 999, { containerWidth: 1134 });
  assert.equal(farRight.flows + farRight.res, widths.flows + widths.res);
  assert.deepEqual(farRight, { flows: 290, res: 170 });

  const farLeft = resizeWithHandle(PANES, widths, 0, -999, { containerWidth: 1134 });
  assert.equal(farLeft.flows + farLeft.res, widths.flows + widths.res);
  assert.equal(farLeft.flows, 150);
  assert.equal(farLeft.res, 310);

  // 不改动无关列
  assert.deepEqual(Object.keys(next).sort(), ['flows', 'res']);
});

test('resizeWithHandle: 固定|弹性 与 弹性|固定 分别只改固定列，并给弹性列留 min', () => {
  const widths = { flows: 210, res: 250, inspector: 300 };
  // res | canvas（canvas 弹性 min 320）：容器 1134 => res 上限 = 1134 - 3 - 320 - (210+300) = 301
  const growRes = resizeWithHandle(PANES, widths, 1, 80, { containerWidth: 1134 });
  assert.deepEqual(growRes, { res: 301 });
  const shrinkRes = resizeWithHandle(PANES, widths, 1, -200, { containerWidth: 1134 });
  assert.deepEqual(shrinkRes, { res: 170 });

  // canvas | inspector（左弹性 min 320）：向右拖 => inspector 变窄；向左拖 => inspector 变宽到 max 或受容器限制
  const shrinkInspector = resizeWithHandle(PANES, widths, 2, 40, { containerWidth: 1134 });
  assert.deepEqual(shrinkInspector, { inspector: 260 });
  const growInspector = resizeWithHandle(PANES, widths, 2, -999, { containerWidth: 1134 });
  // 1134 - 3 - 320 - (210 + 250) = 351：容器先到顶，比 max 460 更紧
  assert.deepEqual(growInspector, { inspector: 351 });
  const roomyInspector = resizeWithHandle(PANES, widths, 2, -999, { containerWidth: 1400 });
  assert.deepEqual(roomyInspector, { inspector: 460 });
  const tightInspector = resizeWithHandle(PANES, widths, 2, -999, { containerWidth: 1200 });
  // 1200 - 3 - 320 - (210 + 250) = 417：容器不允许 inspector 长到 460，保住 canvas min
  assert.deepEqual(tightInspector, { inspector: 417 });

  // 不传 containerWidth 时按各自的 min/max 夹
  assert.deepEqual(resizeWithHandle(PANES, widths, 1, 999), { res: 420 });
});

test('resizeWithHandle: 非法分隔线序号或两侧都是弹性列时不动', () => {
  const widths = defaultWidths(PANES);
  assert.deepEqual(resizeWithHandle(PANES, widths, -1, 40), {});
  assert.deepEqual(resizeWithHandle(PANES, widths, 3, 40), {});
  const flexBoth = [{ key: 'a', min: 100 }, { key: 'b', min: 100 }];
  assert.deepEqual(resizeWithHandle(flexBoth, {}, 0, 40, { containerWidth: 800 }), {});
});

test('resetWithHandle: 只复位相邻两侧的固定列', () => {
  assert.deepEqual(resetWithHandle(PANES, 0), { flows: 210, res: 250 });
  assert.deepEqual(resetWithHandle(PANES, 1), { res: 250 });
  assert.deepEqual(resetWithHandle(PANES, 2), { inspector: 300 });
  assert.deepEqual(resetWithHandle(PANES, 9), {});
});
