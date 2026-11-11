import { test, expect, type Page } from '@playwright/test';

/**
 * 双主题回归：浅色 / 深色 / 跟随系统。
 * 只验证主题机制与 token 生效，不创建会话数据（避免测试残留）。
 */
async function openApp(page: Page) {
  await page.goto('/');
  // 清掉上一用例可能残留的手动选择，然后重新加载，让首屏脚本按「跟随系统」初始化
  await page.evaluate(() => localStorage.removeItem('serial_tool_theme'));
  await page.reload();
  await page.waitForSelector('#theme-toggle');
  await page.waitForFunction(() => !!document.documentElement.dataset.theme);
}

async function themeState(page: Page) {
  return page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const btn = document.getElementById('theme-toggle')!;
    return {
      theme: document.documentElement.dataset.theme,
      mode: document.documentElement.dataset.themeMode,
      scheme: cs.colorScheme,
      icon: btn.textContent,
      tip: btn.title,
      accent: cs.getPropertyValue('--accent').trim(),
      bg2: cs.getPropertyValue('--bg2').trim(),
      onAccent: cs.getPropertyValue('--on-accent').trim(),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      stored: localStorage.getItem('serial_tool_theme'),
    };
  });
}

test('默认跟随系统，两套主题 token 互斥且切换无报错', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);

  const initial = await themeState(page);
  expect(initial.mode).toBe('auto');
  expect(initial.icon).toBe('◐');
  expect(initial.scheme).toBe(initial.theme);

  await page.evaluate(() => (window as any).applyTheme('light', false));
  await page.waitForTimeout(300); // 等 body 的 0.2s 颜色过渡结束再采样
  const light = await themeState(page);
  await page.evaluate(() => (window as any).applyTheme('dark', false));
  await page.waitForTimeout(300);
  const dark = await themeState(page);

  expect(light.theme).toBe('light');
  expect(dark.theme).toBe('dark');
  expect(light.accent).toBe('#3b5db5');
  expect(dark.accent).toBe('#7ea6ff');
  expect(light.bg2).not.toBe(dark.bg2);
  expect(light.bodyBg).not.toBe(dark.bodyBg);
  // 深色下实心按钮必须换成深色文字，否则亮蓝底白字不可读
  expect(dark.onAccent).toBe('#101623');
  expect(dark.scheme).toBe('dark');
  expect(errors).toEqual([]);
});

test('切换按钮三态循环并写入 localStorage', async ({ page }) => {
  await openApp(page);
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.click('#theme-toggle');
    const st = await themeState(page);
    seen.push(st.mode!);
    expect(st.stored).toBe(st.mode);
  }
  expect(seen).toEqual(['light', 'dark', 'auto', 'light']);
  await expect(page.locator('#theme-toggle')).toHaveAttribute('title', /浅色/);
});

test('刷新后保留手动选择的深色主题', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => (window as any).applyTheme('dark', false));
  expect((await themeState(page)).theme).toBe('dark');
  await page.reload();
  await page.waitForSelector('#theme-toggle');
  const after = await themeState(page);
  expect(after.theme).toBe('dark');
  expect(after.mode).toBe('dark');
  expect(after.icon).toBe('☾');
});

test('跟随系统时，系统偏好变化自动切换主题', async ({ page }) => {
  await openApp(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => (window as any).applyTheme('auto', false));
  expect((await themeState(page)).theme).toBe('dark');

  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  const st = await themeState(page);
  expect(st.theme).toBe('light');
  expect(st.mode).toBe('auto');
  expect(st.icon).toBe('◐');
});

test('深色下关键组件无浅色斑块', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => (window as any).applyTheme('dark', false));
  await page.waitForTimeout(300); // 等 0.2s 过渡结束
  const probe = await page.evaluate(() => {
    const bg = (sel: string) => {
      const e = document.querySelector(sel);
      return e ? getComputedStyle(e).backgroundColor : null;
    };
    const lum = (rgb: string) => {
      const m = rgb.match(/\d+/g);
      if (!m) return 0;
      return (Number(m[0]) + Number(m[1]) + Number(m[2])) / 3;
    };
    return {
      center: bg('#center-panel'),
      sidebar: bg('#session-sidebar'),
      preset: bg('#preset-panel'),
      header: bg('.pane-header'),
      primary: bg('.btn-primary'),
      toast: bg('.toast'),
      // 面板类必须全部是深色；主按钮是亮蓝强调色，单独判断
    };
  });
  for (const key of ['center', 'sidebar', 'preset', 'header', 'toast'] as const) {
    const rgb = probe[key];
    expect(rgb, `${key} 元素应存在`).not.toBeNull();
    const m = rgb!.match(/\d+/g)!;
    expect(Number(m[0]) + Number(m[1]) + Number(m[2]), `${key} 应为深色，实际 ${rgb}`).toBeLessThan(240);
  }
  expect(probe.primary).toBe('rgb(126, 166, 255)');
});
