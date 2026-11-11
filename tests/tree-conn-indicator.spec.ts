/**
 * 回归：会话树的连接标识必须按 tab 独立显示，不能只看当前 tab
 *
 * 历史 bug：createTreeRow() 用全局投影 state.serialOpen 判断，只有「当前活动 tab
 * 对应的那个会话」才会亮绿点；后台 tab 连上了，树里完全看不出来。
 *
 * 用例用两个 TCP 服务端 tab（纯软件，不需要真实串口/BLE）来复现：
 * 两个都监听成功后只激活其中一个，另一个在树里仍须保持绿点。
 */
import { test, expect, type Page } from '@playwright/test';
import net, { type AddressInfo } from 'node:net';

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

function rpc(page: Page, method: string, params: Record<string, unknown> = {}) {
  return page.evaluate(([m, p]) => (window as any).rpc(m, p), [method, params]);
}

/** 新建会话 → 打开 tab → 切成 TCP 服务端并监听指定端口 */
async function openTcpServerTab(page: Page, name: string, port: number): Promise<string> {
  const node: any = await rpc(page, 'new_session', { name });
  expect(node?.node?.id, '创建会话失败').toBeTruthy();
  const id: string = node.node.id;

  await page.evaluate((nid) => (window as any).openTab((window as any).findNode(nid)), id);
  await page.waitForFunction((nid) => !!(window as any).getTab(nid), id, { timeout: 8000 });

  await rpc(page, 'update_config', { tabId: id, connectionType: 'tcp', tcpMode: 'server', tcpListenPort: port });
  await rpc(page, 'tcp_connect', {
    tabId: id,
    config: { mode: 'server', host: '127.0.0.1', port, reconnect: false, reconnectInterval: 1000 },
  });
  await page.waitForFunction((nid) => {
    const t = (window as any).getTab(nid);
    return !!(t && t.tcpStatus && t.tcpStatus.listening);
  }, id, { timeout: 10000 });
  return id;
}

test('后台 tab 的连接状态也要显示在会话树上', async ({ page }) => {
  const portA = await freePort();
  const portB = await freePort();
  const ids: string[] = [];

  try {
    await page.goto('/');
    await page.waitForFunction(() => typeof (window as any).rpc === 'function', { timeout: 10000 });

    ids.push(await openTcpServerTab(page, 'TreeConn_A', portA));
    ids.push(await openTcpServerTab(page, 'TreeConn_B', portB));
    const [idA, idB] = ids;

    // 两个 tab 都在监听 → 两条树行都要有绿点
    const dotA = page.locator(`#session-tree .tree-row[data-id="${idA}"] .tree-badge.tree-live`);
    const dotB = page.locator(`#session-tree .tree-row[data-id="${idB}"] .tree-badge.tree-live`);
    await expect(dotA).toHaveCount(1);
    await expect(dotB).toHaveCount(1);
    await expect(page.locator('#tab-bar .tab-dot')).toHaveCount(2);
    await expect(dotB).toHaveAttribute('title', /监听中/);

    // 关键断言：切到 A 之后，B 已经不在活动 tab，但绿点必须依然在
    await page.locator(`#tab-bar .tab-item[data-tab-id="${idA}"]`).click();
    await page.waitForTimeout(300);
    await expect(page.locator(`#tab-bar .tab-item[data-tab-id="${idA}"]`)).toHaveClass(/active/);
    await expect(dotA).toHaveCount(1);
    await expect(dotB).toHaveCount(1);
    await expect(dotB).toHaveAttribute('title', /其他页签/);

    // 断开 B（后台 tab，不切换过去）→ 它的绿点要自己消失，A 不受影响
    await rpc(page, 'tcp_disconnect', { tabId: idB });
    await expect(dotB).toHaveCount(0);
    await expect(dotA).toHaveCount(1);

    // 关闭 B 的 tab 后同样不应残留绿点
    await rpc(page, 'close_tab', { tabId: idB });
    await expect(dotB).toHaveCount(0);
  } finally {
    for (const id of ids) {
      await rpc(page, 'tcp_disconnect', { tabId: id }).catch(() => { });
      await rpc(page, 'close_tab', { tabId: id }).catch(() => { });
    }
    if (ids.length) await rpc(page, 'delete_nodes', { nodeIds: ids }).catch(() => { });
  }
});
