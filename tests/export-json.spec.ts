/**
 * 接收区日志导出（JSON）端到端测试
 *
 * 覆盖：字段结构 / 文本与 HEX 映射 / UTF-8 与二进制回退 /
 *       真实 TCP 收发产生的 send、receive 记录。
 */
import { test, expect, type Page } from '@playwright/test';
import net, { type AddressInfo, type Server, type Socket } from 'node:net';
import { readFile } from 'node:fs/promises';

const EXPORT_BTN = '#receive-area button[title="导出日志 (JSON)"]';

type ExportedRecord = { time: string; text: string; hex: string; type: 'send' | 'receive' };

async function ensureSession(page: Page, name = 'ExportTest') {
  await page.goto('/');
  await page.waitForTimeout(600);
  if (await page.locator('#connection-bar').isVisible().catch(() => false)) return;
  await page.locator('#session-sidebar button[title="新建会话"]').click();
  const input = page.locator('#session-tree input[type="text"]');
  await expect(input).toBeVisible({ timeout: 3000 });
  await input.fill(name);
  await input.press('Enter');
  await page.waitForTimeout(1500);
  await expect(page.locator('#connection-bar')).toBeVisible({ timeout: 5000 });
}

async function downloadRecords(page: Page): Promise<{ filename: string; records: ExportedRecord[] }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(EXPORT_BTN).click(),
  ]);
  const path = await download.path();
  expect(path).toBeTruthy();
  const raw = await readFile(path!, 'utf8');
  return { filename: download.suggestedFilename(), records: JSON.parse(raw) };
}

async function startEchoServer(): Promise<{ port: number; close: () => Promise<void> }> {
  const sockets: Socket[] = [];
  const server: Server = net.createServer((socket) => {
    sockets.push(socket);
    socket.on('data', (data) => socket.write(data));
    socket.on('error', () => { });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const close = async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { port, close };
}

test('导出为 .json，每条记录仅含 time/text/hex/type 四个字段', async ({ page }) => {
  await ensureSession(page, 'ExportFields');

  const ts = '2026-11-09T10:20:30.123Z';
  const entries = [
    { id: '1', timestamp: ts, direction: 'TX', data: Array.from(Buffer.from('PING', 'utf8')) },
    { id: '2', timestamp: ts, direction: 'RX', data: Array.from(Buffer.from('你好', 'utf8')) },
    { id: '3', timestamp: ts, direction: 'RX', data: [0x00, 0x01, 0xff, 0x41] },
  ];
  // 只替换导出用到的 RPC，保证其它交互仍走真实连接
  await page.evaluate((mockEntries) => {
    const original = (globalThis as any).rpc;
    (globalThis as any).rpc = (method: string, ...args: any[]) =>
      method === 'export_logs' ? Promise.resolve({ entries: mockEntries }) : original(method, ...args);
  }, entries);

  const { filename, records } = await downloadRecords(page);
  expect(filename).toMatch(/^serialport-tool-log-.*\.json$/);
  expect(Array.isArray(records)).toBe(true);
  expect(records).toHaveLength(3);

  for (const record of records) {
    expect(Object.keys(record)).toEqual(['time', 'text', 'hex', 'type']);
    expect(record.time).toBe(ts);
  }
  expect(records[0]).toEqual({ time: ts, text: 'PING', hex: '50 49 4E 47', type: 'send' });
  expect(records[1]).toEqual({ time: ts, text: '你好', hex: 'E4 BD A0 E5 A5 BD', type: 'receive' });
  // 非法 UTF-8 字节回退到接收区的 ASCII 显示规则，hex 始终保留原始字节
  expect(records[2]).toEqual({ time: ts, text: '...A', hex: '00 01 FF 41', type: 'receive' });
});

test('真实 TCP 收发的日志导出同时包含 send 与 receive', async ({ page }) => {
  const echo = await startEchoServer();
  try {
    await ensureSession(page, 'ExportTcp');
    await page.locator('#transport-toggle button[data-transport="tcp"]').click();
    await page.waitForTimeout(350);
    await page.locator('#tcp-mode-select').selectOption('client');
    await page.waitForTimeout(250);
    await page.locator('#tcp-host').fill('127.0.0.1');
    await page.locator('#tcp-port').fill(String(echo.port));
    await page.locator('#tcp-host').dispatchEvent('change');
    await page.locator('#tcp-port').dispatchEvent('change');
    await page.waitForTimeout(250);
    await page.locator('#tcp-host').fill('127.0.0.1');
    await page.locator('#tcp-port').fill(String(echo.port));
    await page.locator('#connect-btn').click();
    await expect(page.locator('#conn-status')).toContainText('已连接', { timeout: 6000 });

    await page.evaluate(() => (globalThis as any).rpc('clear_logs'));
    await page.locator('#send-mode button[data-mode="ascii"]').click();
    await expect(page.locator('#send-mode button[data-mode="ascii"]')).toHaveClass(/active/);
    await page.locator('#send-crlf').uncheck();
    await page.waitForTimeout(350);
    await page.locator('#send-input').fill('EXPORT-ME');
    await page.locator('#send-area button:has-text("发送")').click();
    await expect(page.locator('#receive-log .log-dir.rx').first()).toBeVisible({ timeout: 5000 });

    const { records } = await downloadRecords(page);
    expect(records.length).toBeGreaterThanOrEqual(2);
    expect(records.some(r => r.type === 'send' && r.text === 'EXPORT-ME')).toBe(true);
    expect(records.some(r => r.type === 'receive' && r.text === 'EXPORT-ME')).toBe(true);
    for (const record of records) {
      expect(record.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(typeof record.text).toBe('string');
      expect(record.hex).toMatch(/^[0-9A-F]{2}( [0-9A-F]{2})*$/);
      expect(['send', 'receive']).toContain(record.type);
    }
  } finally {
    await page.evaluate(() => (globalThis as any).rpc('tcp_disconnect')).catch(() => { });
    await echo.close();
  }
});
