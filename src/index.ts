/**
 * LinkBench - 链路调试台
 * 主入口: HTTP 服务器 + WebSocket 实时通信
 *
 * 多会话 tabs：每个 tabId 持有独立连接上下文（config / presets / logs / serial / tcp）。
 * 切换 tab 不关闭连接，只有 close_tab（或对应会话节点被删除）才释放该 tab 的连接。
 * BLE 因底层 noble 是进程级单例，采用全局 bleManager + bleOwnerTabId 独占。
 */

import { AppConfig } from "./app-config";
import { PresetStore, createDefaultPresetGroups, type PresetGroup } from "./preset-store";
import { SessionStore, type LogEntry, type TreeNode } from "./session-store";
import { SerialPortManager, isSerialPortAvailable, compilePayload, type SerialConfig, type LineEnding } from "./serial-port";
import { BleManager, getBleStatus, type BleDevice, type BleUuids } from "./ble-manager";
import { TcpManager, normalizeTcpConfig } from "./tcp-manager";
import { dirname, basename, resolve } from "path";
import { execFile } from "child_process";

// ---- 初始化：全局共享资源 ----

const appConfig = new AppConfig();       // 全局默认配置 / UI 偏好，落盘 config.json
const presetStore = new PresetStore();   // 全局默认预设模板，落盘 presets.json
const sessionStore = new SessionStore();
const bleManager = new BleManager();     // 进程级单例，不能多实例化

/** 当前激活的传输层 */
type Transport = "serial" | "ble" | "tcp";

interface TabContext {
  tabId: string;
  nodeId: string;
  sessionId: string | null;
  filePath: string | null;
  name: string;
  loaded: boolean;
  config: typeof appConfig.data;
  presets: PresetGroup[];
  logEntries: LogEntry[];
  transport: Transport;
  serial: SerialPortManager;
  tcp: TcpManager;
}

const FALLBACK_TAB_ID = "__default__";
const tabs = new Map<string, TabContext>();
let defaultTabId: string | null = null;
let bleOwnerTabId: string | null = null;

// 兼容镜像：树操作类 RPC 沿用原有「当前会话」语义，由 open_tab / set_active_tab 同步
let currentTree = sessionStore.buildTree();
let activeSessionId: string | null = null;
let activeSessionPath: string | null = null;
let activeFilePath: string | null = null;

/** 面板宽度 / 显隐是全局 UI 偏好，不随 tab 隔离 */
const GLOBAL_UI_KEYS = ["sessionPanelWidth", "presetPanelWidth", "sessionPanelVisible", "presetPanelVisible"] as const;

/** 调用系统文件管理器打开目录。受限环境（沙箱 / 无桌面）会返回失败原因，供前端展示可复制路径。 */
function openDirectoryInOS(dir: string): Promise<{ ok: boolean; reason?: string }> {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  return new Promise((resolve) => {
    // execFile 不经过 shell，避免路径中的空格 / 特殊字符被解释；timeout 会终止卡住的命令
    execFile(cmd, [dir], { timeout: 3000 }, (error: Error | null) => {
      if (!error) { resolve({ ok: true }); return; }
      // Windows 的 explorer.exe 成功打开时也常返回 1
      const code = (error as unknown as { code?: number | string }).code;
      const ok = code === 0 || (process.platform === "win32" && code === 1);
      resolve(ok ? { ok: true } : { ok: false, reason: error.message });
    });
  });
}

// ---- 工具函数 ----

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** 临时把 appConfig.data 换成指定配置，复用 toSerialConfig / toTcpConfig 等转换方法 */
function withConfig<T>(cfg: typeof appConfig.data, fn: () => T): T {
  const saved = appConfig.data;
  (appConfig as any).data = cfg;
  try { return fn(); } finally { (appConfig as any).data = saved; }
}

function managerOf(ctx: TabContext): SerialPortManager | BleManager | TcpManager {
  if (ctx.transport === "ble") return bleManager;
  if (ctx.transport === "tcp") return ctx.tcp;
  return ctx.serial;
}

/** 统一的连接状态（前端 serial_open / serial_device 字段兼容所有传输层） */
function connectionState(ctx: TabContext) {
  const m = managerOf(ctx);
  return {
    serialOpen: m.isOpen,
    serialDevice: m.currentDevice,
    serialError: m.lastError,
    serialConfig: ctx.transport === "serial" ? ctx.serial.currentConfig : null,
    activeTransport: ctx.transport,
    tcpStatus: ctx.tcp.getStatus(),
  };
}

function ensureTab(tabId: string): TabContext {
  const existing = tabs.get(tabId);
  if (existing) return existing;
  const ctx: TabContext = {
    tabId,
    nodeId: tabId,
    sessionId: null,
    filePath: null,
    name: "",
    loaded: false,
    config: JSON.parse(JSON.stringify(appConfig.data)),
    presets: JSON.parse(JSON.stringify(presetStore.groups)),
    logEntries: [],
    transport: "serial",
    serial: new SerialPortManager(),
    tcp: new TcpManager(),
  };
  tabs.set(tabId, ctx);
  bindTabEvents(ctx);
  return ctx;
}

/** 所有 RPC 都从 params.tabId 解析目标上下文；无 tabId 时回退到活动 tab / 兜底 tab */
function tabOf(p: any): TabContext {
  return ensureTab(p?.tabId || defaultTabId || FALLBACK_TAB_ID);
}

function nodeOf(ctx: TabContext): TreeNode | null {
  if (ctx.filePath) {
    const n = sessionStore.findByFilePath(currentTree, ctx.filePath);
    if (n) return n;
  }
  return sessionStore.findNode(currentTree, ctx.nodeId);
}

/** 给这个 tab 自己的两个 manager 注册事件，回调闭包捕获 tabId，绝不写全局 activeTransport */
function bindTabEvents(ctx: TabContext): void {
  const tabId = ctx.tabId;
  ctx.serial.on("data", (evt: any) => pushEntry(tabId, evt));
  ctx.serial.on("error", (err: string) => broadcast({ type: "serial_error", tabId, message: err }));
  ctx.serial.on("close", () => broadcast({ type: "serial_closed", tabId }));
  ctx.serial.on("open", (device: any) => {
    ctx.transport = "serial";
    broadcast({ type: "serial_opened", tabId, device });
  });
  ctx.tcp.on("data", (evt: any) => pushEntry(tabId, evt));
  ctx.tcp.on("error", (err: string) => broadcast({ type: "serial_error", tabId, message: err }));
  ctx.tcp.on("close", () => broadcast({ type: "serial_closed", tabId }));
  ctx.tcp.on("open", (device: any) => {
    ctx.transport = "tcp";
    broadcast({ type: "serial_opened", tabId, device });
  });
  ctx.tcp.on("status", (status: any) => broadcast({ type: "tcp_status", tabId, status }));
}

function bleOwner(): TabContext | null {
  return bleOwnerTabId ? tabs.get(bleOwnerTabId) ?? null : null;
}

type RxEvent = { direction: "RX" | "TX"; data: number[]; timestamp: string };

function pushEntry(tabId: string, evt: RxEvent): void {
  const ctx = tabs.get(tabId);
  if (!ctx) return;
  appendEntry(ctx, { id: uuid(), timestamp: evt.timestamp, direction: evt.direction, data: evt.data });
}

/** RX 与 TX 回显统一入口：per-tab 日志 + 5000 上限 + 带 tabId 广播 */
function appendEntry(ctx: TabContext, entry: LogEntry): void {
  ctx.logEntries.push(entry);
  if (ctx.logEntries.length > 5000) ctx.logEntries = ctx.logEntries.slice(-5000);
  broadcast({ type: "log_entry", tabId: ctx.tabId, entry });
}

/** 用临时对象承接 applySession 的就地改写，避免污染全局 config / presets */
function applySessionSnapshot(ctx: TabContext, session: any): void {
  const cfg: typeof appConfig.data = JSON.parse(JSON.stringify(appConfig.data));
  const groups: PresetGroup[] = [];
  sessionStore.applySession(cfg, groups, session);
  ctx.config = cfg;
  ctx.presets = groups;
  ctx.logEntries = Array.isArray(session?.entries) ? session.entries.slice() : [];
}

/** 预设编辑作用到指定数组（PresetStore 的方法都绑在 this.groups 上） */
function presetStoreFor(ctx: TabContext): PresetStore {
  const s = new PresetStore();
  s.groups = ctx.presets;
  return s;
}

/** 编辑后同步：写回全局默认模板 + 广播给每个已打开 tab，避免其它 tab 预设滞后 */
function syncPresets(ctx: TabContext, s: PresetStore): void {
  ctx.presets = s.groups; // removeGroup / importGroups 会替换数组引用
  s.save();
  for (const other of tabs.values()) {
    if (other !== ctx && other.tabId !== FALLBACK_TAB_ID) {
      other.presets = JSON.parse(JSON.stringify(ctx.presets));
    }
  }
  for (const other of tabs.values()) {
    if (other.tabId === FALLBACK_TAB_ID) continue;
    broadcast({ type: "presets_updated", tabId: other.tabId, groups: other.presets });
  }
}

/** BLE 是进程级独占：先设 owner 再连接，保证 open 事件能路由回正确 tab */
async function connectBle(ctx: TabContext, device: BleDevice, uuids: Partial<BleUuids>): Promise<void> {
  if (bleManager.isConnecting) throw new Error("蓝牙设备正在连接，请稍候");
  if (bleManager.isOpen) {
    const owner = bleOwnerTabId ? tabs.get(bleOwnerTabId) : undefined;
    throw new Error(`蓝牙为全局独占资源，会话「${owner?.name || "其它会话"}」正在使用，请先断开该会话`);
  }
  bleOwnerTabId = ctx.tabId;
  try {
    await bleManager.connect(device, uuids);
    ctx.transport = "ble";
  } catch (e) {
    if (bleOwnerTabId === ctx.tabId) bleOwnerTabId = null;
    throw e;
  }
}

/** 只返回用户实际填写的 BLE UUID。留空时 BleManager 会按特征属性自动回退，
 *  不要把 NUS 默认值补进来 —— 那会被判定为「用户显式指定」而禁用回退。 */
function bleUuidsFromConfig(cfg: typeof appConfig.data): Partial<BleUuids> {
  const out: Partial<BleUuids> = {};
  if (cfg.bleServiceUuid) out.service = cfg.bleServiceUuid;
  if (cfg.bleWriteUuid) out.write = cfg.bleWriteUuid;
  if (cfg.bleNotifyUuid) out.notify = cfg.bleNotifyUuid;
  return out;
}

/** 只在首次打开 tab 时按该会话的 config 尝试自动连接 */
async function tryAutoConnect(ctx: TabContext): Promise<string | null> {
  const cfg = ctx.config;
  if (!cfg.autoConnect) return null;
  try {
    if (cfg.connectionType === "tcp") {
      const tcfg = withConfig(cfg, () => appConfig.toTcpConfig());
      ctx.transport = "tcp";
      await ctx.tcp.open(tcfg);
    } else if (cfg.connectionType === "ble" && (cfg as any).lastBleDevice) {
      await connectBle(ctx, (cfg as any).lastBleDevice as BleDevice, bleUuidsFromConfig(cfg));
    } else if (cfg.lastDevicePath) {
      const scfg = withConfig(cfg, () => appConfig.toSerialConfig());
      await ctx.serial.open({ path: cfg.lastDevicePath }, scfg);
      ctx.transport = "serial";
    }
  } catch (err: any) {
    const message = err?.message || String(err);
    broadcast({ type: "serial_error", tabId: ctx.tabId, message: `自动连接失败: ${message}` });
    return message;
  }
  return null;
}

/** 打开（或幂等返回）一个 tab 的会话数据；全程不关闭任何已有连接 */
async function openTab(nodeId: string, tabId: string): Promise<any> {
  const node = sessionStore.findNode(currentTree, nodeId);
  if (!node || node.kind !== "session") return { error: "会话不存在" };

  const ctx = ensureTab(tabId);
  ctx.nodeId = nodeId;
  ctx.name = node.name;
  ctx.sessionId = node.sessionId ?? null;
  ctx.filePath = node.filePath;

  const firstLoad = !ctx.loaded;
  if (firstLoad) {
    const data = sessionStore.loadSession(node);
    if (data) applySessionSnapshot(ctx, data.session);
    ctx.loaded = true;
    const n = nodeOf(ctx);
    if (n) sessionStore.saveSession(n, ctx.config, ctx.presets, ctx.logEntries);
  }

  activeSessionId = ctx.sessionId;
  activeSessionPath = ctx.filePath;
  activeFilePath = null;
  defaultTabId = tabId;

  const autoOpenError = firstLoad ? await tryAutoConnect(ctx) : null;
  const m = managerOf(ctx);

  // 字段平铺，与前端 mergeTabResult / TAB_FIELDS 对齐
  return {
    tabId,
    nodeId,
    name: ctx.name,
    sessionId: ctx.sessionId,
    filePath: ctx.filePath,
    session: { id: ctx.sessionId },
    config: ctx.config,
    presets: ctx.presets,
    logEntries: ctx.logEntries,
    activeSessionId: ctx.sessionId,
    activeFilePath: null,
    transport: ctx.transport,
    serialOpen: m.isOpen,
    serialDevice: m.currentDevice,
    serialError: m.lastError,
    tcpStatus: ctx.tcp.getStatus(),
    tree: currentTree,
    autoOpenError,
  };
}

/** 释放一个 tab 的全部连接资源 */
async function disposeTab(tabId: string, notify = true): Promise<void> {
  const ctx = tabs.get(tabId);
  if (!ctx) return;
  try { if (ctx.serial.isOpen) await ctx.serial.close(); } catch { /* 已断开 */ }
  try { await ctx.tcp.close(); } catch { /* 未连接 */ }
  if (bleOwnerTabId === tabId) {
    try { await bleManager.disconnect(); } catch { /* 已断开 */ }
    bleOwnerTabId = null;
  }
  ctx.serial.removeAllListeners();
  ctx.tcp.removeAllListeners();
  tabs.delete(tabId);
  if (defaultTabId === tabId) {
    defaultTabId = null;
    for (const k of tabs.keys()) {
      if (k !== FALLBACK_TAB_ID) { defaultTabId = k; break; }
    }
  }
  if (notify) broadcast({ type: "tab_closed", tabId });
}

/** 会话节点被删除后，关掉对应 tab 的连接并通知前端移除。优先按 sessionId 判定（rename/move 不改 sessionId）。 */
function pruneTabs(): void {
  for (const tabId of Array.from(tabs.keys())) {
    if (tabId === FALLBACK_TAB_ID) continue;
    const ctx = tabs.get(tabId)!;
    const bySession = ctx.sessionId ? sessionStore.findBySessionId(currentTree, ctx.sessionId) : null;
    const byPath = ctx.filePath ? sessionStore.findByFilePath(currentTree, ctx.filePath) : null;
    if (!bySession && !byPath) void disposeTab(tabId, true);
  }
}

// ---- WebSocket 消息处理 ----

type WSMessage = {
  id?: number;
  method: string;
  params?: any;
};

async function handleMessage(ws: any, msg: WSMessage): Promise<void> {
  const { id, method, params } = msg;
  const p = params || {};

  try {
    let result: any;
    // 统一解析目标 tab；树 / 设备类 RPC 忽略 ctx，但 ensureTab 是惰性的、无副作用
    const ctx = tabOf(p);

    switch (method) {
      // ---- 设备列表 ----
      case "list_devices": {
        const devices = await SerialPortManager.listDevices();
        result = {
          devices,
          serialPortStatus: { available: isSerialPortAvailable(), reason: SerialPortManager.unavailableReason() },
          bleStatus: getBleStatus(),
          tcpStatus: ctx.tcp.getStatus(),
        };
        break;
      }

      // ---- 串口操作 ----
      case "open_port": {
        const { device, config } = p;
        await ctx.serial.open(device, config);
        ctx.transport = "serial";
        ctx.config.lastDevicePath = device.path;
        ctx.config.connectionType = "serial";
        withConfig(ctx.config, () => appConfig.updateFromSerialConfig(config));
        appConfig.updateFromSerialConfig(config);
        appConfig.data.lastDevicePath = device.path;
        appConfig.data.connectionType = "serial";
        appConfig.save();
        result = { success: true, device };
        break;
      }

      case "close_port": {
        await ctx.serial.close();
        result = { success: true };
        break;
      }

      // ---- 蓝牙 BLE 操作（全局扫描 / 独占连接） ----
      case "ble_scan_start": {
        await bleManager.startScan((device) => broadcast({ type: "ble_device", device }));
        result = { success: true, devices: bleManager.getDiscovered() };
        break;
      }

      case "ble_scan_stop": {
        const devices = await bleManager.stopScan();
        result = { success: true, devices };
        break;
      }

      case "ble_connect": {
        const { device, uuids } = p;
        await connectBle(ctx, device, uuids || bleUuidsFromConfig(ctx.config));
        ctx.config.connectionType = "ble";
        ctx.config.lastBleDevice = { id: device.id, name: device.name };
        appConfig.data.connectionType = "ble";
        appConfig.data.lastBleDevice = { id: device.id, name: device.name };
        appConfig.save();
        result = { success: true, device, discovery: bleManager.getDiscovery() };
        break;
      }

      case "ble_info": {
        // 已连接设备实际暴露的服务/特征树 + 当前选中的收发通道（诊断用）
        result = {
          success: true,
          device: bleManager.currentDevice,
          open: bleManager.isOpen,
          ...bleManager.getDiscovery(),
        };
        break;
      }

      case "ble_disconnect": {
        if (bleOwnerTabId && bleOwnerTabId !== ctx.tabId) {
          throw new Error("当前会话未持有蓝牙连接，无法断开其它会话的设备");
        }
        await bleManager.disconnect();
        bleOwnerTabId = null;
        ctx.transport = "serial";
        result = { success: true };
        break;
      }

      // ---- TCP/IP 操作 ----
      case "tcp_connect": {
        const cfg = normalizeTcpConfig(p.config);
        const isServer = cfg.mode === "server";
        Object.assign(ctx.config, {
          connectionType: "tcp" as const,
          tcpMode: cfg.mode,
          tcpReconnect: cfg.reconnect,
          tcpReconnectInterval: cfg.reconnectInterval,
          ...(isServer
            ? { tcpBindHost: cfg.host, tcpListenPort: cfg.port }
            : { tcpHost: cfg.host, tcpPort: cfg.port }),
        });
        Object.assign(appConfig.data, {
          connectionType: "tcp" as const,
          tcpMode: cfg.mode,
          tcpReconnect: cfg.reconnect,
          tcpReconnectInterval: cfg.reconnectInterval,
          ...(isServer
            ? { tcpBindHost: cfg.host, tcpListenPort: cfg.port }
            : { tcpHost: cfg.host, tcpPort: cfg.port }),
        });
        appConfig.save();
        // 只清掉本 tab 残留的连接/重连状态，不影响其它 tab
        const prev = ctx.tcp.getStatus();
        if (ctx.tcp.isOpen || prev.listening || prev.reconnecting) {
          await ctx.tcp.close();
        }
        ctx.transport = "tcp";
        await ctx.tcp.open(cfg);
        result = { success: true, tcpStatus: ctx.tcp.getStatus() };
        break;
      }

      case "tcp_disconnect": {
        await ctx.tcp.close();
        result = { success: true };
        break;
      }

      // ---- 发送 ----
      case "send_data": {
        const { text, mode, appendNewline } = p;
        let bytes: number[];

        if (mode === "hex") {
          const compiled = compilePayload(text, "hex");
          if (!compiled) {
            result = { error: "HEX 格式错误" };
            break;
          }
          bytes = compiled;
          if (appendNewline) bytes.push(0x0D, 0x0A);
        } else {
          bytes = Array.from(new TextEncoder().encode(text));
          if (appendNewline) bytes.push(0x0D, 0x0A);
        }

        if (ctx.transport === "ble" && bleOwnerTabId !== ctx.tabId) {
          result = { success: false, error: "当前会话未持有蓝牙连接" };
          break;
        }
        const mgr = managerOf(ctx);
        const ok = await mgr.send(bytes);
        if (ok && ctx.config.localEcho) {
          appendEntry(ctx, { id: uuid(), timestamp: new Date().toISOString(), direction: "TX", data: bytes });
        }
        result = ok ? { success: true } : { success: false, error: mgr.lastError || "发送失败：设备未连接" };
        break;
      }

      case "send_preset": {
        const { command, appendNewline } = p;
        const compiled = compilePayload(command.payload, command.displayMode);
        if (!compiled) {
          result = { error: "HEX 格式错误" };
          break;
        }
        let bytes = compiled;
        if (appendNewline !== undefined ? appendNewline : command.appendNewline) {
          bytes = [...bytes, 0x0D, 0x0A];
        }
        if (ctx.transport === "ble" && bleOwnerTabId !== ctx.tabId) {
          result = { success: false, error: "当前会话未持有蓝牙连接" };
          break;
        }
        const mgr = managerOf(ctx);
        const ok = await mgr.send(bytes);
        if (ok && ctx.config.localEcho) {
          appendEntry(ctx, { id: uuid(), timestamp: new Date().toISOString(), direction: "TX", data: bytes });
        }
        result = ok ? { success: true } : { success: false, error: mgr.lastError || "发送失败：设备未连接" };
        break;
      }

      case "get_state": {
        result = getFullState();
        break;
      }

      // ---- 配置操作 ----
      case "update_config": {
        const patch = Object.assign({}, p);
        delete patch.tabId;

        // tab 可能还没真正加载会话（前端 open_tab 是异步的，用户紧接着改设置就会抢跑）。
        // 这时 ctx.config 只是全局配置的副本，直接往会话文件里写会覆盖设备选择等字段，
        // 所以先补一次加载，再把本次 patch 叠上去。
        const node = nodeOf(ctx);
        if (node && !ctx.loaded) {
          const data = sessionStore.loadSession(node);
          if (data) {
            applySessionSnapshot(ctx, data.session);
            ctx.loaded = true;
          }
        }

        Object.assign(ctx.config, patch);
        let globalChanged = false;
        for (const k of GLOBAL_UI_KEYS) {
          if (patch[k] !== undefined) {
            (appConfig.data as any)[k] = patch[k];
            globalChanged = true;
          }
        }
        if (globalChanged) appConfig.save();
        if (node && ctx.loaded) sessionStore.saveSession(node, ctx.config, ctx.presets, ctx.logEntries);

        // 传输类型 / TCP 模式直接显示在树节点上（图标 + COM/BLE/TCP 标签）。
        // saveSession 只写磁盘，currentTree 缓存里的节点不会自己变；
        // 页面刷新时 initial_state 带回的是这棵缓存树，会读到旧类型。
        if (node && (patch.connectionType !== undefined || patch.tcpMode !== undefined)) {
          const ct = ctx.config.connectionType === "ble" || ctx.config.connectionType === "tcp"
            ? ctx.config.connectionType : "serial";
          node.connectionType = ct;
          node.tcpMode = ctx.config.tcpMode === "server" ? "server" : "client";
          broadcast({ type: "tree_updated", tree: currentTree });
        }

        broadcast({ type: "config_updated", tabId: ctx.tabId, config: ctx.config });
        result = { success: true };
        break;
      }

      case "reset_config": {
        appConfig.resetAll();
        ctx.config = JSON.parse(JSON.stringify(appConfig.data));
        broadcast({ type: "config_updated", tabId: ctx.tabId, config: ctx.config });
        result = { success: true };
        break;
      }

      // ---- 预设操作 ----
      case "add_group": {
        const s = presetStoreFor(ctx);
        const g = s.addGroup(p.name);
        syncPresets(ctx, s);
        result = { group: g };
        break;
      }

      case "remove_group": {
        const s = presetStoreFor(ctx);
        s.removeGroup(p.id);
        syncPresets(ctx, s);
        result = { success: true };
        break;
      }

      case "add_command": {
        const s = presetStoreFor(ctx);
        const c = s.addCommand(p.command, p.groupId);
        syncPresets(ctx, s);
        result = { command: c };
        break;
      }

      case "update_command": {
        const s = presetStoreFor(ctx);
        s.updateCommand(p.command, p.groupId);
        syncPresets(ctx, s);
        result = { success: true };
        break;
      }

      case "remove_command": {
        const s = presetStoreFor(ctx);
        s.removeCommand(p.cmdId, p.groupId);
        syncPresets(ctx, s);
        result = { success: true };
        break;
      }

      case "preset_template": {
        // 默认数据模板，供导入弹窗"恢复默认模板"使用
        result = { template: createDefaultPresetGroups() };
        break;
      }

      case "import_presets": {
        const s = presetStoreFor(ctx);
        const stats = s.importGroups(p.groups, p.replace !== false);
        syncPresets(ctx, s);
        result = stats;
        break;
      }

      // ---- 会话操作 ----
      case "get_tree": {
        currentTree = sessionStore.buildTree();
        if (activeSessionPath && !sessionStore.findByFilePath(currentTree, activeSessionPath)) {
          activeSessionId = null;
          activeSessionPath = null;
        }
        if (activeFilePath && !sessionStore.findByFilePath(currentTree, activeFilePath)) {
          activeFilePath = null;
        }
        pruneTabs();
        result = { tree: currentTree, activeSessionId, activeFilePath, logEntries: ctx.logEntries };
        break;
      }

      // 外部（如测试清理脚本）改动了会话目录后，重扫磁盘并通知所有在线页面刷新树
      case "refresh_tree": {
        currentTree = sessionStore.buildTree();
        if (activeSessionPath && !sessionStore.findByFilePath(currentTree, activeSessionPath)) {
          activeSessionId = null;
          activeSessionPath = null;
        }
        if (activeFilePath && !sessionStore.findByFilePath(currentTree, activeFilePath)) {
          activeFilePath = null;
        }
        pruneTabs();
        result = { tree: currentTree, activeSessionId, activeFilePath };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "new_session": {
        const { node, tree } = sessionStore.newSession(
          p.name, p.parentId ?? null,
          appConfig.data, presetStore.groups, currentTree
        );
        currentTree = sessionStore.buildTree();
        // 不再自动 applySession 覆写全局：前端拿到 res.node 后会走 open_tab 打开新 tab
        result = { node, tree: currentTree, activeSessionId: node.sessionId ?? null };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "new_folder": {
        const { node, tree } = sessionStore.newFolder(
          p.name, p.parentId ?? null, currentTree
        );
        currentTree = sessionStore.buildTree();
        result = { node, tree: currentTree };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      /** 首次打开 tab：只加载该会话数据，绝不关闭任何已有连接 */
      case "open_tab": {
        result = await openTab(p.nodeId, p.tabId || p.nodeId);
        break;
      }

      /** 关闭 tab：这是唯一由前端主动触发的断开连接路径（删除会话节点时走 pruneTabs） */
      case "close_tab": {
        await disposeTab(p.tabId, false);
        result = { success: true };
        break;
      }

      /** 纯前端切换：仅记录活跃 tab，允许 tab 尚未创建，不断开任何连接 */
      case "set_active_tab": {
        const tabId = p.tabId || null;
        defaultTabId = tabId;
        const c = tabId ? tabs.get(tabId) : null;
        if (c) {
          activeSessionId = c.sessionId;
          activeSessionPath = c.filePath;
          activeFilePath = null;
        }
        result = { success: true };
        break;
      }

      /** 兼容别名：老调用方仍可用 load_session，语义已改为"打开/返回 tab" */
      case "load_session": {
        const tabId = p.tabId || p.nodeId || defaultTabId || FALLBACK_TAB_ID;
        const res = await openTab(p.nodeId, tabId);
        result = res;
        if (!res.error) broadcast({ type: "session_loaded", tabId, ...res });
        break;
      }

      case "save_session": {
        const node = nodeOf(ctx);
        if (node) sessionStore.saveSession(node, ctx.config, ctx.presets, ctx.logEntries);
        result = { success: true };
        break;
      }

      case "delete_node": {
        const node = sessionStore.findNode(currentTree, p.nodeId);
        if (node) {
          if (activeSessionPath === node.filePath || (!activeSessionPath && activeSessionId === node.sessionId)) {
            activeSessionId = null;
            activeSessionPath = null;
          }
          if (activeFilePath === node.filePath) {
            activeFilePath = null;
          }
          currentTree = sessionStore.deleteNode(node, currentTree);
          currentTree = sessionStore.buildTree();
          pruneTabs();
        }
        result = { tree: currentTree };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "rename_node": {
        const node = p.nodeId ? sessionStore.findNode(currentTree, p.nodeId) : null;
        if (!node) throw new Error("节点不存在，请刷新会话树后重试");
        const oldPath = node.filePath;
        currentTree = sessionStore.renameNode(node, p.newName ?? "", currentTree);
        if (activeSessionPath === oldPath) activeSessionPath = node.filePath;
        currentTree = sessionStore.buildTree();
        result = { tree: currentTree };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "move_node": {
        const node = sessionStore.findNode(currentTree, p.nodeId);
        if (node) {
          const oldPath = node.filePath;
          currentTree = sessionStore.moveNode(node, p.targetId ?? null, currentTree);
          if (activeSessionPath === oldPath) activeSessionPath = node.filePath;
          currentTree = sessionStore.buildTree();
        }
        result = { tree: currentTree };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      // ---- 会话树：批量操作 / 复制粘贴 / 排序 / 撤销（VS Code 风格） ----
      case "delete_nodes": {
        const ids: string[] = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        const nodes = ids
          .map((nid) => sessionStore.findNode(currentTree, nid))
          .filter((n): n is TreeNode => !!n);
        if (nodes.length) {
          for (const node of nodes) {
            const prefix = node.filePath + "/";
            if (activeSessionPath === node.filePath || activeSessionPath?.startsWith(prefix)) {
              activeSessionId = null; activeSessionPath = null;
            }
            if (activeFilePath === node.filePath || activeFilePath?.startsWith(prefix)) activeFilePath = null;
          }
          currentTree = sessionStore.deleteNodes(nodes, currentTree).tree;
          currentTree = sessionStore.buildTree();
          pruneTabs();
        }
        result = { tree: currentTree, undoLabel: sessionStore.undoLabel };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "undo_delete": {
        const ok = sessionStore.undoLastDelete();
        currentTree = sessionStore.buildTree();
        result = { success: ok, tree: currentTree, undoLabel: sessionStore.undoLabel };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "copy_nodes": {
        const ids: string[] = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        let copied = 0;
        for (const nid of ids) {
          const node = sessionStore.findNode(currentTree, nid);
          if (node && sessionStore.copyNode(node, p.targetId ?? null, currentTree).node) copied++;
        }
        currentTree = sessionStore.buildTree();
        result = { tree: currentTree, copied };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      case "move_nodes": {
        const ids: string[] = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        for (const nid of ids) {
          const node = sessionStore.findNode(currentTree, nid);
          if (!node) continue;
          const oldPath = node.filePath;
          currentTree = sessionStore.moveNode(node, p.targetId ?? null, currentTree);
          if (activeSessionPath === oldPath) activeSessionPath = node.filePath;
        }
        currentTree = sessionStore.buildTree();
        result = { tree: currentTree, moved: ids.length };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      /** 拖放到某节点前/后/内部：必要时先跨目录移动，再保存同级显示顺序 */
      case "reorder_nodes": {
        const ids: string[] = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        const position = p.position === "before" || p.position === "after" ? p.position : "inside";
        const root = sessionStore.storagePath;
        const target = p.targetId ? sessionStore.findNode(currentTree, p.targetId) : null;
        const targetPath = target?.filePath ?? null;
        const parentPath = position === "inside"
          ? (target && target.kind === "folder" ? target.filePath : root)
          : (targetPath ? dirname(targetPath) : root);
        const parentNode = parentPath === root ? null : sessionStore.findByFilePath(currentTree, parentPath);

        const sourcePaths = ids
          .map((nid) => sessionStore.findNode(currentTree, nid)?.filePath)
          .filter((pp): pp is string => !!pp);

        for (const nid of ids) {
          const node = sessionStore.findNode(currentTree, nid);
          if (!node || dirname(node.filePath) === parentPath) continue;
          const oldPath = node.filePath;
          currentTree = sessionStore.moveNode(node, parentNode?.id ?? null, currentTree);
          if (activeSessionPath === oldPath) activeSessionPath = node.filePath;
        }
        currentTree = sessionStore.buildTree();

        const siblings: TreeNode[] = parentPath === root
          ? currentTree
          : sessionStore.findByFilePath(currentTree, parentPath)?.children ?? [];
        const movedNames = sourcePaths.map((pp) => basename(pp));
        let names = siblings.map((c) => basename(c.filePath)).filter((n) => !movedNames.includes(n));
        if (position === "inside") {
          names.push(...movedNames);
        } else {
          const anchor = targetPath ? basename(targetPath) : null;
          const idx = anchor ? names.indexOf(anchor) : -1;
          const at = idx < 0 ? names.length : (position === "before" ? idx : idx + 1);
          names.splice(at, 0, ...movedNames);
        }
        sessionStore.setTreeOrder(parentPath === root ? null : parentPath, names);
        currentTree = sessionStore.buildTree();
        result = { tree: currentTree, order: names };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }

      // ---- 文件操作 ----
      case "open_file": {
        const node = sessionStore.findNode(currentTree, p.nodeId);
        if (!node || node.kind !== "file") {
          result = { error: "文件不存在" };
          break;
        }
        activeFilePath = node.filePath;
        const content = sessionStore.readFileContent(node.filePath);
        result = {
          filePath: node.filePath,
          fileName: node.name,
          content,
          activeFilePath,
          activeSessionId,
        };
        break;
      }

      case "save_file": {
        if (!activeFilePath) {
          result = { error: "没有打开的文件" };
          break;
        }
        sessionStore.writeFileContent(activeFilePath, p.content);
        result = { success: true };
        break;
      }

      // ---- 日志操作 ----
      case "clear_logs": {
        ctx.logEntries = [];
        broadcast({ type: "logs_cleared", tabId: ctx.tabId });
        result = { success: true };
        break;
      }

      case "export_logs": {
        result = { entries: ctx.logEntries };
        break;
      }

      // ---- 打开 / 获取存储路径 ----
      case "open_config_dir": {
        const dir = appConfig.configDir;
        const attempt = await openDirectoryInOS(dir);
        result = {
          path: dir,
          sessionsPath: sessionStore.storagePath,
          opened: attempt.ok,
          ...(attempt.ok ? {} : { reason: attempt.reason || "系统未响应" }),
        };
        break;
      }

      default:
        result = { error: `未知方法: ${method}` };
    }

    if (id !== undefined) {
      ws.send(JSON.stringify({ id, result }));
    }
  } catch (err: any) {
    if (id !== undefined) {
      ws.send(JSON.stringify({ id, error: err.message }));
    }
  }
}

function getFullState() {
  const probe = tabs.get(defaultTabId || FALLBACK_TAB_ID) || ensureTab(FALLBACK_TAB_ID);
  return {
    config: appConfig.data,
    presets: presetStore.groups,
    tree: currentTree,
    logEntries: [],
    activeSessionId: null,
    activeFilePath: null,
    ...connectionState(probe),
    serialPortStatus: { available: isSerialPortAvailable(), reason: SerialPortManager.unavailableReason() },
    bleStatus: getBleStatus(),
  };
}

// ---- WebSocket 广播 ----

const clients = new Set<any>();

function broadcast(data: any): void {
  const msg = JSON.stringify(data);
  for (const ws of clients) {
    try { ws.send(msg); } catch { }
  }
}

// 蓝牙 BLE 是进程级单例：事件按 bleOwnerTabId 路由到持有连接的那个 tab
bleManager.on("scanStopped", (devices: BleDevice[]) => broadcast({ type: "ble_scan_stopped", devices }));
bleManager.on("data", (evt: RxEvent) => {
  const c = bleOwner();
  if (c) pushEntry(c.tabId, evt);
});
bleManager.on("error", (err: string) => {
  const c = bleOwner();
  if (c) broadcast({ type: "serial_error", tabId: c.tabId, message: err });
});
bleManager.on("close", () => {
  const c = bleOwner();
  if (c) {
    c.transport = "serial";
    broadcast({ type: "serial_closed", tabId: c.tabId });
  }
  bleOwnerTabId = null;
});
bleManager.on("open", (device: any) => {
  const c = bleOwner();
  if (c) {
    c.transport = "ble";
    broadcast({ type: "serial_opened", tabId: c.tabId, device });
  }
});

// ---- HTTP + WebSocket 服务器 ----

import http from "http";
import { readFileSync } from "fs";
import { WebSocketServer } from "ws";
import { createInterface } from "readline";

const HTML_CONTENT = readFileSync(new URL("./public/index.html", import.meta.url), "utf-8");
const PORT = Number(process.env.LINKBENCH_PORT || process.env.SERIAL_TOOL_PORT || 8765);
const desktop = process.env.LINKBENCH_DESKTOP === "1";
const desktopHost = "127.0.0.1";
const wss = new WebSocketServer({ noServer: true, path: "/ws" });

function createHttpServer(port: number): http.Server {
  const authorities = new Set([`${desktopHost}:${port}`, `localhost:${port}`]);
  const server = http.createServer((req, res) => {
    if (desktop && !authorities.has(req.headers.host ?? "")) {
      res.writeHead(403).end();
    } else if (req.method === "GET" && req.url !== "/ws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(HTML_CONTENT);
    } else {
      res.writeHead(404).end("Not Found");
    }
  });

  server.on("upgrade", (req, socket, head) => {
    if (desktop && (!authorities.has(req.headers.host ?? "") || req.headers.origin !== `http://${req.headers.host}`)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  return server;
}

wss.on("connection", (ws) => {
  clients.add(ws);
  // 发送完整初始状态（全局模板；各 tab 数据由前端 open_tab 拉取）
  ws.send(JSON.stringify({ type: "initial_state", ...getFullState() }));

  ws.on("message", async (data) => {
    try {
      const msg: WSMessage = JSON.parse(data.toString());
      await handleMessage(ws, msg);
    } catch (e) {
      console.error("[WS] message error:", e);
    }
  });

  ws.on("close", () => clients.delete(ws));
});

if (desktop) {
  startDesktopServer();
} else {
  const address = `http://localhost:${PORT}`;
  createHttpServer(PORT).listen(PORT, () => {
    console.log("链路调试台 · LinkBench");
    console.log(`地址 ${address}`);
    console.log("按 Ctrl+C 退出");

    if ((process.env.LINKBENCH_NO_OPEN_BROWSER ?? process.env.SERIAL_TOOL_NO_OPEN_BROWSER) !== "1") {
      const platform = process.platform;
      const openCmd = platform === "darwin" ? "open" : platform === "win32" ? "start" : "xdg-open";
      import("child_process").then(({ exec }) => exec(`${openCmd} ${address}`));
    }
  });
}

/** 菜单栏应用通过子进程的标准输入更换监听端口，共用原有会话和 WebSocket。 */
function startDesktopServer(): void {
  let active: { port: number; server: http.Server } | undefined;
  let pending = false;
  const reply = (message: { port?: number; directory?: string; error?: string }) =>
    console.log(`LINKBENCH ${JSON.stringify(message)}`);
  const listening = (port: number) => reply({ port, directory: resolve(appConfig.configDir) });

  function listen(port: number): void {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      reply({ error: "请输入 1–65535 之间的整数端口" });
      return;
    }
    if (active?.port === port) {
      listening(port);
      return;
    }
    if (pending) {
      reply({ error: "正在更换端口，请稍后重试" });
      return;
    }

    pending = true;
    const next = createHttpServer(port);
    next.once("error", (error: NodeJS.ErrnoException) => {
      pending = false;
      const reason = error.code === "EADDRINUSE" ? "已被占用" : "无法监听";
      reply({ error: `端口 ${port} ${reason}` });
    });
    next.listen(port, desktopHost, () => {
      if (active) {
        active.server.close();
        active.server.closeIdleConnections();
      }
      active = { port, server: next };
      pending = false;
      listening(port);
    });
  }

  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => listen(/^\d+$/.test(line) ? Number(line) : NaN));
  input.on("close", () => process.exit());
  listen(PORT);
}
