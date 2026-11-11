/**
 * TCP/IP 传输层端到端测试
 *
 * 在测试进程内用 Node net 启动真实 TCP 回显服务端 / 客户端，
 * 通过浏览器 UI 完成连接、收发，验证 TCP 与串口/BLE 共用同一套日志与预设能力。
 */
import { test, expect, type Page } from '@playwright/test';
import net, { type AddressInfo, type Server, type Socket } from 'node:net';

/** 确保已加载会话（连接栏可见） */
async function ensureSession(page: Page, name = 'TcpTest') {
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

/** 启动本地回显服务器，返回实际端口 */
async function startEchoServer(): Promise<{ port: number; sockets: Socket[]; close: () => Promise<void> }> {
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
  return { port, sockets, close };
}

/** 获取一个当前空闲的端口（用于服务端监听 / 制造连接失败） */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** 切到 TCP 页签并填好连接参数 */
async function setupTcp(page: Page, mode: 'client' | 'server', host: string, port: number) {
  await page.locator('#transport-toggle button[data-transport="tcp"]').click();
  await page.waitForTimeout(350); // 等待 connectionType 落盘并广播回来
  await page.locator('#tcp-mode-select').selectOption(mode);
  await page.waitForTimeout(250);
  await page.locator('#tcp-host').fill(host);
  await page.locator('#tcp-port').fill(String(port));
  await page.locator('#tcp-port').dispatchEvent('change');
  await page.locator('#tcp-host').dispatchEvent('change');
  await page.waitForTimeout(250);
  // config_updated 可能回填输入框，最终以表单实际值为准
  await page.locator('#tcp-host').fill(host);
  await page.locator('#tcp-port').fill(String(port));
  await expect(page.locator('#connect-btn')).toBeEnabled();
}

async function clearLogs(page: Page) {
  await page.evaluate(() => (globalThis as any).rpc('clear_logs'));
  await expect(page.locator('#log-count')).toContainText('0 条', { timeout: 3000 });
}

/** 会话配置可能残留 HEX 发送模式，测试文本收发前强制切回 Text */
async function forceTextMode(page: Page) {
  await page.locator('#send-mode button[data-mode="ascii"]').click();
  await expect(page.locator('#send-mode button[data-mode="ascii"]')).toHaveClass(/active/);
  await page.waitForTimeout(150);
}

/** 每个用例结束后断开 TCP，避免自动重连定时器污染后续用例 */
test.afterEach(async ({ page }) => {
  try {
    await page.evaluate(() => (globalThis as any).rpc('tcp_disconnect'));
  } catch { /* 页面已关闭时忽略 */ }
});

// ==========================================
// 1. 页签与参数
// ==========================================
test('TCP 页签可切换，客户端/服务端参数互斥显示', async ({ page }) => {
  await ensureSession(page, 'TcpUi');
  await page.locator('#transport-toggle button[data-transport="tcp"]').click();

  await expect(page.locator('#tcp-params')).toBeVisible();
  await expect(page.locator('#baudrate-select')).toBeHidden();
  await expect(page.locator('#ble-device-select')).toBeHidden();
  await expect(page.locator('#auto-connect-label')).toHaveText('自动连接 TCP');

  await page.locator('#tcp-mode-select').selectOption('client');
  await expect(page.locator('#tcp-host-label')).toHaveText('主机');
  await expect(page.locator('#tcp-reconnect-row')).toBeVisible();

  await page.locator('#tcp-mode-select').selectOption('server');
  await expect(page.locator('#tcp-host-label')).toHaveText('监听地址');
  await expect(page.locator('#tcp-reconnect-row')).toBeHidden();

  // 恢复串口页签，避免影响其他用例
  await page.locator('#transport-toggle button[data-transport="serial"]').click();
  await expect(page.locator('#baudrate-select')).toBeVisible();
});

// ==========================================
// 2. TCP 客户端真实收发
// ==========================================
test('TCP 客户端：连接回显服务器，TX 本地回显 + RX 接收', async ({ page }) => {
  const echo = await startEchoServer();
  try {
    await ensureSession(page, 'TcpClient');
    await setupTcp(page, 'client', '127.0.0.1', echo.port);
    await page.locator('#connect-btn').click();
    await expect(page.locator('#conn-status')).toContainText('已连接', { timeout: 6000 });
    expect(echo.sockets.length).toBeGreaterThan(0);

    await clearLogs(page);
    await forceTextMode(page);
    await page.locator('#send-crlf').uncheck();
    await page.waitForTimeout(350); // 等待 config_updated 回填完成
    await page.locator('#send-input').fill('PING-TCP');
    await page.locator('#send-area button:has-text("发送")').click();

    await expect(page.locator('#receive-log .log-dir.tx')).toHaveCount(1, { timeout: 5000 });
    await expect(page.locator('#receive-log .log-dir.rx').first()).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#receive-log')).toContainText('PING-TCP');

    await page.locator('#connect-btn').click();
    await expect(page.locator('#conn-status')).toContainText('未连接', { timeout: 5000 });
  } finally {
    await echo.close();
  }
});

// ==========================================
// 3. TCP 服务端真实收发
// ==========================================
test('TCP 服务端：监听端口、接收客户端数据并下发数据', async ({ page }) => {
  const port = await freePort();
  const received: string[] = [];
  let client: Socket | null = null;
  try {
    await ensureSession(page, 'TcpServer');
    await setupTcp(page, 'server', '127.0.0.1', port);
    await page.locator('#connect-btn').click();
    await expect(page.locator('#conn-status')).toContainText('监听中', { timeout: 6000 });

    client = net.createConnection({ host: '127.0.0.1', port });
    await new Promise<void>((resolve, reject) => {
      client!.once('connect', () => resolve());
      client!.once('error', reject);
    });
    client.on('data', (d) => received.push(d.toString()));
    client.on('error', () => { });

    await clearLogs(page);
    client.write('HELLO-FROM-CLIENT');
    await expect(page.locator('#receive-log .log-dir.rx').first()).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#receive-log')).toContainText('HELLO-FROM-CLIENT');
    await expect(page.locator('#tcp-status')).toContainText('1 个客户端', { timeout: 5000 });

    await forceTextMode(page);
    await page.locator('#send-crlf').uncheck();
    await page.waitForTimeout(350);
    await page.locator('#send-input').fill('PONG-FROM-UI');
    await page.locator('#send-area button:has-text("发送")').click();
    await expect.poll(() => received.join(''), { timeout: 5000 }).toContain('PONG-FROM-UI');

    await page.locator('#connect-btn').click();
    await expect(page.locator('#conn-status')).toContainText('未连接', { timeout: 5000 });
  } finally {
    client?.destroy();
  }
});

// ==========================================
// 4. 连接失败反馈
// ==========================================
test('TCP 客户端连接失败时给出明确错误提示', async ({ page }) => {
  const port = await freePort(); // 端口空闲 → 连接必然被拒绝
  await ensureSession(page, 'TcpFail');
  await setupTcp(page, 'client', '127.0.0.1', port);
  await page.locator('#connect-btn').click();
  await expect(page.locator('#error-bar')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('#error-bar')).toContainText('失败');
  await expect(page.locator('#conn-status')).toContainText('未连接');
});

// ==========================================
// 5. 配置持久化
// ==========================================
test('TCP 参数与页签选择在刷新后保留', async ({ page }) => {
  await ensureSession(page, 'TcpPersist');
  await setupTcp(page, 'client', '192.0.2.10', 9001);
  await page.waitForTimeout(500);

  await page.reload();
  await page.waitForTimeout(1200);
  await expect(page.locator('#transport-toggle button[data-transport="tcp"]')).toHaveClass(/active/);
  await expect(page.locator('#tcp-host')).toHaveValue('192.0.2.10');
  await expect(page.locator('#tcp-port')).toHaveValue('9001');

  // 清理：恢复默认主机，避免影响后续用例
  await page.locator('#tcp-host').fill('127.0.0.1');
  await page.locator('#tcp-port').fill('8080');
  await page.locator('#tcp-port').dispatchEvent('change');
  await page.locator('#tcp-host').dispatchEvent('change');
  await page.locator('#transport-toggle button[data-transport="serial"]').click();
});
