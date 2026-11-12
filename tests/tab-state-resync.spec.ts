/**
 * 回归：界面显示「已连接」但发送报「串口未打开」
 *
 * 真实场景：服务重启后，前端 tab 上的「已连接」是上一次连接的残留，
 * 后端 TabContext 已重建、连接早断了；用户一点发送就收到「串口未打开」，与界面自相矛盾。
 *
 * 两个方向都覆盖：
 *  1) 服务真的重启一次（起独立端口 + 临时数据目录），重连后界面必须自己回到「未连接」，
 *     而不是保留假绿灯；
 *  2) ws 短暂断开重连（服务没重启，连接仍存活）时，绿灯必须恢复，不能被误清。
 */
import { test, expect, type Page } from '@playwright/test';
import net, { type AddressInfo } from 'node:net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';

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

function waitHttp(port: number, timeout = 20000): Promise<void> {
  const deadline = Date.now() + timeout;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('服务未在预期时间内启动'));
        else setTimeout(tick, 250);
      });
    };
    tick();
  });
}

/** 起一个独立实例（独立端口 + 独立数据目录），返回可再次关闭的句柄 */
async function startServer(port: number, dataDir: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      SERIAL_TOOL_PORT: String(port),
      SERIAL_TOOL_DATA_DIR: dataDir,
      SERIAL_TOOL_NO_OPEN_BROWSER: '1',
      HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '',
    },
    stdio: 'ignore',
  });
  await waitHttp(port);
  return child;
}

function stopServer(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGKILL');
  });
}

test('服务重启后，前端不能保留假的「已连接」状态', async ({ page }) => {
  test.setTimeout(120000);
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-resync-'));
  const base = `http://127.0.0.1:${port}/`;
  let server: ChildProcess | null = null;
  let sessionId: string | null = null;

  try {
    server = await startServer(port, dataDir);
    await page.goto(base);
    await page.waitForFunction(() => typeof (window as any).rpc === 'function', { timeout: 15000 });

    const created: any = await rpc(page, 'new_session', { name: 'ResyncRestart' });
    sessionId = created.node.id;
    const id = sessionId!;
    await page.evaluate((nid) => (window as any).openTab((window as any).findNode(nid)), id);
    await page.waitForFunction((nid) => !!(window as any).getTab(nid), id, { timeout: 8000 });
    await rpc(page, 'update_config', { tabId: id, connectionType: 'tcp', tcpMode: 'server' });
    await rpc(page, 'tcp_connect', {
      tabId: id,
      config: { mode: 'server', host: '127.0.0.1', port: await freePort(), reconnect: false },
    });
    await page.waitForFunction((nid) => {
      const t = (window as any).getTab(nid);
      return !!(t && t.tcpStatus && t.tcpStatus.listening);
    }, id, { timeout: 10000 });

    const treeDot = page.locator(`#session-tree .tree-row[data-id="${id}"] .tree-badge.tree-live`);
    await expect(treeDot).toHaveCount(1);
    await expect(page.locator('#conn-status')).toContainText('监听中');

    // 真的重启服务：进程被 kill，连接随进程一起消失，但浏览器端对此一无所知
    await stopServer(server);
    server = await startServer(port, dataDir);

    // 前端 2s 后自动重连，收到 initial_state 后回后端核对 → 必须自己回到「未连接」
    await expect(treeDot).toHaveCount(0, { timeout: 25000 });
    await expect(page.locator('#conn-status')).toContainText('未连接');
    await expect(page.locator('#tab-bar .tab-item .tab-dot')).toHaveCount(0);
  } finally {
    await stopServer(server);
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    void sessionId;
  }
});

test('ws 短暂断线重连后，仍然存活的连接不能被误判为断开', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => typeof (window as any).rpc === 'function', { timeout: 10000 });

  const created: any = await rpc(page, 'new_session', { name: 'ResyncAlive' });
  const id: string = created.node.id;
  try {
    await page.evaluate((nid) => (window as any).openTab((window as any).findNode(nid)), id);
    await page.waitForFunction((nid) => !!(window as any).getTab(nid), id, { timeout: 8000 });
    await rpc(page, 'update_config', { tabId: id, connectionType: 'tcp', tcpMode: 'server' });
    await rpc(page, 'tcp_connect', {
      tabId: id,
      config: { mode: 'server', host: '127.0.0.1', port: await freePort(), reconnect: false },
    });
    await page.waitForFunction((nid) => {
      const t = (window as any).getTab(nid);
      return !!(t && t.tcpStatus && t.tcpStatus.listening);
    }, id, { timeout: 10000 });

    const treeDot = page.locator(`#session-tree .tree-row[data-id="${id}"] .tree-badge.tree-live`);
    await expect(treeDot).toHaveCount(1);

    // 掐掉 ws：前端 2s 后自动重连，服务端连接本身没有断
    await page.evaluate(() => (window as any).__testWs.close());
    await page.waitForFunction(() => (window as any).__testWs?.readyState === 1, { timeout: 15000 });
    await page.waitForTimeout(1500);   // 等 initial_state → resyncTabs 跑完

    await expect(treeDot).toHaveCount(1);
    await expect(page.locator('#conn-status')).toContainText('监听中');
  } finally {
    await rpc(page, 'tcp_disconnect', { tabId: id }).catch(() => { });
    await rpc(page, 'close_tab', { tabId: id }).catch(() => { });
    await rpc(page, 'delete_nodes', { nodeIds: [id] }).catch(() => { });
  }
});
