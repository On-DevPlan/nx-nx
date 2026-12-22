// 主页面分栏（SplitLayout）E2E：模块间 1px 分隔线可拖改宽、落 localStorage、刷新保持，
// 双击/键盘复位；窄屏退回上下堆叠。编排页为主，顺手验脚本页与编排页的宽度互不串。
import { expect, test } from '@playwright/test';

const nav = (page) => page.locator('aside.side .side-nav');

async function paneWidth(page, key) {
  const box = await page.locator(`[data-testid="split-pane-${key}"]`).boundingBox();
  return box?.width ?? 0;
}

async function dragSep(page, testId, dx) {
  const sep = page.locator(`[data-testid="${testId}"]`);
  const sb = await sep.boundingBox();
  if (!sb) throw new Error(`找不到分隔线 ${testId}`);
  const x = sb.x + sb.width / 2;
  const y = sb.y + 160;
  await page.mouse.move(x, y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 12 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(150);
}

test('主页面分栏：拖分隔线改宽 / 持久化 / 双击与键盘复位 / 窄屏堆叠', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  const main = page.locator('main.content');

  // 四栏之间三条可拖分隔线（画布是弹性主栏）
  await expect(main.locator('[data-split="orchestrate"]')).toHaveCount(1);
  await expect(main.locator('.split-sep')).toHaveCount(3);
  await expect(page.getByRole('separator', { name: '调整「资源」与「画布」的列宽' })).toBeVisible();

  // 拖「资源 | 画布」分隔线向右 60px：资源变宽、画布让出同样的空间
  const res0 = await paneWidth(page, 'res');
  const canvas0 = await paneWidth(page, 'canvas');
  await dragSep(page, 'split-sep-res-canvas', 60);
  const res1 = await paneWidth(page, 'res');
  const canvas1 = await paneWidth(page, 'canvas');
  expect(res1).toBeGreaterThan(res0 + 40);
  expect(canvas1).toBeLessThan(canvas0 - 40);
  expect(Math.abs(res1 - res0 - (canvas0 - canvas1))).toBeLessThan(3);

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('nx-nx-split-orchestrate') ?? '{}'),
  );
  expect(Math.round(stored.res)).toBe(Math.round(res1));

  // 刷新后仍是拖出来的列宽
  await page.reload();
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  await expect(main.locator('[data-split="orchestrate"]')).toHaveCount(1);
  expect(Math.abs((await paneWidth(page, 'res')) - res1)).toBeLessThan(3);

  // 键盘也能调：聚焦分隔线，←/→ 每次 16px
  const sep = page.locator('[data-testid="split-sep-res-canvas"]');
  await sep.focus();
  const beforeKey = await paneWidth(page, 'res');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  expect(await paneWidth(page, 'res')).toBeLessThan(beforeKey - 20);
  await page.keyboard.press('ArrowRight');
  expect(await paneWidth(page, 'res')).toBeGreaterThan(beforeKey - 24);

  // 双击分隔线：回到默认宽度（不是留在临时值）
  await sep.dblclick();
  expect(Math.abs((await paneWidth(page, 'res')) - 250)).toBeLessThan(3);

  // 「编排 | 资源」两侧都是固定列：一起变、两列之和不变
  const flows0 = await paneWidth(page, 'flows');
  const res2 = await paneWidth(page, 'res');
  await dragSep(page, 'split-sep-flows-res', 30);
  const flows1 = await paneWidth(page, 'flows');
  const res3 = await paneWidth(page, 'res');
  expect(flows1).toBeGreaterThan(flows0 + 15);
  expect(res3).toBeLessThan(res2 - 15);
  expect(Math.abs(flows1 + res3 - (flows0 + res2))).toBeLessThan(3);

  // 脚本页独立一套列宽：不继承编排页的 localStorage，也不互相覆盖
  await nav(page).getByRole('button', { name: '脚本', exact: true }).click();
  await expect(main.locator('[data-split="script"]')).toHaveCount(1);
  await expect(main.locator('.split-sep')).toHaveCount(2);
  expect(Math.abs((await paneWidth(page, 'list')) - 220)).toBeLessThan(3);
  const side0 = await paneWidth(page, 'side');
  await dragSep(page, 'split-sep-editor-side', 40);
  expect(await paneWidth(page, 'side')).toBeLessThan(side0 - 25);
  const scriptStored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('nx-nx-split-script') ?? '{}'),
  );
  expect(Math.round(scriptStored.side)).toBeLessThan(Math.round(side0));

  // 窄屏（<=1100）：分隔线隐藏，模块上下堆叠且不横向溢出
  await page.setViewportSize({ width: 980, height: 900 });
  await page.waitForTimeout(300);
  await expect(page.locator('.split-sep').first()).toBeHidden();
  const box = await page.locator('[data-testid="split-pane-editor"]').boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(600);
  const overflowX = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflowX).toBeLessThanOrEqual(1);
});
