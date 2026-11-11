import { test, expect, type Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

/**
 * UI 原型全流程 e2e（逐步截图）。
 * 目标：走完原型的每一个可交互环节，每一步都产出截图 + 断言，
 * 任一环节失败也先截图再继续，最终汇总为 steps.json。
 */

const OUT = '/tmp/serial_ui_e2e';
const PROTO = 'file://' + path.resolve('design/ui-prototype.html');

type StepResult = { slug: string; label: string; ok: boolean; error?: string; shot: string };

test('UI 原型全流程走查（每步截图）', async ({ page }) => {
  fs.mkdirSync(OUT, { recursive: true });
  // 清理上一轮残留（步骤数变化会让旧编号图过时）
  for (const f of fs.readdirSync(OUT)) {
    if (f.endsWith('.png') || f === 'steps.json') {
      try { fs.unlinkSync(path.join(OUT, f)); } catch {}
    }
  }
  const results: StepResult[] = [];
  let idx = 0;

  async function step(slug: string, label: string, fn: () => Promise<void>) {
    idx += 1;
    const name = String(idx).padStart(2, '0') + '-' + slug;
    const shot = path.join(OUT, name + '.png');
    try {
      await fn();
      await page.waitForTimeout(180);
      await page.screenshot({ path: shot });
      results.push({ slug, label, ok: true, shot });
    } catch (e: any) {
      try { await page.screenshot({ path: shot }); } catch {}
      results.push({ slug, label, ok: false, error: String(e?.message || e), shot });
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(PROTO);
  await page.waitForSelector('#themeBtn');

  await step('load-light', '初始加载（浅色主题）', async () => {
    await page.evaluate(() => {
      try { localStorage.setItem('stui-theme', 'light'); } catch {}
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await expect(page.locator('.brand-name')).toHaveText('Serialport');
    await expect(page.locator('#statusText')).toHaveText('未连接');
    await expect(page.locator('.log-row')).toHaveCount(9);
    await expect(page.locator('#sbLines')).toContainText('9 行');
  });

  await step('theme-dark', '切换为深色主题', async () => {
    await page.click('#themeBtn');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe('rgb(14, 17, 23)');
  });

  await step('transport-ble', '切换传输层 → 蓝牙', async () => {
    await page.click('[data-transport="ble"]');
    await expect(page.locator('[data-cfg="ble"]')).toBeVisible();
    await expect(page.locator('[data-cfg="serial"]')).toBeHidden();
    await expect(page.locator('[data-cfg="tcp"]')).toBeHidden();
    await expect(page.locator('#sbPortSeg')).toContainText('BLE');
  });

  await step('transport-tcp', '切换传输层 → TCP/IP', async () => {
    await page.click('[data-transport="tcp"]');
    await expect(page.locator('[data-cfg="tcp"]')).toBeVisible();
    await expect(page.locator('[data-cfg="ble"]')).toBeHidden();
    await expect(page.locator('#sbPortSeg')).toContainText('TCP');
  });

  await step('transport-serial', '切回串口', async () => {
    await page.click('[data-transport="serial"]');
    await expect(page.locator('[data-cfg="serial"]')).toBeVisible();
    await expect(page.locator('#sbPortSeg')).toContainText('115200');
  });

  await step('connect', '连接设备（状态胶囊 / 运行时长 / 按钮变红）', async () => {
    await page.click('#connectBtn');
    await expect(page.locator('#statusText')).toHaveText('已连接');
    await expect(page.locator('#connectLabel')).toHaveText('断开');
    await expect(page.locator('#runtime')).toBeVisible();
    await expect(page.locator('#connectBtn')).toHaveClass(/btn-danger/);
    await expect(page.locator('#sbState')).toHaveText('已连接');
  });

  await step('send-text', '发送文本（TX 写入 + 计数器增长）', async () => {
    const before = await page.locator('.log-row').count();
    await page.fill('#sendInput', 'AT+GMR');
    await page.click('#sendBtn');
    await expect(page.locator('.log-row')).toHaveCount(before + 1);
    await expect(page.locator('.log-row').last()).toHaveClass(/tx/);
    await expect(page.locator('#sendInput')).toHaveValue('');
  });

  await step('rx-echo', '等待模拟 RX 回显', async () => {
    await expect(page.locator('.log-row').last()).toHaveClass(/rx/, { timeout: 3000 });
    await expect(page.locator('#rxCount')).not.toHaveText('0');
  });

  await step('view-hex', '日志视图 → HEX', async () => {
    await page.click('#viewSwitch [data-view="hex"]');
    await expect(page.locator('.log-row').first().locator('.log-body')).toContainText('41 54 2B');
  });

  await step('view-mixed', '日志视图 → 混合（ASCII + HEX）', async () => {
    await page.click('#viewSwitch [data-view="mixed"]');
    const body = page.locator('.log-row').first().locator('.log-body');
    await expect(body).toContainText('AT+GMR');
    await expect(body).toContainText('41 54 2B');
  });

  await step('view-text-restore', '日志视图 → 恢复 Text', async () => {
    await page.click('#viewSwitch [data-view="text"]');
    await expect(page.locator('.log-row').first().locator('.log-body')).not.toContainText('41 54 2B');
  });

  await step('timestamp-off', '关闭时间戳显示', async () => {
    await page.click('#tsBtn');
    await expect(page.locator('#tsBtn')).not.toHaveClass(/on/);
    const ts = await page.locator('.log-row').first().locator('.log-ts').textContent();
    expect((ts || '').trim()).toBe('');
  });

  await step('timestamp-on', '重新开启时间戳', async () => {
    await page.click('#tsBtn');
    await expect(page.locator('#tsBtn')).toHaveClass(/on/);
    const ts = await page.locator('.log-row').first().locator('.log-ts').textContent();
    expect((ts || '').trim()).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3}$/);
  });

  await step('autoscroll-off', '暂停自动滚动', async () => {
    await page.click('#autoscrollBtn');
    await expect(page.locator('#autoscrollBtn')).not.toHaveClass(/on/);
  });

  await step('filter', '按关键字过滤日志', async () => {
    const all = await page.locator('.log-row').count();
    await page.fill('#logFilter', 'TP-LINK');
    await expect(page.locator('.log-row')).toHaveCount(1);
    expect(all).toBeGreaterThan(1);
    await expect(page.locator('.log-row').first()).toContainText('TP-LINK');
  });

  await step('filter-clear', '清空过滤条件', async () => {
    await page.fill('#logFilter', '');
    const n = await page.locator('.log-row').count();
    expect(n).toBeGreaterThan(1);
  });

  await step('clear-log', '清屏（行数 / 计数器归零）', async () => {
    await page.click('#clearBtn');
    await expect(page.locator('#sbLines')).toContainText('0 行');
    await expect(page.locator('#rxCount')).toHaveText('0');
    await expect(page.locator('#txCount')).toHaveText('0');
    await expect(page.locator('.log-row')).toHaveCount(0);
  });

  await step('preset-send', '点击预设指令发送（Toast + TX）', async () => {
    await page.locator('.preset-cmd').first().click();
    await expect(page.locator('.toast').filter({ hasText: '已发送' })).toBeVisible();
    await expect(page.locator('.log-row')).toHaveCount(1);
    await expect(page.locator('.log-row').first()).toHaveClass(/tx/);
    await expect(page.locator('.log-row').first()).toContainText('AT+GMR');
  });

  await step('preset-search', '搜索预设指令', async () => {
    await page.click('#presetSearchToggle');
    await page.fill('#presetSearch', 'Modbus');
    await expect(page.locator('.preset-cmd')).toHaveCount(2);
    await expect(page.locator('.preset-group-head').filter({ hasText: 'Modbus' })).toHaveCount(1);
  });

  await step('preset-add', '新建预设（内联表单）', async () => {
    await page.fill('#presetSearch', '');
    await page.click('#presetAddBtn');
    await expect(page.locator('#presetForm')).toBeVisible();
    await page.fill('#pfName', '自定义测试');
    await page.fill('#pfPayload', 'AA BB CC');
    await page.click('#pfOk');
    await expect(page.locator('#presetForm')).toHaveCount(0);
    await expect(page.locator('.preset-cmd').filter({ hasText: '自定义测试' })).toHaveCount(1);
  });

  await step('preset-import', '导入预设（JSON 文件）', async () => {
    await page.setInputFiles('#presetFileInput', {
      name: 'presets.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        groups: [{ group: '导入组', items: [
          { name: '导入指令A', payload: 'AT+IMPORT' },
          { name: '导入指令B', payload: 'AA BB' }
        ] }]
      }), 'utf8')
    });
    await expect(page.locator('.toast').filter({ hasText: '已导入 2 条预设' })).toBeVisible();
    await expect(page.locator('.preset-cmd').filter({ hasText: '导入指令A' })).toHaveCount(1);
    await expect(page.locator('.preset-cmd').filter({ hasText: '导入指令B' })).toHaveCount(1);
    await expect(page.locator('.preset-group-head').filter({ hasText: '导入组' })).toHaveCount(1);
  });

  await step('preset-import-invalid', '导入非法 JSON（错误提示）', async () => {
    await page.setInputFiles('#presetFileInput', {
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ not valid json ', 'utf8')
    });
    await expect(page.locator('.toast').filter({ hasText: '导入失败' })).toBeVisible();
  });

  await step('error-toast-sticky', '错误 Toast 常驻，需手动关闭', async () => {
    await page.waitForTimeout(3000); // 超过普通 toast 2.2s 的自动消失时限
    await expect(page.locator('.toast').filter({ hasText: '导入失败' })).toBeVisible();
    await page.locator('.toast-x').click();
    await expect(page.locator('.toast').filter({ hasText: '导入失败' })).toHaveCount(0);
  });

  await step('tcp-client-session', 'TCP 客户端会话：连接并收发', async () => {
    if ((await page.locator('#statusText').textContent()) === '已连接') {
      await page.click('#connectBtn');
      await expect(page.locator('#statusText')).toHaveText('未连接');
    }
    await page.locator('.tree-row', { hasText: 'TCP 客户端 · 本地' }).click();
    await expect(page.locator('[data-cfg="tcp"]')).toBeVisible();
    await expect(page.locator('#tcpModeSwitch [data-tcpmode="client"]')).toHaveClass(/active/);
    await expect(page.locator('[data-tcpfields="server"]').first()).toBeHidden();
    await expect(page.locator('#sbPortSeg')).toContainText('TCP 客户端');
    await page.click('#connectBtn');
    await expect(page.locator('#statusText')).toHaveText('已连接');
    const before = await page.locator('.log-row').count();
    await page.fill('#sendInput', 'PING');
    await page.click('#sendBtn');
    await expect(page.locator('.log-row')).toHaveCount(before + 1);
    await expect(page.locator('.log-row').last()).toHaveClass(/tx/);
    await expect(page.locator('.log-row').last()).toHaveClass(/rx/, { timeout: 3000 });
  });

  await step('tcp-server-session', 'TCP 服务端会话：监听并收发', async () => {
    await page.click('#connectBtn');
    await expect(page.locator('#statusText')).toHaveText('未连接');
    await page.locator('.tree-row', { hasText: 'TCP 服务端 · 8888' }).click();
    await expect(page.locator('#tcpModeSwitch [data-tcpmode="server"]')).toHaveClass(/active/);
    await expect(page.locator('[data-tcpfields="server"]').first()).toBeVisible();
    await expect(page.locator('#tcpListen')).toBeVisible();
    await expect(page.locator('#sbPortSeg')).toContainText('TCP 服务端');
    await page.click('#connectBtn');
    await expect(page.locator('#statusText')).toHaveText('已连接');
    const before = await page.locator('.log-row').count();
    await page.fill('#sendInput', 'HELLO');
    await page.click('#sendBtn');
    await expect(page.locator('.log-row')).toHaveCount(before + 1);
    await expect(page.locator('.log-row').last()).toHaveClass(/rx/, { timeout: 3000 });
  });

  await step('disconnect', '断开连接（状态回落）', async () => {
    await page.click('#connectBtn');
    await expect(page.locator('#statusText')).toHaveText('未连接');
    await expect(page.locator('#connectLabel')).toHaveText('连接');
    await expect(page.locator('#runtime')).toBeHidden();
    await expect(page.locator('#sbState')).toHaveText('未连接');
  });

  await step('theme-light-restore', '恢复浅色主题', async () => {
    await page.click('#themeBtn');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  fs.writeFileSync(path.join(OUT, 'steps.json'), JSON.stringify(results, null, 2), 'utf8');

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      '有 ' + failed.length + ' 个步骤失败：\n' +
      failed.map((f) => ' - ' + f.label + '：' + f.error).join('\n')
    );
  }
});
