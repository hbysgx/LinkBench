import { test, expect, type Page } from '@playwright/test';

/** tabs 版启动是空状态（无会话），先建一个会话让连接栏可见 */
async function ensureSession(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as any).rpc === 'function', { timeout: 10000 });
  if (await page.locator('#connection-bar').isVisible().catch(() => false)) return;
  const created = await page.evaluate(() => (window as any).rpc('new_session', { name: 'BleToolbarTest' }));
  await page.evaluate((n) => (window as any).openTab((window as any).findNode(n.node.id)), created);
  await expect(page.locator('#connection-bar')).toBeVisible({ timeout: 8000 });
}

test('BLE 搜索按钮文字不折行，纯图标按钮保持 26px 方块', async ({ page }) => {
  await ensureSession(page);
  await page.locator('[data-transport="ble"]').click();

  const scan = page.locator('#ble-scan-btn');
  await expect(scan).toBeVisible();

  const measure = () => scan.evaluate((el) => {
    const btn = el as HTMLElement;
    const box = btn.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      scrollWidth: btn.scrollWidth,
      clientWidth: btn.clientWidth,
      text: (btn.textContent || '').trim(),
    };
  });

  const idle = await measure();
  expect(idle.text).toBe('🔍 搜索');
  expect(idle.height).toBeLessThanOrEqual(28);            // 折行会撑到 40px 以上
  expect(idle.width).toBeGreaterThan(40);                 // 已按文案撑开，不再是 26px
  expect(idle.scrollWidth).toBeLessThanOrEqual(idle.clientWidth + 1);

  // 扫描中切换为「⏹ 停止」，同样不能折行
  await page.evaluate(() => (window as any).setBleScanUI?.('scanning'));
  const scanning = await measure();
  expect(scanning.text).toBe('⏹ 停止');
  expect(scanning.height).toBeLessThanOrEqual(28);
  expect(scanning.scrollWidth).toBeLessThanOrEqual(scanning.clientWidth + 1);

  // 纯图标按钮仍应是 26×26 的方块，不受修复影响
  const icon = await page.locator('#ble-uuid-btn').boundingBox();
  expect(icon?.width).toBeCloseTo(26, 0);
  expect(icon?.height).toBeCloseTo(26, 0);
});
