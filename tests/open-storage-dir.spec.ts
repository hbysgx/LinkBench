import { test, expect, type Page } from '@playwright/test';

const BTN = '.pane-footer button[title="打开存储目录"]';
const STICKY = '#toast.show.toast-sticky';

/** 覆盖页面 rpc，只拦截 open_config_dir，其余走真实实现 */
async function mockOpenConfigDir(page: Page, result: unknown) {
  await page.evaluate((mocked) => {
    const original = (window as any).rpc;
    (window as any).rpc = async (method: string, params: any) =>
      method === 'open_config_dir' ? mocked : original(method, params);
  }, result);
}

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator(BTN)).toBeVisible();
});

test('无法打开目录时提示常驻，且可一键复制路径', async ({ page }) => {
  const fakePath = '/Users/demo/.serial_tool';
  await mockOpenConfigDir(page, {
    path: fakePath,
    sessionsPath: '/Users/demo/.serial_tool/sessions',
    opened: false,
    reason: '沙箱限制',
  });

  await page.locator(BTN).click();
  await expect(page.locator(STICKY)).toBeVisible();
  await expect(page.locator('#toast')).toContainText('无法自动打开目录');
  await expect(page.locator('#toast')).toContainText('沙箱限制');
  await expect(page.locator('.toast-path-text')).toHaveText(fakePath);

  // 常驻：超过普通 toast 的 2.5s 生命周期后仍然可见
  await page.waitForTimeout(3200);
  await expect(page.locator(STICKY)).toBeVisible();

  await page.locator('#toast-copy-path').click();
  await expect(page.locator('#toast-copy-path')).toHaveText('已复制 ✓');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(fakePath);

  await page.locator('.toast-close').click();
  await expect(page.locator('#toast')).not.toHaveClass(/show/);
});

test('系统成功打开目录时只显示短暂提示', async ({ page }) => {
  await mockOpenConfigDir(page, {
    path: '/Users/demo/.serial_tool',
    sessionsPath: '/Users/demo/.serial_tool/sessions',
    opened: true,
  });

  await page.locator(BTN).click();
  await expect(page.locator('#toast')).toHaveText('已打开存储目录');
  await expect(page.locator('#toast')).not.toHaveClass(/toast-sticky/);
  await page.waitForTimeout(3000);
  await expect(page.locator('#toast')).not.toHaveClass(/show/);
});

test('RPC 异常时常驻显示错误，不出现空复制按钮', async ({ page }) => {
  await page.evaluate(() => {
    const original = (window as any).rpc;
    (window as any).rpc = async (method: string, params: any) => {
      if (method === 'open_config_dir') throw new Error('服务未连接');
      return original(method, params);
    };
  });

  await page.locator(BTN).click();
  await expect(page.locator(STICKY)).toBeVisible();
  await expect(page.locator('#toast')).toContainText('获取存储目录失败：服务未连接');
  await expect(page.locator('#toast-copy-path')).toHaveCount(0);
  await expect(page.locator('.toast-close')).toBeVisible();
});

test('后端 open_config_dir 返回 path / sessionsPath / opened 字段', async ({ page }) => {
  const res = await page.evaluate(() => (window as any).rpc('open_config_dir', {}));
  expect(typeof res.path).toBe('string');
  expect(res.path.length).toBeGreaterThan(0);
  expect(typeof res.sessionsPath).toBe('string');
  expect(typeof res.opened).toBe('boolean');
  if (!res.opened) expect(typeof res.reason).toBe('string');
});
