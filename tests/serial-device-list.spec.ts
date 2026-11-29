import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('定期刷新保留已选串口名称和选项节点，热插拔仍会更新列表', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('dist/public/index.html')).href);
  const results = await page.evaluate(async () => {
    const app = window as typeof window & {
      rpc: (method: string) => Promise<unknown>;
      refreshDevices: () => Promise<void>;
    };
    const select = document.getElementById('device-select') as HTMLSelectElement;
    const connectionName = document.getElementById('conn-device')!;
    const state = window.eval('state');
    state.config.lastDevicePath = '/dev/tty.B';
    state.serialOpen = true;
    state.serialDevice = { path: state.config.lastDevicePath };
    let paths = ['/dev/tty.B', '/dev/tty.A'];
    let offline = false;
    app.rpc = async () => {
      if (offline) throw new Error('temporary list failure');
      return { devices: paths.map(path => ({ path })), serialPortStatus: { available: true } };
    };

    await app.refreshDevices();
    const selectedNode = select.selectedOptions[0];
    let changes = 0;
    const observer = new MutationObserver(records => { changes += records.length; });
    observer.observe(select, { childList: true, subtree: true, characterData: true, attributes: true });
    observer.observe(connectionName, { childList: true, subtree: true, characterData: true });
    paths = paths.slice().reverse();
    await app.refreshDevices();
    offline = true;
    await app.refreshDevices();
    offline = false;
    await app.refreshDevices();
    changes += observer.takeRecords().length;
    observer.disconnect();

    const unchanged = {
      changes,
      sameOption: selectedNode === select.selectedOptions[0],
      selected: select.value,
      connected: connectionName.textContent,
    };

    paths.push('/dev/tty.C');
    await app.refreshDevices();
    const hotPlug = {
      added: Array.from(select.options).some(option => option.value === '/dev/tty.C'),
      sameOption: selectedNode === select.selectedOptions[0],
    };

    paths = ['/dev/tty.A', '/dev/tty.C'];
    await app.refreshDevices();
    return { unchanged, hotPlug, unplugged: select.value };
  });

  expect(results.unchanged).toEqual({ changes: 0, sameOption: true, selected: '/dev/tty.B', connected: '· /dev/tty.B' });
  expect(results.hotPlug).toEqual({ added: true, sameOption: true });
  expect(results.unplugged).toBe('');
});
