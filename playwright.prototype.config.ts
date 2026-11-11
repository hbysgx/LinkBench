import { defineConfig } from '@playwright/test';

/**
 * 专用配置：只跑不依赖 8765 服务的静态 UI 回归（file:// 加载产物）。
 * - ui-prototype.e2e.spec.ts：原型全流程逐步截图
 * - ble-device-list.spec.ts：BLE 设备下拉增量渲染
 * 不启动应用服务、不挂 globalTeardown，避免触碰真实会话数据。
 */
export default defineConfig({
  testDir: './tests',
  testMatch: [/ui-prototype\.e2e\.spec\.ts/, /ble-device-list\.spec\.ts/],
  timeout: 60000,
  expect: { timeout: 8000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '/tmp/serial_ui_e2e/artifacts',
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
  },
});
