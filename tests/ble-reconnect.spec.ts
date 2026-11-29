import { EventEmitter } from 'node:events';
import { expect, test } from '@playwright/test';
import { BleManager } from '../src/ble-manager';

function peripheral(id: string) {
  const connectAsync = async () => {};
  return {
    id,
    advertisement: { localName: '同名设备' },
    connectAsync,
    disconnectAsync: async () => {},
    on: () => {},
    removeListener: () => {},
    discoverAllServicesAndCharacteristicsAsync: async () => ({
      services: [],
      characteristics: [{ uuid: 'ffe1', properties: ['write'] }],
    }),
  };
}

test('重启后按保存的设备 ID 连接，优先使用 macOS 原生直连', async () => {
  test.skip(process.platform !== 'darwin');
  const device = peripheral('0123456789abcdef0123456789abcdef');
  const adapter = {
    state: 'poweredOn',
    connectAsync: async (id: string) => {
      expect(id).toBe(device.id);
      return device;
    },
    startScanningAsync: () => { throw new Error('直连成功时无需扫描'); },
  };
  const manager = new BleManager(async () => adapter);
  await manager.connect({ id: device.id, name: '上次的设备' });
  expect(manager.currentDevice?.id).toBe(device.id);
  await manager.disconnect();
});

test('空缓存时在后台定位已保存设备，忽略同名的其它设备', async () => {
  const device = peripheral('123456789abc');
  let stops = 0;
  let attempts = 0;
  device.connectAsync = async () => { attempts++; };
  const adapter = Object.assign(new EventEmitter(), {
    state: 'poweredOn',
    startScanningAsync: async () => {
      adapter.emit('discover', peripheral('23456789abcd'));
      adapter.emit('discover', device);
    },
    stopScanningAsync: async () => { stops++; },
  });

  const manager = new BleManager(async () => adapter);
  await manager.connect({ id: device.id, name: '同名设备' });
  expect(manager.currentDevice?.id).toBe(device.id);
  expect(attempts).toBe(1);
  expect(stops).toBe(1);
  expect(adapter.listenerCount('discover')).toBe(0);
  await manager.disconnect();
});

test('连接过程中取消后台查找会停止扫描并释放监听器', async () => {
  const adapter = Object.assign(new EventEmitter(), {
    state: 'poweredOn',
    startScanningAsync: async () => { adapter.emit('searching'); },
    stopScanningAsync: async () => {},
  });
  const manager = new BleManager(async () => adapter);
  const searching = new Promise(resolve => adapter.once('searching', resolve));
  const connection = manager.connect({ id: '123456789abc', name: '已保存设备' });
  const cancellation = expect(connection).rejects.toThrow('蓝牙连接已取消');
  await searching;
  await manager.disconnect();
  await cancellation;
  expect(manager.isConnecting).toBe(false);
  expect(adapter.listenerCount('discover')).toBe(0);
});
