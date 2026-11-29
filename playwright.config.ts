import { defineConfig } from '@playwright/test';

/**
 * 测试隔离：
 * - 专用端口 8799，不与用户平时运行的 8765 抢服务；
 * - 数据目录指向临时目录，测试产生的会话 / 配置不会写进 ~/.linkbench；
 * - 不会复用已在跑的服务（复用会把测试数据灌进真实数据目录）。
 * 需要针对真实数据调试时，显式设置 LINKBENCH_DATA_DIR 覆盖即可。
 */
const TEST_PORT = 8799;
process.env.LINKBENCH_DATA_DIR = process.env.LINKBENCH_DATA_DIR || process.env.SERIAL_TOOL_DATA_DIR || '/tmp/linkbench_playwright';

export default defineConfig({
  testDir: './tests',
  timeout: 30000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  // 每轮测试结束后清理测试会话数据（可回滚，见 scripts/clean-test-data.mjs）
  globalTeardown: './tests/global-teardown.mjs',
  use: {
    baseURL: `http://localhost:${TEST_PORT}`,
    headless: true,
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'node --import tsx src/index.ts',
    url: `http://localhost:${TEST_PORT}`,
    reuseExistingServer: false,
    timeout: 20000,
    env: {
      LINKBENCH_PORT: String(TEST_PORT),
      LINKBENCH_DATA_DIR: process.env.LINKBENCH_DATA_DIR,
      LINKBENCH_NO_OPEN_BROWSER: '1',
    },
  },
});
