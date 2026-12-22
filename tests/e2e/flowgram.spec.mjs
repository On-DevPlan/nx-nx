// FlowGram 画布交互专项：删边 / 端口拖线重连 / 单链保护 / 节点间变量传递。
// 单独一个 spec 文件，避免面板主用例的定位器互相干扰。
import { expect, test } from '@playwright/test';

function nav(page) {
  return page.locator('aside.side .side-nav');
}

/** 在节点端口之间拖线（按住 source 端口中心拖到 target 端口中心再松手）。 */
async function dragPort(page, fromId, toId) {
  const from = await page.locator(`[data-port-entity-id="${fromId}"]`).boundingBox();
  const to = await page.locator(`[data-port-entity-id="${toId}"]`).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(500);
}

/** 取第 idx 条连线曲线上的真实屏幕坐标（SVG 包围盒中点可能落在曲线外）。 */
async function linePoint(page, idx = 0, frac = 0.5) {
  return page.evaluate(
    ([i, f]) => {
      const el = document.querySelectorAll('.gedit-flow-activity-edge svg path')[i];
      const pt = el.getPointAtLength(el.getTotalLength() * f);
      const m = el.getScreenCTM();
      return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f };
    },
    [idx, frac],
  );
}

test('FlowGram 画布：删边 / 拖端口重连 / 单链保护 / 变量落盘', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  const main = page.locator('main.content');

  await page.getByPlaceholder('新编排名（字母/数字/-_）').fill('e2e-fg');
  await main.getByRole('button', { name: '新建' }).click();
  await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  await expect(page.locator('.oc-node')).toHaveCount(2);
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(1);

  // FlowGram 底座与工具条（coze 同款）
  await expect(page.locator('[data-testid="sdk.workflow.canvas"]')).toHaveCount(1);
  await expect(page.locator('.oc-fg-toolbar')).toHaveCount(1);
  await expect(page.locator('.oc-fg-minimap')).toHaveCount(1);

  // 点边路径中点选中，按 FlowGram 的 Delete 快捷键只删边。
  // 拖动前先等画布完成 fitView，路径坐标才稳定。
  await page.waitForTimeout(800);
  const pathBox = await page.evaluate(() => {
    const el = document.querySelector('.gedit-flow-activity-edge svg path');
    // SVG 曲线的包围盒中点可能落在曲线外；用 getPointAtLength 取曲线上的真实点。
    const pt = el.getPointAtLength(el.getTotalLength() * 0.5);
    const m = el.getScreenCTM();
    return {
      x: m.a * pt.x + m.c * pt.y + m.e,
      y: m.b * pt.x + m.d * pt.y + m.f,
    };
  });
  await page.mouse.click(pathBox.x, pathBox.y);
  await page.waitForTimeout(300);
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(0);
  await expect(page.locator('.oc-node')).toHaveCount(2);

  // 输出端口拖到输入端口：重新连成单链（拖到目标后稍等再松手，给 FlowGram 端口命中一帧）
  const from = await page.locator('[data-port-entity-id="port_output_n1_"]').boundingBox();
  const to = await page.locator('[data-port-entity-id="port_input_n2_"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(1);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2');

  // 重复连线：core 的单链校验拒绝并提示。重连后画布可能重新 fitView，端口坐标要重取。
  const from2 = await page.locator('[data-port-entity-id="port_output_n1_"]').boundingBox();
  const to2 = await page.locator('[data-port-entity-id="port_input_n2_"]').boundingBox();
  await page.mouse.move(from2.x + from2.width / 2, from2.y + from2.height / 2);
  await page.mouse.down();
  await page.mouse.move(to2.x + to2.width / 2, to2.y + to2.height / 2, { steps: 25 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  // canAddLine 在拖线的 hover 阶段就校验，所以松手前就应有提示；
  // 同一原因可能连续触发多次，任一 banner 命中即可。
  await expect(page.locator('.semi-banner').filter({ hasText: '连线已存在' }).first()).toBeVisible();

  // 资源搜索
  await page.getByPlaceholder('筛资源（名称 / 描述）').fill('rivexport');
  await expect(page.locator('.oc-res-item', { hasText: 'sync-nx-skills' })).toHaveCount(0);
  await page.getByPlaceholder('筛资源（名称 / 描述）').fill('');

  // 流程变量落盘
  await page.locator('.oc-vars-head').getByRole('button').click();
  await page.getByLabel('变量名').fill('outDir');
  await page.getByLabel('变量名').press('Enter');
  await page.getByLabel('变量 outDir 的值').fill('{{cwd}}/out');
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.oc-canvas-card')).not.toContainText('未保存');
  await page.reload();
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  await expect(page.getByLabel('变量 outDir 的值')).toHaveValue('{{cwd}}/out');

  // 选中节点按 Delete：链路接回去（只删节点，连线随之消失）
  await page.locator('.oc-node[data-node-id="n1"]').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('.oc-node')).toHaveCount(1);
});

test('FlowGram 画布：节点间变量传递实测（内置案例 variable-pass）', async ({ page }) => {
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  await page.locator('.oc-flows').getByText('variable-pass').click();
  await expect(page.locator('.oc-node')).toHaveCount(3);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2 → n3');

  // 面板里能看到「可用变量」：下游节点引用上游输出
  await page.locator('.oc-node[data-node-id="n2"]').click();
  await expect(page.locator('.oc-var-refs')).toContainText('{{n1.token}}');

  await page.locator('main.content').getByRole('button', { name: '运行' }).click();
  // Popconfirm 的确认按钮
  await page.getByRole('button', { name: '运行', exact: true }).last().click();
  await expect(page.locator('.oc-run-panel')).toContainText('运行完成', { timeout: 90_000 });
  await expect(page.getByTestId('run-outputs-n1')).toContainText('n1.token');
  await expect(page.getByTestId('run-outputs-n2')).toContainText('tok-42');
  await page.screenshot({ path: '.tool/present/49/e2e-variable-pass.png', fullPage: true });
});

test('FlowGram 画布：拖线重排单链 / 反向拖端口 / 拖线落空不删线', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/');
  await nav(page).getByRole('button', { name: '编排', exact: true }).click();
  const main = page.locator('main.content');

  // 空画布给出操作提示，避免用户找不到从哪儿开始
  await page.getByPlaceholder('新编排名（字母/数字/-_）').fill('e2e-fg-drag');
  await main.getByRole('button', { name: '新建' }).click();
  await expect(page.locator('[data-testid="oc-fg-empty"]')).toContainText('添加节点');
  for (let i = 0; i < 3; i += 1) {
    await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  }
  await expect(page.locator('.oc-node')).toHaveCount(3);
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="oc-fg-hint"]')).toContainText('拖圆点连线');
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2 → n3');
  await page.waitForTimeout(800);

  // 拖已连好的端口：n1 输出 → n3 输入，把 n3 挪到 n1 后面（单链重排，不是报错）
  await dragPort(page, 'port_output_n1_', 'port_input_n3_');
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(2);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n3 → n2');

  // 拖已有连线到空白处：原线保留，不会「拖一下就没了」
  const mid = await linePoint(page, 0, 0.5);
  await page.mouse.move(mid.x, mid.y);
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.mouse.move(mid.x + 140, mid.y + 120, { steps: 15 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(2);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n3 → n2');
  // 保存：别给后续用例留下一堆 0 节点的空编排
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.oc-canvas-card')).not.toContainText('未保存');

  // 反向拖端口：从输入端口拖到输出端口也能连线
  await page.getByPlaceholder('新编排名（字母/数字/-_）').fill('e2e-fg-rev');
  await main.getByRole('button', { name: '新建' }).click();
  for (let i = 0; i < 2; i += 1) {
    await page.locator('.oc-res-item', { hasText: 'sync-nx-skills' }).getByRole('button').click();
  }
  await expect(page.locator('.oc-node')).toHaveCount(2);
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(1);
  await page.waitForTimeout(800);
  const cut = await linePoint(page, 0, 0.5);
  await page.mouse.click(cut.x, cut.y);
  await page.waitForTimeout(300);
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(0);

  await dragPort(page, 'port_input_n2_', 'port_output_n1_');
  await expect(page.locator('[data-testid="sdk.workflow.canvas.line"]')).toHaveCount(1);
  await expect(page.locator('.oc-chain')).toContainText('n1 → n2');
  await main.getByRole('button', { name: '保存' }).click();
  await expect(page.locator('.oc-canvas-card')).not.toContainText('未保存');

  await page.screenshot({ path: '.tool/present/56/e2e-drag-line.png' });
});
