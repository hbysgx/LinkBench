#!/usr/bin/env node
/**
 * 静态检查：禁止浏览器原生弹窗。
 *
 * 规则见 AGENTS.md。由 `npm run check:ui` 直接执行，
 * 并通过 package.json 的 prebuild 在每次 `npm run build` 前自动拦截。
 *
 * 扫描范围：src/ bin/ tests/ 下的 .html/.ts/.js/.mjs/.cjs
 * 跳过：纯注释行、node_modules、dist、测试产物等生成目录。
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TARGET_DIRS = ['src', 'bin', 'tests'];
const FILE_EXT = /\.(html?|ts|js|mjs|cjs)$/i;

// 前面必须不是标识符字符，避免误报 showConfirm() / showPrompt() 等自定义函数。
// 同时覆盖 window.alert() / window.confirm() / window.prompt() 形式。
const NATIVE_DIALOG = /(?:^|[^A-Za-z0-9_$])(?:window\s*\.\s*)?(alert|confirm|prompt)\s*\(/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|<!--|#)/;

function collect(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', 'test-results', 'playwright-report', '.workbuddy'].includes(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) collect(full, out);
    else if (FILE_EXT.test(name)) out.push(full);
  }
  return out;
}

const violations = [];
let scanned = 0;

for (const dir of TARGET_DIRS) {
  for (const file of collect(join(ROOT, dir))) {
    scanned += 1;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (COMMENT_LINE.test(line)) return;
      const m = line.match(NATIVE_DIALOG);
      if (m) {
        violations.push({
          file: relative(ROOT, file),
          line: i + 1,
          api: m[1],
          code: line.trim().slice(0, 120),
        });
      }
    });
  }
}

if (violations.length > 0) {
  console.error(`\n[no-native-dialog] 检测到 ${violations.length} 处浏览器原生弹窗调用（项目禁止使用）：\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  ${v.api}(...)  →  ${v.code}`);
  }
  console.error('\n请改用 src/public/index.html 中的 showConfirm / showPrompt / showAlert，详见 AGENTS.md。\n');
  process.exit(1);
}

console.log(`[no-native-dialog] OK — 已扫描 ${scanned} 个文件，未发现浏览器原生弹窗。`);
