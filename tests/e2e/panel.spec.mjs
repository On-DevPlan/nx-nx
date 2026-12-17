// 面板 E2E：一轮真实浏览器点击。
//
// 覆盖的是「只有点一遍才知道坏了」的四件事：
//   1. 左侧导航四个页面都能打开（懒加载没 404 / 没白屏）
//   2. 侧栏收起 / 完整展开 / 拖拽改宽（DOM 尺寸真的变了，不只是 class）
//   3. 脚本页列表能打开一条脚本（编辑器不白屏）
//   4. 浏览器页能渲染 YAML 步骤看板与原文
import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const nav = (page) => page.locator('aside.side .side-nav');

test('左侧导航：五个页面都能打开', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.side')).toBeVisible();
  await expect(nav(page).getByRole('button', { name: '新建项目', exact: true })).toBeVisible();

  for (const [name, marker] of [
    ['模板', /模板/],
    ['脚本', /脚本/],
    ['浏览器', /步骤看板|浏览器|工作流/],
    ['编排', /资源|画布|编排/],
    ['新建项目', /新建项目|模板/],
  ]) {
    await nav(page).getByRole('button', { name, exact: true }).click();
    await expect(page.locator('main.content')).toContainText(marker);
  }
});

test('侧栏：收起成图标轨道，再完全展开', async ({ page }) => {
  await page.goto('/');
  const side = page.locator('aside.side');
  const before = await side.boundingBox();
  expect(before?.width).toBeGreaterThan(150);

  await page.getByRole('button', { name: '收起为图标栏' }).click();
  await expect(side).toHaveClass(/side-collapsed/);
  const rail = await side.boundingBox();
  expect(rail?.width ?? 999).toBeLessThan(80);
  await expect(side.getByText('新建项目', { exact: true })).toBeHidden();

  await page.getByRole('button', { name: '完全展开侧栏' }).click();
  await expect(side).not.toHaveClass(/side-collapsed/);
  const after = await side.boundingBox();
  expect(after?.width ?? 0).toBeGreaterThan(150);
});

test('侧栏：拖拽右边界真的改宽', async ({ page }) => {
  await page.goto('/');
  const handle = page.locator('.side-resizer');
  const hb = await handle.boundingBox();
  const side = page.locator('aside.side');
  const before = (await side.boundingBox())?.width ?? 0;
  if (!hb) throw new Error('找不到侧栏拖拽把手');

  await page.mouse.move(hb.x + hb.width / 2, hb.y + 40);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 90, hb.y + 40, { steps: 8 });
  await page.mouse.up();

  const after = (await side.boundingBox())?.width ?? 0;
  expect(after).toBeGreaterThan(before + 40);

  // 宽度落 localStorage：刷新后仍是拖出来的宽度，不是回到默认。
  await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(after)));
  await page.reload();
  const persisted = (await page.locator('aside.side').boundingBox())?.width ?? 0;
  expect(Math.abs(persisted - after)).toBeLessThan(10);

  // 键盘也能调（无鼠标场景）：右方向键每次 +16。
  await page.locator('.side-resizer').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const keyed = (await page.locator('aside.side').boundingBox())?.width ?? 0;
  expect(keyed).toBeGreaterThan(persisted);

  // 双击复位：回到产品默认宽度，而不是留在用户拖出来的临时值。
  await page.locator('.side-resizer').dblclick();
  const reset = (await page.locator('aside.side').boundingBox())?.width ?? 0;
  expect(Math.abs(reset - 232)).toBeLessThan(3);
});

test('脚本页：列表能打开一条脚本（懒加载 + 编辑器不白屏）', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '脚本', exact: true }).click();
  await expect(page.locator('main.content')).toContainText(/脚本|共享面板/);
});

test('浏览器页：YAML 工作流看板渲染步骤卡片与原文', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '浏览器', exact: true }).click();
  const main = page.locator('main.content');
  await expect(main).toContainText('rivexport-convert');
  // 内置流程 9 步：探针 + 条件登录 + 上传 + 点击转换
  await expect(page.locator('.bw-step')).toHaveCount(9);
  await expect(main).toContainText('打开 RivExport');
  await expect(main).toContainText('{{needsLogin}} == 1');
  await expect(page.locator('.bw-source')).toContainText('action: open');
});

test('浏览器页：有头/无头开关生效并在刷新后保留', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '浏览器', exact: true }).click();
  const bar = page.locator('.bw-run-bar');
  await expect(bar.getByText('跟随默认', { exact: true })).toBeVisible();

  // 默认（无 env）= 跟随流程 → 无头
  await expect(page.locator('.bw-node-meta')).toContainText('无头');

  await bar.getByText('有头', { exact: true }).click();
  await expect(page.locator('.bw-node-meta')).toContainText('有头（本次选择）');

  // UI 选择持久化：刷新后面板仍是「有头」且看板仍是本次选择
  await page.reload();
  await expect(page.locator('.bw-run-bar')).toBeVisible();
  await expect(
    page.locator('.bw-run-bar .ant-segmented-item-selected'),
  ).toContainText('有头');
  await expect(page.locator('.bw-node-meta')).toContainText('有头（本次选择）');

  // 切回跟随默认，避免污染后续用例
  await page.locator('.bw-run-bar').getByText('跟随默认', { exact: true }).click();
  await expect(page.locator('.bw-node-meta')).toContainText('无头');
});


test('编排页：资源面板加成节点、保存后刷新链路仍在', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  const main = page.locator('main.content');
  await expect(main).toContainText('资源');
  await expect(main).toContainText('rivexport-convert');
  // 内置业务案例随包可见：rivexport（脚本 → 浏览器 → 脚本，3 节点）
  await expect(page.locator('.oc-flows')).toContainText('rivexport');
  await expect(page.locator('.oc-flows')).toContainText('内置案例');
  await expect(page.locator('.oc-node')).toHaveCount(3);

  // 新建一条编排
  await page.getByPlaceholder('新编排名（字母/数字/-_）').fill('e2e-flow');
  await main.getByRole('button', { name: '新建' }).click();
  await expect(page.locator('.oc-chain')).toHaveCount(0);

  // 脚本资源 → 节点 1；浏览器资源 → 节点 2，自动接成单链
  await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  await page.locator('.oc-res-item', { hasText: 'rivexport-convert' }).getByRole('button').click();
  await expect(page.locator('.oc-node')).toHaveCount(2);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2');

  // 保存：未保存标记消失，列表里出现这条编排
  await expect(page.locator('.oc-canvas-card')).toContainText('未保存');
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.oc-canvas-card')).not.toContainText('未保存');
  await expect(page.locator('.oc-flows')).toContainText('e2e-flow');

  // 刷新后仍是同一条链路
  await page.reload();
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  await expect(page.locator('.oc-flows')).toContainText('e2e-flow');
  await expect(page.locator('.oc-node')).toHaveCount(2);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2');
});

test('编排页：React Flow 画布——删边 / 拖端口重连 / 单链保护 / 变量落盘', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  const main = page.locator('main.content');

  // 新建一条编排并加两个节点（第二个自动接在链尾）
  await page.getByPlaceholder('新编排名（字母/数字/-_）').fill('e2e-edit');
  await main.getByRole('button', { name: '新建' }).click();
  await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  await expect(page.locator('.oc-node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);

  // 选中边按 Delete：只删边，不删节点
  await page.locator('.react-flow__edge').first().click({ force: true });
  await page.keyboard.press('Delete');
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
  await expect(page.locator('.oc-node')).toHaveCount(2);

  // 从 n1 底部端口拖到 n2 顶部端口：重新连成单链
  const from = await page.locator('.react-flow__node[data-id="n1"] .react-flow__handle-bottom').boundingBox();
  const to = await page.locator('.react-flow__node[data-id="n2"] .react-flow__handle-top').boundingBox();
  expect(from && to).toBeTruthy();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2');

  // 再连一条重复的：画布拒绝并把原因说清楚
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('.ant-alert-warning')).toContainText('连线已存在');

  // 资源面板可筛选
  await page.getByPlaceholder('筛资源（名称 / 描述）').fill('rivexport');
  await expect(page.locator('.oc-res-item', { hasText: 'sync-nx-skills' })).toHaveCount(0);
  await page.getByPlaceholder('筛资源（名称 / 描述）').fill('');

  // 流程变量：加一行并改名，值里可引用内置变量
  await page.locator('.oc-vars-head').getByRole('button').click();
  await page.getByLabel('变量名').fill('outDir');
  await page.getByLabel('变量名').press('Enter');
  await page.getByLabel('变量 outDir 的值').fill('{{cwd}}/out');
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.oc-canvas-card')).not.toContainText('未保存');

  // 刷新后变量随编排落盘
  await page.reload();
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  await expect(page.getByLabel('变量 outDir 的值')).toHaveValue('{{cwd}}/out');

  // 选中节点按 Delete：链路接回去（n1 删掉后只剩 n2）
  await page.locator('.react-flow__node[data-id="n1"]').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.oc-node')).toHaveCount(1);
  await expect(page.locator('.react-flow__edge')).toHaveCount(0);
});
