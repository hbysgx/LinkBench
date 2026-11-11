/**
 * 回归：收到 RX 数据时连接绿灯闪烁
 *
 * 用户要求：接收区收到数据时，连接状态绿灯要闪一下。
 * 覆盖三个位置：连接栏状态灯（活动 tab）、页签圆点、会话树绿点。
 * 未连接 / TCP 服务端无客户端时不该有数据，也就不该闪。
 */
import { test, expect, type Page } from '@playwright/test';
import net, { type AddressInfo, type Socket } from 'node:net';

function rpc(page: Page, method: string, params: Record<string, unknown> = {}) {
  return page.evaluate(([m, p]) => (window as any).rpc(m, p), [method, params]);
}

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

test('收到 RX 数据时连接绿灯闪烁', async ({ page }) => {
  const port = await freePort();
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as any).rpc === 'function', { timeout: 10000 });

  const created: any = await rpc(page, 'new_session', { name: 'RxFlash' });
  const id: string = created.node.id;
  let client: Socket | null = null;
  try {
    await page.evaluate((nid) => (window as any).openTab((window as any).findNode(nid)), id);
    await page.waitForFunction((nid) => !!(window as any).getTab(nid), id, { timeout: 8000 });
    await rpc(page, 'update_config', { tabId: id, connectionType: 'tcp', tcpMode: 'server' });
    await rpc(page, 'tcp_connect', {
      tabId: id,
      config: { mode: 'server', host: '127.0.0.1', port, reconnect: false },
    });
    await page.waitForFunction((nid) => {
      const t = (window as any).getTab(nid);
      return !!(t && t.tcpStatus && t.tcpStatus.listening);
    }, id, { timeout: 10000 });

    // 三个位置初始都应存在（无 rx-flash 类）
    const connDot = page.locator('#conn-status .status-dot.green');
    const tabDot = page.locator(`#tab-bar .tab-item[data-tab-id="${id}"] .tab-dot`);
    const treeDot = page.locator(`#session-tree .tree-row[data-id="${id}"] .tree-badge.tree-live`);
    await expect(connDot).toHaveCount(1);
    await expect(tabDot).toHaveCount(1);
    await expect(treeDot).toHaveCount(1);
    await expect(page.locator('.rx-flash')).toHaveCount(0);

    // 真实客户端发数据 → 服务端 tab 收到 RX → 三处绿灯带 rx-flash
    client = net.connect({ host: '127.0.0.1', port });
    await new Promise<void>((resolve, reject) => {
      client!.once('connect', resolve);
      client!.once('error', reject);
    });
    client.write('PING\n');

    await expect(page.locator('#conn-status .status-dot.green.rx-flash')).toHaveCount(1, { timeout: 5000 });
    await expect(page.locator(`#tab-bar .tab-item[data-tab-id="${id}"] .tab-dot.rx-flash`)).toHaveCount(1);
    await expect(page.locator(`#session-tree .tree-row[data-id="${id}"] .tree-badge.tree-live.rx-flash`)).toHaveCount(1);
  } finally {
    if (client) client.destroy();
    await rpc(page, 'tcp_disconnect', { tabId: id }).catch(() => { });
    await rpc(page, 'close_tab', { tabId: id }).catch(() => { });
    await rpc(page, 'delete_nodes', { nodeIds: [id] }).catch(() => { });
  }
});
