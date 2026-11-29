#!/usr/bin/env node
/**
 * 清理 Playwright 测试在 ~/.linkbench 下留下的会话数据。
 *
 *   node scripts/clean-test-data.mjs                        # 预演（默认，只列清单）
 *   node scripts/clean-test-data.mjs --apply               # 执行清理
 *   node scripts/clean-test-data.mjs --apply --purge-artifacts  # 连测试产物一起归档
 *   node scripts/clean-test-data.mjs --restore=<备份目录>   # 一键回滚
 *
 * 所有被移除的内容都「移动」到 ~/.linkbench/.test-cleanup-backup/<时间戳>/，
 * 不做不可逆删除；config.json / tree-order.json 会先原样备份再改写。
 * --quiet 供 Playwright globalTeardown 使用。
 */
import {
  existsSync, readdirSync, mkdirSync, renameSync, copyFileSync,
  readFileSync, writeFileSync, rmSync, cpSync, statSync, rmdirSync,
} from 'fs';
import { join, resolve, basename } from 'path';
import { homedir } from 'os';
import { fileURLToPath } from 'url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (k) => argv.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1);
const APPLY = flag('--apply');
const QUIET = flag('--quiet');
const PURGE_ARTIFACTS = flag('--purge-artifacts');
const NO_NOTIFY = flag('--no-notify');
const KEEP_CONFIG = flag('--no-config');   // 只清会话残留，不动 config.json
const RESTORE = opt('--restore');
const DATA_DIR = opt('--data-dir') || process.env.LINKBENCH_DATA_DIR || process.env.SERIAL_TOOL_DATA_DIR || join(homedir(), '.linkbench');

const SESSIONS = join(DATA_DIR, 'sessions');
const TRASH = join(DATA_DIR, '.trash');
const ORDER_FILE = join(DATA_DIR, 'tree-order.json');
const CONFIG_FILE = join(DATA_DIR, 'config.json');
const BACKUP_ROOT = join(DATA_DIR, '.test-cleanup-backup');

const say = (...args) => { if (!QUIET) console.log(...args); };

/** 用户真实数据：一律保留。新增自己的常用会话时可在这里补。 */
const KEEP = new Set([
  '蓝牙模块', 'ws28122', '蓝牙.json', 'stc12c2052.json',
  '.DS_Store', 'template.json', 'presets.json', '.test-cleanup-backup',
]);

/**
 * 测试用例里使用的会话/目录名前缀（tests/*.spec.ts 中的常量 + uniq() 生成的前缀）。
 * 新增测试用例若使用新前缀，请同步补到这里，否则残留不会被识别。
 */
const TEST_PREFIXES = new Set([
  'AlphaZ', 'AutoSession', 'Batch', 'Batch0', 'BetaZ', 'BleTest', 'Child', 'ChildSession',
  'ChildViaCtx', 'ConnTest', 'CopyMe', 'CtxDir', 'CtxSession', 'CtxTest', 'CtxVS', 'CutMe',
  'DblOpen', 'DelA', 'DelB', 'DeleteMe', 'Diag', 'DiagRenamed', 'Discard', 'DiscardMe',
  'DupA', 'DupB', 'ExportFields', 'ExportTcp', 'ExportTest', 'FldMenu', 'FoldChild',
  'FoldDir', 'FolderA', 'FromCtx', 'HelloSerial', 'HiddenP', 'KBChild', 'KBDir',
  'KBRenamed', 'KBSibling', 'KeepName', 'KeepThis', 'KeyP', 'MenuRename', 'MyDir',
  'MyFolder', 'NewName', 'OldName', 'OrdA', 'OrdB', 'OrdC', 'ParentDir', 'PasteDir',
  'PresetTest', 'Projects', 'RecvTest', 'RenameMe', 'Renamed', 'RenamedOK',
  'RenamedViaMenu', 'RootDir', 'SelA', 'SelB', 'SelC', 'SendTest', 'SerialTest',
  'Session1', 'ShouldNotExist', 'ShouldVanish', 'SubDir', 'SubSession', 'TargetDir',
  'TcpClient', 'TcpFail', 'TcpPersist', 'TcpServer', 'TcpTest', 'TcpUi', 'TestSession',
  'ThemePreview', 'ThemeTest', 'ToDelete', 'Toast', 'ToastFade', 'ToastTest', 'UnitA', 'UnitB',
  'ICO',   // 临时图标核对脚本创建的会话（ICO_COM_ / ICO_BLE_ / ICO_TCP_）
]);

/** 测试随机端口 / 测试发送文本的特征，用于识别 config.json 的测试残留。 */
const isEphemeralPort = (v) => Number.isInteger(v) && v >= 30000 && v <= 65535;
/** 4-tab 真实硬件 e2e 固定使用的端口（HW_TCP_PORT / 服务端监听端口） */
const TEST_PORTS = new Set([18821, 18831]);
const TEST_TEXTS = new Set([
  'EXPORT-ME', 'PING', 'HelloSerial', 'hello', 'hello world',
  'AA BB', 'AA BB CC', 'E4 BD A0 E5 A5 BD',
]);
const CONFIG_DEFAULTS = {
  connectionType: 'serial',
  tcpMode: 'client',
  tcpHost: '127.0.0.1',
  tcpPort: 8080,
  tcpBindHost: '0.0.0.0',
  tcpListenPort: 8888,
  sendInputText: '',
};

function isTestData(name) {
  if (name.startsWith('.__move_probe_')) return true;   // movePath 权限探针
  if (KEEP.has(name)) return false;
  if (name.startsWith('__probe') || name.startsWith('__rename')) return true;
  if (name.startsWith('E2E_HW_')) return true;            // 4-tab 真实硬件 e2e 的隔离会话
  // 主题预览 / 主题测试会话带下划线后缀，stem 归一化后仍非精确匹配，单独按前缀识别
  if (name.startsWith('ThemePreview') || name.startsWith('ThemeTest')) return true;
  let stem = name.replace(/\.json$/, '').replace(/ 副本$/, '');
  if (/[\u3400-\u9fff]/.test(stem)) return false;        // 中文名一律视为用户数据
  stem = stem
    .replace(/_\w{5,}_\d+$/, '')                          // uniq 后缀 _mw9fyd35_1
    .replace(/ \d+$/, '')                                 // 自动重命名 " 2"
    .replace(/_\d+$/, '');
  return TEST_PREFIXES.has(stem);
}

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

function moveEntry(from, to) {
  mkdirSync(resolve(to, '..'), { recursive: true });
  try {
    renameSync(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    const st = statSync(from);
    if (st.isDirectory()) cpSync(from, to, { recursive: true });
    else copyFileSync(from, to);
    rmSync(from, { recursive: st.isDirectory(), force: true });
  }
}

/** 通知在线服务重新扫描磁盘并广播 tree_updated；服务不在线或旧版本时静默跳过。 */
async function notifyServer() {
  if (NO_NOTIFY) return;
  try {
    const mod = await import('ws');
    const WebSocket = mod.default || mod.WebSocket;
    await new Promise((done) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; done(); } };
      let ws;
      try { ws = new WebSocket('ws://127.0.0.1:8765/ws'); } catch { finish(); return; }
      const timer = setTimeout(() => { try { ws.terminate(); } catch {} finish(); }, 2000);
      const close = () => { clearTimeout(timer); try { ws.close(); } catch {} finish(); };
      ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'refresh_tree', params: {} })));
      ws.on('message', () => close());
      ws.on('error', close);
      ws.on('close', finish);
    });
  } catch { /* ws 不可用或端口未监听：忽略 */ }
}

function doRestore(dir) {
  const manifest = readJson(join(dir, 'manifest.json'), null);
  if (!manifest) { console.error(`[clean] 备份清单不存在: ${dir}`); process.exit(1); }
  const restoreMoved = (sub, target) => {
    const src = join(dir, sub);
    if (!existsSync(src)) return 0;
    let n = 0;
    for (const name of readdirSync(src)) {
      const dest = join(target, name);
      if (existsSync(dest)) { console.log(`[clean] 跳过（目标已存在）: ${dest}`); continue; }
      moveEntry(join(src, name), dest);
      n++;
    }
    return n;
  };
  const a = restoreMoved('sessions', SESSIONS);
  const b = restoreMoved('trash', TRASH);
  for (const file of ['config.json', 'tree-order.json']) {
    const bak = join(dir, file);
    if (existsSync(bak)) copyFileSync(bak, join(DATA_DIR, file));
  }
  console.log(`[clean] 已回滚：会话 ${a} 项、回收站 ${b} 项，config/tree-order 已还原。`);
}

if (RESTORE) { doRestore(resolve(RESTORE)); process.exit(0); }

// ---------- 收集待清理项 ----------
/**
 * 递归收集会话 JSON：会话树支持多级目录，只扫一层会漏掉嵌套残留
 * （例如 蓝牙模块/TargetDir/ChildViaCtx.json 这种由测试创建的子会话）。
 */
function walkSessionFiles(dir, rel = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const relPath = rel ? join(rel, name) : name;
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) out.push(...walkSessionFiles(full, relPath));
    else if (name.endsWith('.json') && isTestData(name)) out.push(relPath);
  }
  return out;
}

const sessionHits = existsSync(SESSIONS) ? walkSessionFiles(SESSIONS).sort() : [];

/** 空目录里的测试目录（子文件已被上面识别，目录本身也要收走） */
function collectEmptyTestDirs() {
  const out = [];
  (function walk(dir, rel = '') {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (!st.isDirectory() || name.startsWith(".")) continue;
      const relPath = rel ? join(rel, name) : name;
      walk(full, relPath);
      // 只剩空目录、且名字是测试名 → 一并清理
      try {
        if (readdirSync(full).length === 0 && isTestData(name)) out.push(relPath);
      } catch { /* ignore */ }
    }
  })(SESSIONS);
  return out.sort();
}
const dirHits = collectEmptyTestDirs();
const trashHits = existsSync(TRASH) ? readdirSync(TRASH).sort() : [];

const orderRaw = existsSync(ORDER_FILE) ? readJson(ORDER_FILE, {}) : {};
const cleanedOrder = {};
let orderRemoved = 0;
for (const [dir, names] of Object.entries(orderRaw)) {
  if (!Array.isArray(names)) continue;
  const kept = names.filter((n) => !isTestData(n) && !n.startsWith('.'));
  orderRemoved += names.length - kept.length;
  if (kept.length) cleanedOrder[dir] = kept;
}

const config = existsSync(CONFIG_FILE) ? readJson(CONFIG_FILE, {}) : {};
const configChanges = [];
if (!KEEP_CONFIG) {
  if ((isEphemeralPort(config.tcpPort) || TEST_PORTS.has(config.tcpPort)) && config.tcpPort !== CONFIG_DEFAULTS.tcpPort) configChanges.push('tcpPort');
  if ((isEphemeralPort(config.tcpListenPort) || TEST_PORTS.has(config.tcpListenPort)) && config.tcpListenPort !== CONFIG_DEFAULTS.tcpListenPort) configChanges.push('tcpListenPort');
  if (TEST_TEXTS.has(String(config.sendInputText ?? '').trim())) configChanges.push('sendInputText');
  if (config.connectionType === 'tcp' && configChanges.length) configChanges.push('connectionType');
}

const artifacts = PURGE_ARTIFACTS
  ? ['test-results', 'playwright-report'].filter((d) => existsSync(join(PROJECT_ROOT, d)))
  : [];

// ---------- 预演输出 ----------
say(`[clean] 数据目录: ${DATA_DIR}`);
say(`[clean] 会话/目录残留 (${sessionHits.length}): ${sessionHits.join(', ') || '无'}`);
say(`[clean] 空测试目录 (${dirHits.length}): ${dirHits.join(', ') || '无'}`);
say(`[clean] 回收站条目 (${trashHits.length}): ${trashHits.join(', ') || '无'}`);
say(`[clean] tree-order 待剔除条目: ${orderRemoved}`);
say(`[clean] config 待恢复字段: ${configChanges.join(', ') || '无'}`);
say(`[clean] 测试产物归档: ${artifacts.join(', ') || '（保留，可用 --purge-artifacts 一并归档）'}`);

if (!APPLY) {
  say('[clean] 预演模式，未改动任何文件。执行清追加 --apply；回滚用 --restore=<备份目录>。');
  process.exit(0);
}

if (!sessionHits.length && !dirHits.length && !trashHits.length && !orderRemoved && !configChanges.length && !artifacts.length) {
  say('[clean] 没有需要清理的测试数据。');
  await notifyServer();
  process.exit(0);
}

// ---------- 执行清理（全部可回滚） ----------
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backup = join(BACKUP_ROOT, stamp);
mkdirSync(join(backup, 'sessions'), { recursive: true });
mkdirSync(join(backup, 'trash'), { recursive: true });
if (existsSync(CONFIG_FILE)) copyFileSync(CONFIG_FILE, join(backup, 'config.json'));
if (existsSync(ORDER_FILE)) copyFileSync(ORDER_FILE, join(backup, 'tree-order.json'));

const moved = { sessions: [], trash: [], artifacts: [] };
try {
  for (const name of sessionHits) {
    moveEntry(join(SESSIONS, name), join(backup, 'sessions', name));
    moved.sessions.push(name);
  }
  // 子项清空后剩下的测试目录（TargetDir / Projects 等）一并移走
  if (existsSync(SESSIONS)) {
    const dirs = [];
    (function collectDirs(dir, rel = '') {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        let st;
        try { st = statSync(full); } catch { continue; }
        if (!st.isDirectory()) continue;
        const relPath = rel ? join(rel, name) : name;
        dirs.push(relPath);
        collectDirs(full, relPath);
      }
    })(SESSIONS);
    for (const relPath of dirs.sort((a, b) => b.length - a.length)) {
      const full = join(SESSIONS, relPath);
      if (!existsSync(full) || readdirSync(full).length) continue;
      if (!isTestData(basename(relPath))) continue;
      const dest = join(backup, 'sessions', relPath);
      if (existsSync(dest)) {
        // 子文件已按相对路径备份过，目录只需移走空的壳
        try { rmdirSync(full); moved.sessions.push(relPath + '/'); } catch { /* 非空则保留 */ }
        continue;
      }
      moveEntry(full, dest);
      moved.sessions.push(relPath + '/');
    }
  }
  for (const name of trashHits) {
    moveEntry(join(TRASH, name), join(backup, 'trash', name));
    moved.trash.push(name);
  }
  if (orderRemoved) writeFileSync(ORDER_FILE, JSON.stringify(cleanedOrder, null, 2) + '\n');
  if (configChanges.length) {
    for (const key of configChanges) config[key] = CONFIG_DEFAULTS[key];
    writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + '\n');
  }
  if (artifacts.length) {
    mkdirSync(join(backup, 'artifacts'), { recursive: true });
    for (const name of artifacts) {
      moveEntry(join(PROJECT_ROOT, name), join(backup, 'artifacts', name));
      moved.artifacts.push(name);
    }
  }
} catch (err) {
  // 中途失败：把已经移走的内容放回原处，避免留下半成品
  console.error(`[clean] 清理中断: ${err.code || ''} ${err.message}`);
  for (const name of moved.sessions) moveEntry(join(backup, 'sessions', name), join(SESSIONS, name));
  for (const name of moved.trash) moveEntry(join(backup, 'trash', name), join(TRASH, name));
  console.error('[clean] 已回滚本次已移动项；数据未丢失。若在受限环境，请在系统终端重试。');
  process.exit(1);
}

writeFileSync(join(backup, 'manifest.json'), JSON.stringify({
  createdAt: new Date().toISOString(), dataDir: DATA_DIR, ...moved,
  configChanges, orderRemoved,
}, null, 2) + '\n');

say(`[clean] 已清理：会话 ${moved.sessions.length} 项 / 回收站 ${moved.trash.length} 项 / 顺序条目 ${orderRemoved} 个 / 配置字段 ${configChanges.length} 个 / 产物 ${moved.artifacts.length} 个`);
say(`[clean] 备份（可回滚）: ${backup}`);
say(`[clean] 回滚命令: node scripts/clean-test-data.mjs --restore=${backup}`);

await notifyServer();
