import { test, expect } from '@playwright/test';
import path from 'path';

/**
 * BLE 设备下拉列表：扫描期间只做增量追加，绝不重建 <select>。
 * 用 file:// 加载构建产物，不依赖 8765 服务；通过 MutationObserver 统计
 * 高频重复广播期间的 DOM 变更次数，作为「不闪烁」的硬证据。
 */
const FILE = 'file://' + path.resolve('dist/public/index.html');

test('BLE 设备下拉：高频广播只追加新设备，列表节点不重建', async ({ page }) => {
  await page.goto(FILE);
  // BLE 参数区默认 display:none（未切到蓝牙页签），只要节点存在即可
  await page.waitForSelector('#ble-device-select', { state: 'attached' });

  const r = await page.evaluate(async () => {
    const sel = document.getElementById('ble-device-select') as HTMLSelectElement;
    const win = window as any;
    // 顶层 `let state` 是全局词法绑定、不挂 window；函数声明则挂在 window 上
    const state = win.eval('state');
    const upsertBleDevice = win.upsertBleDevice as (d: any) => void;
    const renderBleDevices = win.renderBleDevices as () => void;
    const flush = () => new Promise<void>((res) => setTimeout(res, 0));

    let mutations = 0;
    const obs = new MutationObserver((records) => {
      for (const m of records) if (m.type === 'childList') mutations++;
    });
    obs.observe(sel, { childList: true, characterData: true, subtree: true });

    // 进入扫描态
    state.bleScanning = true;
    state.bleDevices = [];
    renderBleDevices();

    // 首批 3 台设备
    upsertBleDevice({ id: 'a', name: 'DeviceA', rssi: -50 });
    upsertBleDevice({ id: 'b', name: 'DeviceB', rssi: -60 });
    upsertBleDevice({ id: 'c', name: 'DeviceC', rssi: -70 });
    await flush();

    const selRef = sel;
    const optRefs = Array.from(sel.options) as HTMLOptionElement[];
    const baseline = mutations;
    const initial = {
      count: sel.options.length,
      order: Array.from(sel.options).map((o) => o.value),
      placeholder: sel.options[0].textContent,
      labelA: sel.options[1].textContent,
    };

    // 模拟用户展开下拉并选中 b
    sel.value = 'b';

    // 高频重复广播：同设备 RSSI 反复变化 200 次
    for (let i = 0; i < 200; i++) {
      upsertBleDevice({ id: 'a', name: 'DeviceA', rssi: -40 - (i % 7) });
      upsertBleDevice({ id: 'b', name: 'DeviceB', rssi: -55 - (i % 7) });
      upsertBleDevice({ id: 'c', name: 'DeviceC', rssi: -65 - (i % 7) });
    }
    await flush();

    const afterFlood = {
      domMutations: mutations - baseline,
      selSame: document.getElementById('ble-device-select') === selRef,
      optionsSame: Array.from(sel.options).every((o, i) => o === optRefs[i]),
      count: sel.options.length,
      order: Array.from(sel.options).map((o) => o.value),
      selected: sel.value,
      labelA: sel.options[1].textContent,
    };

    // 新设备：必须追加到最后面，且已有节点引用不变
    upsertBleDevice({ id: 'd', name: 'DeviceD', rssi: -80 });
    await flush();
    const afterAppend = {
      count: sel.options.length,
      lastValue: sel.options[sel.options.length - 1].value,
      order: Array.from(sel.options).map((o) => o.value),
      firstThreeSame: Array.from(sel.options).slice(1, 4).every((o, i) => o === optRefs[i + 1]),
      selected: sel.value,
    };

    // 扫描结束：此时才统一刷新 RSSI 文案，且不重建列表
    state.bleScanning = false;
    renderBleDevices();
    await flush();
    const afterStop = {
      labelA: sel.options[1].textContent,
      count: sel.options.length,
      selected: sel.value,
    };

    // 移除设备时保留仍存在的选中项
    state.bleDevices = state.bleDevices.filter((d: any) => d.id === 'b' || d.id === 'd');
    renderBleDevices();
    await flush();
    const afterRemove = {
      order: Array.from(sel.options).map((o) => o.value),
      selected: sel.value,
      bStillSameNode: Array.from(sel.options).some((o) => o === optRefs[2]),
    };

    // 选中项被移除时回退到占位
    state.bleDevices = state.bleDevices.filter((d: any) => d.id === 'd');
    renderBleDevices();
    await flush();
    const afterRemoveSelected = { selected: sel.value, placeholder: sel.options[0].textContent };

    obs.disconnect();
    return { initial, afterFlood, afterAppend, afterStop, afterRemove, afterRemoveSelected };
  });

  // 初始：占位 + 3 台，顺序正确
  expect(r.initial.count).toBe(4);
  expect(r.initial.order).toEqual(['', 'a', 'b', 'c']);
  expect(r.initial.placeholder).toBe('— 选择设备 —');
  expect(r.initial.labelA).toContain('-50 dBm');

  // 高频广播（600 次）期间零 DOM 变更、节点引用全部不变、选中态保持
  expect(r.afterFlood.domMutations).toBe(0);
  expect(r.afterFlood.selSame).toBe(true);
  expect(r.afterFlood.optionsSame).toBe(true);
  expect(r.afterFlood.count).toBe(4);
  expect(r.afterFlood.order).toEqual(['', 'a', 'b', 'c']);
  expect(r.afterFlood.selected).toBe('b');
  expect(r.afterFlood.labelA).toContain('-50 dBm');

  // 新设备追加到末尾
  expect(r.afterAppend.count).toBe(5);
  expect(r.afterAppend.lastValue).toBe('d');
  expect(r.afterAppend.order).toEqual(['', 'a', 'b', 'c', 'd']);
  expect(r.afterAppend.firstThreeSame).toBe(true);
  expect(r.afterAppend.selected).toBe('b');

  // 扫描结束后文案刷新（取最后一次 RSSI）
  expect(r.afterStop.labelA).toContain('-43 dBm');
  expect(r.afterStop.count).toBe(5);
  expect(r.afterStop.selected).toBe('b');

  // 移除未选中设备：选中项与已有节点保留
  expect(r.afterRemove.order).toEqual(['', 'b', 'd']);
  expect(r.afterRemove.selected).toBe('b');
  expect(r.afterRemove.bStillSameNode).toBe(true);

  // 选中项被移除：回退到占位
  expect(r.afterRemoveSelected.selected).toBe('');
});
