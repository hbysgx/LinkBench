import { spawnSync } from 'child_process';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/**
 * 每轮 Playwright 测试结束后自动清理测试会话数据（含失败场景）。
 * 清理脚本默认全部「移动」到备份目录，可用 --restore 一键回滚。
 */
export default async function globalTeardown() {
  const run = spawnSync(process.execPath, ['scripts/clean-test-data.mjs', '--apply'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
  });
  if (run.status !== 0) {
    console.warn('[clean] 自动清理测试数据未成功：', (run.stderr || run.stdout || '').trim());
    console.warn('[clean] 可在系统终端手动执行： npm run clean:test-data:apply');
  }
}
