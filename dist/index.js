// src/app-config.ts
import { existsSync as existsSync2, mkdirSync, readFileSync, writeFileSync } from "fs";

// src/data-directory.ts
import { existsSync, renameSync } from "fs";
import { homedir } from "os";
import { join, resolve } from "path";
var defaultDataDir = join(homedir(), ".linkbench");
var legacyDataDir = join(homedir(), ".serial_tool");
function chooseDataDir() {
  const configured = process.env.LINKBENCH_DATA_DIR || process.env.SERIAL_TOOL_DATA_DIR;
  if (configured) return resolve(configured);
  if (!existsSync(legacyDataDir) || existsSync(defaultDataDir)) return defaultDataDir;
  try {
    renameSync(legacyDataDir, defaultDataDir);
    return defaultDataDir;
  } catch (error) {
    if (existsSync(defaultDataDir)) return defaultDataDir;
    console.warn("[LinkBench] \u5DE5\u4F5C\u76EE\u5F55\u8FC1\u79FB\u5931\u8D25\uFF0C\u7EE7\u7EED\u4F7F\u7528\u539F\u76EE\u5F55:", error.message);
    return legacyDataDir;
  }
}
var dataDir = chooseDataDir();

// src/app-config.ts
import { join as join2 } from "path";
var DEFAULT_CONFIG = {
  baudRate: 115200,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
  flowControl: "none",
  lastDevicePath: null,
  connectionType: "serial",
  lastBleDevice: null,
  bleServiceUuid: "",
  bleWriteUuid: "",
  bleNotifyUuid: "",
  tcpMode: "client",
  tcpHost: "127.0.0.1",
  tcpPort: 8080,
  tcpBindHost: "0.0.0.0",
  tcpListenPort: 8888,
  tcpReconnect: true,
  tcpReconnectInterval: 3e3,
  presetPanelVisible: true,
  sessionPanelVisible: true,
  receiveDisplayMode: "text",
  receiveShowMixed: true,
  receiveShowTimestamp: true,
  receiveAutoScroll: true,
  sendMode: "ascii",
  sendAppendCRLF: true,
  localEcho: true,
  sendInputText: "",
  autoConnect: false
};
var CONFIG_FILE = join2(dataDir, "config.json");
var AppConfig = class {
  data;
  constructor() {
    this.data = { ...DEFAULT_CONFIG };
    this.load();
  }
  load() {
    try {
      if (existsSync2(CONFIG_FILE)) {
        const raw = readFileSync(CONFIG_FILE, "utf-8");
        const saved = JSON.parse(raw);
        this.data = { ...DEFAULT_CONFIG, ...saved };
      }
    } catch {
    }
    this.ensureDir();
  }
  save() {
    this.ensureDir();
    try {
      writeFileSync(CONFIG_FILE, JSON.stringify(this.data, null, 2), "utf-8");
    } catch (e) {
      console.error("[AppConfig] save failed:", e);
    }
  }
  ensureDir() {
    if (!existsSync2(dataDir)) {
      mkdirSync(dataDir, { recursive: true });
    }
  }
  /** 转换为 SerialConfig */
  toSerialConfig() {
    return {
      baudRate: this.data.baudRate,
      dataBits: this.data.dataBits,
      stopBits: this.data.stopBits,
      parity: this.data.parity,
      flowControl: this.data.flowControl,
      lineEnding: this.data.sendAppendCRLF ? "crlf" : "none",
      localEcho: this.data.localEcho,
      showTimestamp: this.data.receiveShowTimestamp
    };
  }
  /** 从 SerialConfig 更新 */
  updateFromSerialConfig(cfg) {
    this.data.baudRate = cfg.baudRate;
    this.data.dataBits = cfg.dataBits;
    this.data.stopBits = cfg.stopBits;
    this.data.parity = cfg.parity;
    this.data.flowControl = cfg.flowControl;
  }
  /** 根据当前模式生成 TCP 连接配置 */
  toTcpConfig() {
    const server = this.data.tcpMode === "server";
    return {
      mode: this.data.tcpMode,
      host: server ? this.data.tcpBindHost : this.data.tcpHost,
      port: server ? this.data.tcpListenPort : this.data.tcpPort,
      reconnect: this.data.tcpReconnect,
      reconnectInterval: this.data.tcpReconnectInterval
    };
  }
  /** 重置为默认值 */
  resetAll() {
    this.data = { ...DEFAULT_CONFIG };
    this.save();
  }
  /** 获取存储目录路径 */
  get configDir() {
    return dataDir;
  }
  /** 获取会话存储目录 */
  get sessionsDir() {
    return join2(dataDir, "sessions");
  }
};

// src/preset-store.ts
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync2, writeFileSync as writeFileSync2 } from "fs";
import { join as join3 } from "path";
function uuid() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : r & 3 | 8;
    return v.toString(16);
  });
}
var PRESETS_FILE = join3(dataDir, "presets.json");
function createDefaultPresetGroups() {
  return [
    {
      id: uuid(),
      name: "AT",
      commands: [
        { id: uuid(), name: "AT \u6D4B\u8BD5", payload: "AT", displayMode: "ascii", hotkey: 1, appendNewline: true },
        { id: uuid(), name: "\u5173\u95ED\u56DE\u663E", payload: "ATE0", displayMode: "ascii", hotkey: 2, appendNewline: true },
        { id: uuid(), name: "\u6A21\u5757\u4FE1\u606F", payload: "ATI", displayMode: "ascii", hotkey: 3, appendNewline: true },
        { id: uuid(), name: "\u67E5\u8BE2\u7248\u672C", payload: "AT+GMR", displayMode: "ascii", hotkey: 4, appendNewline: true },
        { id: uuid(), name: "\u67E5\u8BE2\u4FE1\u53F7", payload: "AT+CSQ", displayMode: "ascii", hotkey: null, appendNewline: true },
        { id: uuid(), name: "\u6CE8\u518C\u72B6\u6001", payload: "AT+CREG?", displayMode: "ascii", hotkey: null, appendNewline: true },
        { id: uuid(), name: "\u9644\u7740\u72B6\u6001", payload: "AT+CGATT?", displayMode: "ascii", hotkey: null, appendNewline: true },
        { id: uuid(), name: "\u67E5\u8BE2 IMEI", payload: "AT+CGSN", displayMode: "ascii", hotkey: null, appendNewline: true },
        { id: uuid(), name: "\u91CD\u542F\u6A21\u5757", payload: "AT+CFUN=1,1", displayMode: "ascii", hotkey: null, appendNewline: true }
      ]
    },
    {
      id: uuid(),
      name: "Modbus",
      commands: [
        { id: uuid(), name: "\u8BFB\u4FDD\u6301\u5BC4\u5B58\u5668 0x0001", payload: "01 03 00 01 00 01 D5 CA", displayMode: "hex", hotkey: 5, appendNewline: false },
        { id: uuid(), name: "\u5199\u5355\u4E2A\u5BC4\u5B58\u5668", payload: "01 06 00 01 00 0A 9A 0B", displayMode: "hex", hotkey: 6, appendNewline: false }
      ]
    }
  ];
}
var PresetStore = class {
  groups = [];
  constructor() {
    this.load();
    if (this.groups.length === 0) {
      this.groups = createDefaultPresetGroups();
      this.save();
    }
  }
  ensureDir() {
    if (!existsSync3(dataDir)) {
      mkdirSync2(dataDir, { recursive: true });
    }
  }
  load() {
    try {
      if (existsSync3(PRESETS_FILE)) {
        const raw = readFileSync2(PRESETS_FILE, "utf-8");
        this.groups = JSON.parse(raw);
      }
    } catch {
    }
  }
  save() {
    this.ensureDir();
    try {
      writeFileSync2(PRESETS_FILE, JSON.stringify(this.groups, null, 2), "utf-8");
    } catch (e) {
      console.error("[PresetStore] save failed:", e);
    }
  }
  addGroup(name) {
    const g = { id: uuid(), name, commands: [] };
    this.groups.push(g);
    this.save();
    return g;
  }
  removeGroup(id) {
    this.groups = this.groups.filter((g) => g.id !== id);
    this.save();
  }
  addCommand(cmd, groupId) {
    const g = this.groups.find((g2) => g2.id === groupId);
    if (!g) return null;
    const c = { ...cmd, id: uuid() };
    g.commands.push(c);
    this.save();
    return c;
  }
  updateCommand(cmd, groupId) {
    const g = this.groups.find((g2) => g2.id === groupId);
    if (!g) return false;
    const idx = g.commands.findIndex((c) => c.id === cmd.id);
    if (idx === -1) return false;
    g.commands[idx] = cmd;
    this.save();
    return true;
  }
  removeCommand(cmdId, groupId) {
    const g = this.groups.find((g2) => g2.id === groupId);
    if (!g) return;
    g.commands = g.commands.filter((c) => c.id !== cmdId);
    this.save();
  }
  /** 在所有分组中查找 hotkey == n 的命令 */
  findByHotkey(n) {
    for (const g of this.groups) {
      const cmd = g.commands.find((c) => c.hotkey === n);
      if (cmd) return cmd;
    }
    return null;
  }
  /**
   * 批量导入分组和指令（JSON 导入）
   * - replace=true 覆盖现有全部分组，false 追加到现有分组之后
   * - 缺少的字段取默认值；无效的分组/指令跳过并计数
   * - 结构非法（非数组）时抛错
   */
  importGroups(input, replace) {
    if (!Array.isArray(input)) {
      throw new Error('\u5BFC\u5165\u5185\u5BB9\u5FC5\u987B\u662F\u5206\u7EC4\u6570\u7EC4\uFF0C\u4F8B\u5982 [{"name":"AT","commands":[...]}]');
    }
    let commandCount = 0;
    let skipped = 0;
    const imported = [];
    for (const raw of input) {
      const item = raw;
      if (!item || typeof item !== "object" || typeof item.name !== "string" || !item.name.trim()) {
        skipped++;
        continue;
      }
      const group = { id: uuid(), name: item.name.trim(), commands: [] };
      const cmds = Array.isArray(item.commands) ? item.commands : [];
      for (const rawCmd of cmds) {
        const c = rawCmd;
        const valid = c && typeof c === "object" && typeof c.name === "string" && c.name.trim() && typeof c.payload === "string" && c.payload.trim();
        if (!valid) {
          skipped++;
          continue;
        }
        const hotkey = Number.isInteger(c.hotkey) && c.hotkey >= 1 && c.hotkey <= 9 ? c.hotkey : null;
        group.commands.push({
          id: uuid(),
          name: c.name.trim(),
          payload: c.payload,
          displayMode: String(c.displayMode).toLowerCase() === "hex" ? "hex" : "ascii",
          hotkey,
          appendNewline: c.appendNewline === true
        });
        commandCount++;
      }
      imported.push(group);
    }
    this.groups = replace ? imported : [...this.groups, ...imported];
    this.save();
    return { groupCount: imported.length, commandCount, skipped };
  }
};

// src/session-store.ts
import { existsSync as existsSync4, mkdirSync as mkdirSync3, readFileSync as readFileSync3, writeFileSync as writeFileSync3, readdirSync, statSync, renameSync as renameSync2, rmSync, copyFileSync, cpSync, unlinkSync } from "fs";
import { join as join4, basename, dirname, extname, sep } from "path";
import { createHash } from "crypto";
function nodeConnectionType(value) {
  return value === "ble" || value === "tcp" ? value : "serial";
}
function nodeTcpMode(value) {
  return value === "server" ? "server" : "client";
}
function movePath(from, to) {
  const isDir = statSync(from).isDirectory();
  try {
    renameSync2(from, to);
    return;
  } catch (renameErr) {
    const reason = renameErr.message;
    const probe = join4(dirname(from), `.__move_probe_${process.pid}_${Date.now()}`);
    try {
      writeFileSync3(probe, "");
      unlinkSync(probe);
    } catch {
      throw new Error(`\u6587\u4EF6\u64CD\u4F5C\u5931\u8D25: ${reason}\uFF08\u5F53\u524D\u73AF\u5883\u7981\u6B62\u79FB\u52A8/\u5220\u9664\u6587\u4EF6\uFF0C\u8BF7\u5728\u7CFB\u7EDF\u7EC8\u7AEF\u542F\u52A8 linkbench\uFF09`);
    }
    try {
      if (isDir) cpSync(from, to, { recursive: true });
      else copyFileSync(from, to);
      if (isDir) rmSync(from, { recursive: true, force: true });
      else unlinkSync(from);
    } catch (copyErr) {
      try {
        if (isDir) rmSync(to, { recursive: true, force: true });
        else unlinkSync(to);
      } catch {
      }
      throw new Error(`\u6587\u4EF6\u64CD\u4F5C\u5931\u8D25: ${reason}\uFF1B\u590D\u5236\u56DE\u9000\u4E5F\u5931\u8D25: ${copyErr.message}`);
    }
  }
}
function uuid2() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : r & 3 | 8;
    return v.toString(16);
  });
}
function nodeId(filePath) {
  return "n-" + createHash("sha1").update(filePath).digest("hex").slice(0, 20);
}
var TEMPLATE_FILE = join4(dataDir, "template.json");
var ORDER_FILE = join4(dataDir, "tree-order.json");
var TRASH_DIR = join4(dataDir, ".trash");
var SessionStore = class {
  baseURL;
  /** 删除撤销栈，最近一次在末尾 */
  undoHistory = [];
  constructor() {
    this.baseURL = join4(dataDir, "sessions");
    if (!existsSync4(this.baseURL)) {
      mkdirSync3(this.baseURL, { recursive: true });
    }
  }
  get storagePath() {
    return this.baseURL;
  }
  ensureDir() {
    if (!existsSync4(dataDir)) {
      mkdirSync3(dataDir, { recursive: true });
    }
    if (!existsSync4(this.baseURL)) {
      mkdirSync3(this.baseURL, { recursive: true });
    }
  }
  /** 递归扫描构建树 */
  buildTree() {
    return this._buildTree(this.baseURL, this._readOrder());
  }
  _buildTree(dir, order) {
    const nodes = [];
    let entries;
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return nodes;
    }
    for (const name of entries) {
      const fullPath = join4(dir, name);
      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        const folder = {
          id: nodeId(fullPath),
          name,
          kind: "folder",
          filePath: fullPath,
          children: this._buildTree(fullPath, order),
          expanded: true
        };
        nodes.push(folder);
      } else {
        const parsed = this._parseFile(fullPath);
        if (parsed) {
          const session = {
            id: nodeId(fullPath),
            name: basename(name, extname(name)),
            kind: "session",
            sessionId: parsed.id,
            filePath: fullPath,
            children: [],
            expanded: true,
            connectionType: nodeConnectionType(parsed.config?.connectionType),
            tcpMode: nodeTcpMode(parsed.config?.tcpMode)
          };
          nodes.push(session);
        } else {
          const file = {
            id: nodeId(fullPath),
            name,
            kind: "file",
            filePath: fullPath,
            children: [],
            expanded: true
          };
          nodes.push(file);
        }
      }
    }
    return this._applyOrder(dir, this.sortTree(nodes), order);
  }
  // ---- 自定义同级排序 ----
  _readOrder() {
    try {
      const raw = JSON.parse(readFileSync3(ORDER_FILE, "utf-8"));
      if (dataDir === defaultDataDir && raw && typeof raw === "object" && !Array.isArray(raw)) {
        let migrated = false;
        for (const dir of Object.keys(raw)) {
          if (!dir.startsWith(legacyDataDir + sep)) continue;
          const next = defaultDataDir + dir.slice(legacyDataDir.length);
          raw[next] ??= raw[dir];
          delete raw[dir];
          migrated = true;
        }
        if (migrated) this._writeOrder(raw);
      }
      if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
    } catch {
    }
    return {};
  }
  _writeOrder(order) {
    try {
      this.ensureDir();
      writeFileSync3(ORDER_FILE, JSON.stringify(order, null, 2), "utf-8");
    } catch (e) {
      console.error("[SessionStore] save tree order failed:", e);
    }
  }
  /** 用自定义顺序覆盖默认排序；未记录的项保持默认相对位置并排在末尾 */
  _applyOrder(dir, nodes, order) {
    const names = order[dir];
    if (!Array.isArray(names) || names.length === 0) return nodes;
    const rank = /* @__PURE__ */ new Map();
    names.forEach((n, i) => {
      if (!rank.has(n)) rank.set(n, i);
    });
    return [...nodes].sort((a, b) => {
      const ra = rank.get(basename(a.filePath)) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(basename(b.filePath)) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }
  /** 保存某个父目录下子项的显示顺序（传磁盘名，含扩展名） */
  setTreeOrder(parentDir, names) {
    const dir = parentDir || this.baseURL;
    if (!dir.startsWith(this.baseURL)) return;
    const order = this._readOrder();
    order[dir] = names;
    this._writeOrder(order);
  }
  /** 排序方法：删除/重命名节点后同步清理 order 中的陈旧项 */
  _syncOrder() {
    const order = this._readOrder();
    let changed = false;
    for (const dir of Object.keys(order)) {
      if (!existsSync4(dir)) {
        delete order[dir];
        changed = true;
        continue;
      }
      let existing;
      try {
        existing = readdirSync(dir);
      } catch {
        continue;
      }
      const kept = order[dir].filter((n) => existing.includes(n));
      if (kept.length !== order[dir].length) {
        order[dir] = kept;
        changed = true;
      }
    }
    if (changed) this._writeOrder(order);
  }
  /** 按类型排序在目录内的索引（用于拖放插入位置计算，前端可覆盖） */
  sortTree(tree) {
    const kindOrder = { folder: 0, session: 1, file: 2 };
    for (const node of tree) {
      if (node.children.length > 0) node.children = this.sortTree(node.children);
    }
    return tree.sort((a, b) => {
      const byKind = kindOrder[a.kind] - kindOrder[b.kind];
      if (byKind !== 0) return byKind;
      return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
    });
  }
  /** 在树中查找节点 */
  findNode(tree, id) {
    for (const n of tree) {
      if (n.id === id) return n;
      const r = this.findNode(n.children, id);
      if (r) return r;
    }
    return null;
  }
  /** 在树中查找会话节点 */
  findBySessionId(tree, sid) {
    for (const n of tree) {
      if (n.kind === "session" && n.sessionId === sid) return n;
      const r = this.findBySessionId(n.children, sid);
      if (r) return r;
    }
    return null;
  }
  /** 按文件路径查找节点 */
  findByFilePath(tree, filePath) {
    for (const n of tree) {
      if (n.filePath === filePath) return n;
      const r = this.findByFilePath(n.children, filePath);
      if (r) return r;
    }
    return null;
  }
  /** 查找父节点 */
  findParent(tree, id) {
    for (const n of tree) {
      if (n.children.some((c) => c.id === id)) return n;
      const r = this.findParent(n.children, id);
      if (r) return r;
    }
    return null;
  }
  // ---- 新建 ----
  /** 新建会话 */
  newSession(name, parentId, config, _presetGroups, tree) {
    const parentDir = parentId ? this.findNode(tree, parentId)?.filePath ?? this.baseURL : this.baseURL;
    const sessionId = uuid2();
    const fileName = `${name}.json`;
    let filePath = join4(parentDir, fileName);
    if (existsSync4(filePath)) {
      let idx = 2;
      while (true) {
        filePath = join4(parentDir, `${name} ${idx}.json`);
        if (!existsSync4(filePath)) break;
        idx++;
      }
    }
    const displayName = basename(filePath, extname(filePath));
    const template = this._loadTemplate(config);
    const data = {
      version: "2.0",
      id: sessionId,
      name: displayName,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      config: JSON.parse(JSON.stringify(template.config)),
      presetGroups: JSON.parse(JSON.stringify(template.presetGroups)),
      entries: JSON.parse(JSON.stringify(template.entries)),
      __serial_session: (/* @__PURE__ */ new Date()).toISOString()
    };
    this._writeFile(filePath, data);
    const node = {
      id: nodeId(filePath),
      name: displayName,
      kind: "session",
      sessionId,
      filePath,
      children: [],
      expanded: true,
      connectionType: nodeConnectionType(config.connectionType),
      tcpMode: nodeTcpMode(config.tcpMode)
    };
    if (parentId) {
      const parent = this.findNode(tree, parentId);
      if (parent) {
        parent.children.push(node);
        parent.expanded = true;
      }
    } else {
      tree.push(node);
    }
    return { node, tree: this.sortTree(tree) };
  }
  /** 新建目录 */
  newFolder(name, parentId, tree) {
    const parentDir = parentId ? this.findNode(tree, parentId)?.filePath ?? this.baseURL : this.baseURL;
    let dirPath = join4(parentDir, name);
    if (existsSync4(dirPath)) {
      let idx = 2;
      while (true) {
        dirPath = join4(parentDir, `${name} ${idx}`);
        if (!existsSync4(dirPath)) break;
        idx++;
      }
    }
    mkdirSync3(dirPath, { recursive: true });
    const node = {
      id: nodeId(dirPath),
      name: basename(dirPath),
      kind: "folder",
      filePath: dirPath,
      children: [],
      expanded: true
    };
    if (parentId) {
      const parent = this.findNode(tree, parentId);
      if (parent) {
        parent.children.push(node);
        parent.expanded = true;
      }
    } else {
      tree.push(node);
    }
    return { node, tree: this.sortTree(tree) };
  }
  // ---- 加载会话 ----
  loadSession(node) {
    if (node.kind !== "session") return null;
    const data = this._readFile(node.filePath);
    if (!data) return null;
    return { session: data };
  }
  /** 从会话数据恢复配置和预设 */
  applySession(config, presetGroups, session) {
    const s = session.config;
    config.baudRate = s.baudRate ?? config.baudRate;
    config.dataBits = s.dataBits ?? config.dataBits;
    config.stopBits = s.stopBits ?? config.stopBits;
    config.parity = s.parity ?? config.parity;
    config.flowControl = s.flowControl ?? config.flowControl;
    config.lastDevicePath = s.lastDevicePath ?? null;
    config.connectionType = s.connectionType === "ble" || s.connectionType === "tcp" ? s.connectionType : "serial";
    config.lastBleDevice = s.lastBleDevice ?? null;
    config.bleServiceUuid = s.bleServiceUuid ?? "";
    config.bleWriteUuid = s.bleWriteUuid ?? "";
    config.bleNotifyUuid = s.bleNotifyUuid ?? "";
    config.tcpMode = s.tcpMode === "server" ? "server" : "client";
    config.tcpHost = s.tcpHost ?? "127.0.0.1";
    config.tcpPort = s.tcpPort ?? 8080;
    config.tcpBindHost = s.tcpBindHost ?? "0.0.0.0";
    config.tcpListenPort = s.tcpListenPort ?? 8888;
    config.tcpReconnect = s.tcpReconnect ?? true;
    config.tcpReconnectInterval = s.tcpReconnectInterval ?? 3e3;
    config.presetPanelVisible = s.presetPanelVisible ?? true;
    config.sessionPanelVisible = s.sessionPanelVisible ?? true;
    config.receiveDisplayMode = s.receiveDisplayMode ?? "text";
    config.receiveShowMixed = s.receiveShowMixed ?? true;
    config.receiveShowTimestamp = s.receiveShowTimestamp ?? true;
    config.receiveAutoScroll = s.receiveAutoScroll ?? true;
    config.sendMode = s.sendMode ?? "ascii";
    config.sendAppendCRLF = s.sendAppendCRLF ?? true;
    config.localEcho = s.localEcho ?? true;
    config.sendInputText = s.sendInputText ?? "";
    config.autoConnect = s.autoConnect ?? false;
    presetGroups.length = 0;
    for (const g of session.presetGroups) {
      presetGroups.push(JSON.parse(JSON.stringify(g)));
    }
  }
  // ---- 保存 ----
  saveSession(node, config, presetGroups, entries) {
    if (node.kind !== "session" || !node.sessionId) return false;
    const existing = this._readFile(node.filePath);
    const data = {
      version: "2.0",
      id: node.sessionId,
      name: node.name,
      createdAt: existing?.createdAt ?? (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      config: this._captureConfig(config),
      presetGroups: JSON.parse(JSON.stringify(presetGroups)),
      entries: entries ?? existing?.entries ?? [],
      __serial_session: existing?.__serial_session ?? (/* @__PURE__ */ new Date()).toISOString()
    };
    this._writeFile(node.filePath, data);
    return true;
  }
  // ---- 删除 ----
  /** 删除单个节点（保留给旧调用方；实际走回收站以便撤销） */
  deleteNode(node, tree) {
    return this.deleteNodes([node], tree).tree;
  }
  /**
   * 批量删除：把节点移入回收站而不是直接抹掉，支持 Ctrl+Z 原路恢复。
   * 若同时选中了一个目录及其后代，只保留最外层目录。
   */
  deleteNodes(nodes, tree) {
    const valid = this._topLevelNodes(nodes).filter((n) => n.filePath.startsWith(this.baseURL));
    if (valid.length === 0) return { tree, undoToken: null };
    const token = `${Date.now()}-${uuid2().slice(0, 8)}`;
    const items = [];
    for (const node of valid) {
      const relative = node.filePath.slice(this.baseURL.length).replace(/^[/\\]+/, "");
      const trashPath = join4(TRASH_DIR, token, relative);
      try {
        mkdirSync3(dirname(trashPath), { recursive: true });
        movePath(node.filePath, trashPath);
        items.push({ trashPath, originalPath: node.filePath });
      } catch (e) {
        console.error("[SessionStore] move to trash failed:", e);
      }
    }
    if (items.length === 0) return { tree, undoToken: null };
    const label = valid.length === 1 ? `\u5220\u9664\u300C${valid[0].name}\u300D` : `\u5220\u9664 ${valid.length} \u9879`;
    this.undoHistory.push({ token, label, items });
    if (this.undoHistory.length > 20) this.undoHistory.shift();
    let next = tree;
    for (const node of valid) next = this._removeFromTree(next, node.id);
    this._syncOrder();
    return { tree: this.sortTree(next), undoToken: token };
  }
  _topLevelNodes(nodes) {
    const folders = nodes.filter((n) => n.kind === "folder");
    return nodes.filter((n) => !folders.some((f) => f !== n && n.filePath.startsWith(f.filePath + sep)));
  }
  get undoLabel() {
    return this.undoHistory.length ? this.undoHistory[this.undoHistory.length - 1].label : null;
  }
  /** 撤销最近一次删除，返回是否成功 */
  undoLastDelete() {
    const entry = this.undoHistory.pop();
    if (!entry) return false;
    const sorted = [...entry.items].sort((a, b) => a.originalPath.length - b.originalPath.length);
    let ok = true;
    for (const item of sorted) {
      try {
        mkdirSync3(dirname(item.originalPath), { recursive: true });
        movePath(item.trashPath, item.originalPath);
      } catch (e) {
        console.error("[SessionStore] undo delete failed:", e);
        ok = false;
      }
    }
    try {
      rmSync(join4(TRASH_DIR, entry.token), { recursive: true, force: true });
    } catch {
    }
    return ok;
  }
  /** 复制节点到目标目录（同目录自动加「副本」）；复制会话会生成全新 id */
  copyNode(node, targetId, tree) {
    const target = targetId ? this.findNode(tree, targetId) : null;
    const destDir = target && target.kind === "folder" ? target.filePath : this.baseURL;
    const destPath = this._uniquePath(destDir, basename(node.filePath));
    try {
      mkdirSync3(destDir, { recursive: true });
      if (node.kind === "folder") {
        cpSync(node.filePath, destPath, { recursive: true });
        this._rewriteCopiedSessions(destPath);
      } else {
        copyFileSync(node.filePath, destPath);
        if (node.kind === "session") {
          const data = this._readFile(destPath);
          if (data) {
            data.id = uuid2();
            data.name = basename(destPath, extname(destPath));
            data.createdAt = (/* @__PURE__ */ new Date()).toISOString();
            data.updatedAt = data.createdAt;
            this._writeFile(destPath, data);
          }
        }
      }
    } catch (e) {
      console.error("[SessionStore] copy failed:", e);
      return { node: null, tree };
    }
    const diskName = basename(destPath);
    const newNode = {
      id: nodeId(destPath),
      name: node.kind === "folder" || node.kind === "file" ? diskName : basename(diskName, extname(diskName)),
      kind: node.kind,
      filePath: destPath,
      children: [],
      expanded: true,
      connectionType: node.connectionType,
      tcpMode: node.tcpMode
    };
    return { node: newNode, tree };
  }
  _uniquePath(dir, diskName) {
    const first = join4(dir, diskName);
    if (!existsSync4(first)) return first;
    const ext = extname(diskName);
    const stem = ext ? diskName.slice(0, -ext.length) : diskName;
    let i = 2;
    const build = (n) => `${stem} \u526F\u672C${n > 2 ? " " + n : ""}${ext}`;
    while (existsSync4(join4(dir, build(i)))) i++;
    return join4(dir, build(i));
  }
  /** 目录复制后，递归重写其中所有会话文件的 id / name，避免与源会话冲突 */
  _rewriteCopiedSessions(dir) {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      const p = join4(dir, name);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        this._rewriteCopiedSessions(p);
        continue;
      }
      if (!name.endsWith(".json")) continue;
      const data = this._readFile(p);
      if (!data) continue;
      data.id = uuid2();
      data.name = basename(name, ".json");
      data.createdAt = (/* @__PURE__ */ new Date()).toISOString();
      data.updatedAt = data.createdAt;
      this._writeFile(p, data);
    }
  }
  // ---- 重命名 ----
  renameNode(node, newName, tree) {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error("\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
    const parentDir = dirname(node.filePath);
    let newPath;
    if (node.kind === "folder") {
      newPath = join4(parentDir, trimmed);
    } else {
      const ext = extname(node.filePath);
      newPath = join4(parentDir, ext ? `${trimmed}${ext}` : trimmed);
    }
    if (newPath === node.filePath) return tree;
    if (existsSync4(newPath)) throw new Error(`\u540D\u79F0\u300C${trimmed}\u300D\u5DF2\u88AB\u5360\u7528\uFF0C\u8BF7\u6362\u4E00\u4E2A\u540D\u79F0`);
    movePath(node.filePath, newPath);
    if (node.kind === "session") {
      const data = this._readFile(newPath);
      if (data) {
        data.name = trimmed;
        data.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this._writeFile(newPath, data);
      }
    }
    if (node.kind === "folder") {
      this._updateChildPaths(node, node.filePath, newPath);
    }
    node.name = trimmed;
    node.filePath = newPath;
    this._syncOrder();
    return this.sortTree(tree);
  }
  // ---- 移动(拖拽) ----
  moveNode(node, targetId, tree) {
    const target = targetId ? this.findNode(tree, targetId) : null;
    if (target && target.kind !== "folder") return tree;
    if (target && target.id === node.id) return tree;
    if (target && node.kind === "folder" && this._containsNode(node, target.id)) return tree;
    const destDir = target?.filePath ?? this.baseURL;
    const destPath = join4(destDir, basename(node.filePath));
    try {
      movePath(node.filePath, destPath);
    } catch (e) {
      console.error("[SessionStore] move failed:", e);
      return tree;
    }
    if (node.kind === "folder") {
      this._updateChildPaths(node, node.filePath, destPath);
    }
    node.filePath = destPath;
    tree = this._removeFromTree(tree, node.id);
    if (target) {
      target.children.push(node);
    } else {
      tree.push(node);
    }
    this._syncOrder();
    return this.sortTree(tree);
  }
  // ---- 文件操作 ----
  readFileContent(filePath) {
    try {
      return readFileSync3(filePath, "utf-8");
    } catch {
      return "";
    }
  }
  writeFileContent(filePath, content) {
    try {
      writeFileSync3(filePath, content, "utf-8");
    } catch (e) {
      console.error("[SessionStore] write file failed:", e);
    }
  }
  // ---- 内部方法 ----
  _captureConfig(config) {
    return {
      baudRate: config.baudRate,
      dataBits: config.dataBits,
      stopBits: config.stopBits,
      parity: config.parity,
      flowControl: config.flowControl,
      lastDevicePath: config.lastDevicePath,
      connectionType: config.connectionType,
      lastBleDevice: config.lastBleDevice,
      bleServiceUuid: config.bleServiceUuid,
      bleWriteUuid: config.bleWriteUuid,
      bleNotifyUuid: config.bleNotifyUuid,
      tcpMode: config.tcpMode,
      tcpHost: config.tcpHost,
      tcpPort: config.tcpPort,
      tcpBindHost: config.tcpBindHost,
      tcpListenPort: config.tcpListenPort,
      tcpReconnect: config.tcpReconnect,
      tcpReconnectInterval: config.tcpReconnectInterval,
      presetPanelVisible: config.presetPanelVisible,
      sessionPanelVisible: config.sessionPanelVisible,
      receiveDisplayMode: config.receiveDisplayMode,
      receiveShowMixed: config.receiveShowMixed,
      receiveShowTimestamp: config.receiveShowTimestamp,
      receiveAutoScroll: config.receiveAutoScroll,
      sendMode: config.sendMode,
      sendAppendCRLF: config.sendAppendCRLF,
      localEcho: config.localEcho,
      sendInputText: config.sendInputText,
      autoConnect: config.autoConnect
    };
  }
  _loadTemplate(config) {
    const defaults = {
      version: "2.0",
      config: this._captureConfig(config),
      presetGroups: createDefaultPresetGroups(),
      entries: []
    };
    this.ensureDir();
    if (!existsSync4(TEMPLATE_FILE)) {
      try {
        writeFileSync3(TEMPLATE_FILE, JSON.stringify(defaults, null, 2), "utf-8");
      } catch (e) {
        console.error("[SessionStore] template save failed:", e);
      }
      return defaults;
    }
    try {
      const raw = readFileSync3(TEMPLATE_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      return {
        config: { ...defaults.config, ...parsed.config ?? {} },
        presetGroups: Array.isArray(parsed.presetGroups) ? parsed.presetGroups : defaults.presetGroups,
        entries: Array.isArray(parsed.entries) ? parsed.entries : defaults.entries
      };
    } catch (e) {
      console.error("[SessionStore] template load failed:", e);
      return defaults;
    }
  }
  _readFile(path) {
    try {
      const raw = readFileSync3(path, "utf-8");
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  _writeFile(path, data) {
    try {
      writeFileSync3(path, JSON.stringify(data, null, 2), "utf-8");
    } catch (e) {
      console.error("[SessionStore] write failed:", e);
    }
  }
  _parseFile(path) {
    try {
      const raw = readFileSync3(path, "utf-8");
      const data = JSON.parse(raw);
      if (data && data.version && data.id && data.config) {
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }
  _removeFromTree(tree, id) {
    return tree.filter((n) => {
      if (n.id === id) return false;
      n.children = this._removeFromTree(n.children, id);
      return true;
    });
  }
  _updateChildPaths(node, oldParent, newParent) {
    for (const child of node.children) {
      const relative = child.filePath.slice(oldParent.length);
      child.filePath = newParent + relative;
      if (child.kind === "folder") {
        this._updateChildPaths(child, oldParent, newParent);
      }
    }
  }
  _containsNode(node, id) {
    for (const child of node.children) {
      if (child.id === id || this._containsNode(child, id)) return true;
    }
    return false;
  }
};

// src/serial-port.ts
import { EventEmitter } from "events";
var LINE_ENDING_BYTES = {
  none: [],
  lf: [10],
  cr: [13],
  crlf: [13, 10]
};
function compilePayload(payload, mode) {
  if (mode === "ascii") return Array.from(new TextEncoder().encode(payload));
  const bytes = [];
  const tokens = payload.split(/[\s,\n\t]+/).filter(Boolean);
  for (const tok of tokens) {
    const b = parseInt(tok, 16);
    if (isNaN(b) || b < 0 || b > 255) return null;
    bytes.push(b);
  }
  return bytes;
}
var serialportModule = null;
var serialportAvailable = false;
var serialportReason = "";
async function getSerialPort() {
  if (serialportModule) return serialportModule;
  if (!serialportAvailable && serialportReason) return null;
  try {
    serialportModule = await import("serialport");
    serialportAvailable = true;
    console.log("[serial] serialport \u6A21\u5757\u52A0\u8F7D\u6210\u529F");
    return serialportModule;
  } catch (e) {
    serialportReason = "serialport \u6A21\u5757\u52A0\u8F7D\u5931\u8D25: " + (e.message || e);
    console.warn("[serial]", serialportReason);
    return null;
  }
}
function isSerialPortAvailable() {
  return serialportAvailable;
}
var SerialPortManager = class extends EventEmitter {
  port = null;
  _isOpen = false;
  _currentDevice = null;
  _currentConfig = null;
  _lastError = null;
  get isOpen() {
    return this._isOpen;
  }
  get currentDevice() {
    return this._currentDevice;
  }
  get currentConfig() {
    return this._currentConfig;
  }
  get lastError() {
    return this._lastError;
  }
  /** 枚举可用串口设备 */
  static async listDevices() {
    const sp = await getSerialPort();
    if (!sp) return [];
    try {
      const ports = await sp.SerialPort.list();
      return ports.map((p) => ({
        path: p.path,
        manufacturer: p.manufacturer,
        serialNumber: p.serialNumber,
        pnpId: p.pnpId
      }));
    } catch {
      return [];
    }
  }
  /** 返回串口不可用的原因 */
  static unavailableReason() {
    return serialportReason;
  }
  /** 打开串口 */
  async open(device, config) {
    const sp = await getSerialPort();
    if (!sp) throw new Error(serialportReason || "serialport \u6A21\u5757\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5728 Node.js \u73AF\u5883\u4E0B\u8FD0\u884C");
    if (this._isOpen) throw new Error("\u4E32\u53E3\u5DF2\u6253\u5F00");
    this._lastError = null;
    return new Promise((resolve3, reject) => {
      const port = new sp.SerialPort({
        path: device.path,
        baudRate: config.baudRate,
        dataBits: config.dataBits,
        stopBits: config.stopBits,
        parity: config.parity,
        rtscts: config.flowControl === "rtscts",
        xon: config.flowControl === "xonxoff",
        xoff: config.flowControl === "xonxoff"
      }, (err) => {
        if (err) {
          this._lastError = `\u6253\u5F00\u4E32\u53E3\u5931\u8D25: ${device.path} (${err.message})`;
          reject(err);
          return;
        }
        this.port = port;
        this._isOpen = true;
        this._currentDevice = device;
        this._currentConfig = config;
        port.on("data", (data) => {
          this.emit("data", { direction: "RX", data: Array.from(data), timestamp: (/* @__PURE__ */ new Date()).toISOString() });
        });
        port.on("error", (err2) => {
          this._lastError = err2.message;
          this.emit("error", err2.message);
        });
        port.on("close", () => {
          this._isOpen = false;
          this._currentDevice = null;
          this.port = null;
          this.emit("close");
        });
        this.emit("open", device);
        resolve3();
      });
    });
  }
  /** 关闭串口 */
  async close() {
    if (!this._isOpen || !this.port) return;
    return new Promise((resolve3) => {
      this.port.close(() => {
        this._isOpen = false;
        this._currentDevice = null;
        this.port = null;
        this.emit("close");
        resolve3();
      });
    });
  }
  /** 发送数据 */
  async send(data) {
    if (!this._isOpen || !this.port) {
      this._lastError = "\u4E32\u53E3\u672A\u6253\u5F00";
      return false;
    }
    return new Promise((resolve3) => {
      this.port.write(Buffer.from(data), (err) => {
        if (err) {
          this._lastError = `\u5199\u5165\u5931\u8D25: ${err.message}`;
          resolve3(false);
        } else this.port.drain(() => resolve3(true));
      });
    });
  }
  /** 发送字符串 + 行尾符 */
  async sendString(text, lineEnding) {
    const bytes = Array.from(new TextEncoder().encode(text));
    bytes.push(...LINE_ENDING_BYTES[lineEnding]);
    return this.send(bytes);
  }
  /** 编译预设指令为字节数组 */
  compilePayload(payload, mode) {
    return compilePayload(payload, mode);
  }
};

// src/ble-manager.ts
import { EventEmitter as EventEmitter2 } from "events";
var NUS_DEFAULTS = {
  service: "6e400001-b5a3-f393-e0e9-e50e24dcca9e",
  write: "6e400002b5a3f393e0e9e50e24dcca9e",
  notify: "6e400003b5a3f393e0e9e50e24dcca9e"
};
function normalizeUuid(u) {
  return String(u || "").replace(/-/g, "").toLowerCase();
}
var WRITE_PREF = ["6e400002", "ffe1", "fff2", "fff9", "ec01", "ff01", "ff02"];
var NOTIFY_PREF = ["6e400003", "ffe1", "fff1", "ffe4", "ec02", "ff01", "ff02"];
function hasWriteProp(props) {
  return props.includes("write") || props.includes("writeWithoutResponse");
}
function hasNotifyProp(props) {
  return props.includes("notify") || props.includes("indicate");
}
function prefRank(uuid4, list) {
  for (let i = 0; i < list.length; i++) if (uuid4.includes(list[i])) return i;
  return -1;
}
function uuidMatches(uuid4, want) {
  const w = normalizeUuid(want);
  if (!w) return false;
  return uuid4 === w || w.length >= 4 && uuid4.includes(w);
}
function formatServices(services) {
  if (!services.length) return "  \uFF08\u8BBE\u5907\u672A\u66B4\u9732\u4EFB\u4F55\u670D\u52A1\uFF09";
  const lines = [];
  for (const s of services.slice(0, 8)) {
    lines.push(`  \u670D\u52A1 ${s.uuid}`);
    for (const c of s.characteristics.slice(0, 12)) {
      lines.push(`    ${c.uuid}  [${c.properties.join("/") || "\u65E0\u5C5E\u6027"}]`);
    }
    if (s.characteristics.length > 12) lines.push(`    \u2026\u5171 ${s.characteristics.length} \u4E2A\u7279\u5F81`);
  }
  if (services.length > 8) lines.push(`  \u2026\u5171 ${services.length} \u4E2A\u670D\u52A1`);
  return lines.join("\n");
}
function selectChars(services, characteristics, desired) {
  const list = (characteristics || []).map((c) => ({
    char: c,
    uuid: normalizeUuid(c.uuid),
    serviceUuid: normalizeUuid(c._serviceUuid || c.serviceUuid || ""),
    properties: [...c.properties || []]
  }));
  if (!list.length) throw new Error("\u8BBE\u5907\u672A\u66B4\u9732\u4EFB\u4F55\u670D\u52A1/\u7279\u5F81\uFF0C\u65E0\u6CD5\u5EFA\u7ACB\u6536\u53D1\u901A\u9053");
  let pool = list;
  if (desired.service) {
    const scoped = list.filter((x) => uuidMatches(x.serviceUuid, desired.service));
    if (!scoped.length) {
      throw new Error(`\u672A\u627E\u5230\u670D\u52A1 ${desired.service}\u3002
\u8BBE\u5907\u5B9E\u9645\u66B4\u9732\u7684\u670D\u52A1/\u7279\u5F81\uFF1A
${formatServices(services)}`);
    }
    pool = scoped;
  }
  const writable = pool.filter((x) => hasWriteProp(x.properties));
  const notifiable = pool.filter((x) => hasNotifyProp(x.properties));
  let write = null;
  if (desired.write) {
    const hit = pool.find((x) => uuidMatches(x.uuid, desired.write));
    if (!hit) throw new Error(`\u672A\u627E\u5230\u5199\u5165\u7279\u5F81 ${desired.write}\u3002
\u8BBE\u5907\u5B9E\u9645\u66B4\u9732\u7684\u670D\u52A1/\u7279\u5F81\uFF1A
${formatServices(services)}`);
    if (!hasWriteProp(hit.properties)) {
      throw new Error(`\u7279\u5F81 ${hit.uuid} \u4E0D\u652F\u6301\u5199\u5165\uFF08\u5C5E\u6027\uFF1A${hit.properties.join("/") || "\u65E0"}\uFF09`);
    }
    write = hit;
  } else {
    let bestRank = Infinity;
    for (const x of writable) {
      const r = prefRank(x.uuid, WRITE_PREF);
      if (r >= 0 && r < bestRank) {
        bestRank = r;
        write = x;
      }
    }
    if (!write) {
      write = writable.find((x) => {
        const svc = services.find((s) => s.uuid === x.serviceUuid);
        return !!svc && svc.characteristics.some((c) => c.uuid !== x.uuid && hasNotifyProp(c.properties));
      }) || null;
    }
    if (!write) write = writable[0] || null;
  }
  if (!write) {
    throw new Error(`\u8BBE\u5907\u6CA1\u6709\u53EF\u5199\u5165\u7684\u7279\u5F81\u3002
\u8BBE\u5907\u5B9E\u9645\u66B4\u9732\u7684\u670D\u52A1/\u7279\u5F81\uFF1A
${formatServices(services)}
\u8BF7\u5728\u8BBE\u7F6E\u4E2D\u624B\u52A8\u6307\u5B9A\u5199\u5165\u7279\u5F81`);
  }
  let notify = null;
  if (desired.notify) {
    const hit = pool.find((x) => uuidMatches(x.uuid, desired.notify));
    if (!hit) throw new Error(`\u672A\u627E\u5230\u901A\u77E5\u7279\u5F81 ${desired.notify}\u3002
\u8BBE\u5907\u5B9E\u9645\u66B4\u9732\u7684\u670D\u52A1/\u7279\u5F81\uFF1A
${formatServices(services)}`);
    if (!hasNotifyProp(hit.properties)) {
      throw new Error(`\u7279\u5F81 ${hit.uuid} \u4E0D\u652F\u6301\u901A\u77E5\uFF08\u5C5E\u6027\uFF1A${hit.properties.join("/") || "\u65E0"}\uFF09`);
    }
    notify = hit;
  } else {
    notify = notifiable.find((x) => x.serviceUuid === write.serviceUuid && x.uuid !== write.uuid) || null;
    if (!notify) {
      let bestRank = Infinity;
      for (const x of notifiable) {
        const r = prefRank(x.uuid, NOTIFY_PREF);
        if (r >= 0 && r < bestRank) {
          bestRank = r;
          notify = x;
        }
      }
    }
    if (!notify) notify = notifiable[0] || null;
    if (!notify && hasNotifyProp(write.properties)) notify = write;
  }
  return { write, notify };
}
var nobleModule = null;
var nobleAvailable = false;
var nobleReason = "";
async function getNoble() {
  if (nobleModule) return nobleModule;
  if (!nobleAvailable && nobleReason) return null;
  if ((process.env.LINKBENCH_NO_BLE ?? process.env.SERIAL_TOOL_NO_BLE) === "1") {
    nobleReason = "BLE \u5DF2\u901A\u8FC7 LINKBENCH_NO_BLE=1 \u7981\u7528";
    console.log("[ble] " + nobleReason);
    return null;
  }
  try {
    const mod = await import("@stoprocent/noble");
    nobleModule = mod.default ?? mod;
    nobleAvailable = true;
    console.log("[ble] noble \u6A21\u5757\u52A0\u8F7D\u6210\u529F (state:", nobleModule.state + ")");
    return nobleModule;
  } catch (e) {
    nobleReason = "noble \u6A21\u5757\u52A0\u8F7D\u5931\u8D25: " + (e.message || e);
    console.warn("[ble]", nobleReason);
    return null;
  }
}
function getBleStatus() {
  return { available: nobleAvailable, reason: nobleReason, state: nobleModule?.state ?? "unknown" };
}
async function waitForBle(operation, timeout, message, signal) {
  let timer;
  let abort;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeout);
    abort = () => reject(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([operation, limit]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
var BleManager = class extends EventEmitter2 {
  constructor(loadNoble = getNoble) {
    super();
    this.loadNoble = loadNoble;
  }
  loadNoble;
  peripheral = null;
  writeChar = null;
  notifyChar = null;
  _isOpen = false;
  _currentDevice = null;
  _uuids = { ...NUS_DEFAULTS };
  _lastError = null;
  _services = [];
  _writeInfo = null;
  _notifyInfo = null;
  _chunkSize = 20;
  scanning = false;
  scanTransition = Promise.resolve();
  connectionAbort = null;
  connectionTask = null;
  discovered = /* @__PURE__ */ new Map();
  knownPeripherals = /* @__PURE__ */ new Map();
  onDiscover = null;
  onNotify = null;
  onDisconnect = null;
  get isConnecting() {
    return this.connectionAbort !== null;
  }
  get isOpen() {
    return this._isOpen;
  }
  get isScanning() {
    return this.scanning;
  }
  get currentDevice() {
    return this._currentDevice;
  }
  get currentUuids() {
    return this._uuids;
  }
  get lastError() {
    return this._lastError;
  }
  /** 开始扫描，每发现一个设备回调一次 */
  async startScan(onDevice) {
    return this.queueScan(async () => {
      if (this.scanning) return;
      if (this._isOpen || this.isConnecting) throw new Error("\u84DD\u7259\u6B63\u5728\u8FDE\u63A5\u6216\u5DF2\u8FDE\u63A5\uFF0C\u6682\u65F6\u65E0\u6CD5\u641C\u7D22");
      const noble = await this.readyNoble();
      this.discovered.clear();
      const listener = (p) => onDevice(this.rememberPeripheral(p));
      noble.on("discover", listener);
      try {
        await waitForBle(noble.startScanningAsync([], true), 2500, "\u542F\u52A8\u84DD\u7259\u641C\u7D22\u8D85\u65F6");
        this.onDiscover = listener;
        this.scanning = true;
      } catch (error) {
        noble.removeListener("discover", listener);
        await this.stopNativeScan(noble);
        throw error;
      }
    });
  }
  /** 停止手动扫描并返回扫描列表。连接时的定向搜索独立管理。 */
  async stopScan() {
    await this.queueScan(async () => {
      if (!this.scanning) return;
      const noble = await this.loadNoble();
      if (this.onDiscover) noble.removeListener("discover", this.onDiscover);
      try {
        await this.stopNativeScan(noble);
      } finally {
        this.scanning = false;
        this.onDiscover = null;
        this.emit("scanStopped", this.getDiscovered());
      }
    });
    return this.getDiscovered();
  }
  queueScan(operation) {
    const task = this.scanTransition.then(operation);
    this.scanTransition = task.catch(() => {
    });
    return task;
  }
  async readyNoble() {
    const noble = await this.loadNoble();
    if (!noble) throw new Error(nobleReason || "BLE \u6A21\u5757\u4E0D\u53EF\u7528\uFF0C\u8BF7\u5728 Node.js \u73AF\u5883\u4E0B\u8FD0\u884C");
    const isReady = (state2) => ["poweredOn", "unauthorized", "unsupported", "poweredOff"].includes(state2);
    const state = isReady(noble.state) ? noble.state : await new Promise((resolve3) => {
      const complete = (state2) => {
        clearTimeout(timer);
        noble.removeListener("stateChange", onState);
        resolve3(state2);
      };
      const onState = (state2) => {
        if (isReady(state2)) complete(state2);
      };
      const timer = setTimeout(() => complete(noble.state), 3e3);
      noble.on("stateChange", onState);
    });
    if (state === "poweredOn") return noble;
    if (state === "unauthorized") throw new Error("\u84DD\u7259\u672A\u6388\u6743\uFF0C\u8BF7\u5728\u7CFB\u7EDF\u8BBE\u7F6E\u7684\u84DD\u7259\u9690\u79C1\u6743\u9650\u4E2D\u5141\u8BB8 LinkBench \u6216\u7EC8\u7AEF\u8BBF\u95EE");
    if (state === "poweredOff") throw new Error("\u84DD\u7259\u5DF2\u5173\u95ED\uFF0C\u8BF7\u5F00\u542F\u84DD\u7259\u540E\u91CD\u8BD5");
    if (state === "unsupported") throw new Error("\u672C\u673A\u4E0D\u652F\u6301\u84DD\u7259\u6216\u65E0\u6CD5\u8BBF\u95EE\u84DD\u7259\u9002\u914D\u5668");
    throw new Error(`\u84DD\u7259\u672A\u5C31\u7EEA (\u72B6\u6001: ${state})\uFF0C\u8BF7\u786E\u8BA4\u84DD\u7259\u5DF2\u5F00\u542F`);
  }
  rememberPeripheral(p) {
    const device = {
      id: p.id,
      name: p.advertisement?.localName || p.name || "(\u672A\u547D\u540D\u8BBE\u5907)",
      address: p.address,
      rssi: p.rssi,
      connectable: p.connectable !== false
    };
    this.discovered.set(device.id, device);
    this.knownPeripherals.set(device.id, p);
    return device;
  }
  async findPeripheral(noble, id, signal) {
    let listener;
    const found = new Promise((resolve3) => {
      listener = (p) => {
        if (normalizeUuid(p.id) === normalizeUuid(id) && p.connectable !== false) resolve3(p);
      };
      noble.on("discover", listener);
    });
    try {
      const scan = Promise.resolve(noble.startScanningAsync([], true)).then(() => found);
      const p = await waitForBle(scan, 5e3, "\u672A\u53D1\u73B0\u6240\u9009\u84DD\u7259\u8BBE\u5907\uFF0C\u8BF7\u786E\u8BA4\u8BBE\u5907\u5728\u7EBF\u4E14\u53EF\u8FDE\u63A5\u540E\u91CD\u8BD5", signal);
      this.rememberPeripheral(p);
      return p;
    } finally {
      noble.removeListener("discover", listener);
      await this.stopNativeScan(noble);
    }
  }
  async stopNativeScan(noble) {
    try {
      await waitForBle(noble.stopScanningAsync(), 1500, "\u505C\u6B62\u84DD\u7259\u641C\u7D22\u8D85\u65F6");
    } catch {
    }
  }
  getDiscovered() {
    return [...this.discovered.values()];
  }
  /** 连接设备：按已保存的 ID 找回外设，再发现并订阅收发特征。 */
  async connect(device, uuids) {
    if (this.isConnecting || this._isOpen) throw new Error("\u5DF2\u6709\u84DD\u7259\u8FDE\u63A5\u6B63\u5728\u5EFA\u7ACB\u6216\u5DF2\u8FDE\u63A5");
    if (typeof device?.id !== "string" || !device.id) throw new Error("\u8BF7\u9009\u62E9\u84DD\u7259\u8BBE\u5907");
    const controller = new AbortController();
    this.connectionAbort = controller;
    const task = this.openPeripheral(device, uuids, controller.signal);
    this.connectionTask = task;
    try {
      await task;
    } finally {
      this.connectionAbort = null;
      this.connectionTask = null;
    }
  }
  async openPeripheral(device, uuids, signal) {
    this._lastError = null;
    const noble = await this.readyNoble();
    await this.stopScan();
    signal.throwIfAborted();
    let p = this.knownPeripherals.get(device.id);
    let connectedDirectly = false;
    if (!p && process.platform === "darwin" && /^[a-f0-9]{32}$/.test(normalizeUuid(device.id))) {
      const id = normalizeUuid(device.id);
      try {
        p = await waitForBle(noble.connectAsync(id), 2500, "\u84DD\u7259\u76F4\u8FDE\u8D85\u65F6", signal);
        connectedDirectly = !!p;
      } catch {
        try {
          noble.cancelConnect(id);
        } catch {
        }
        signal.throwIfAborted();
      }
    }
    if (!p) p = await this.findPeripheral(noble, device.id, signal);
    const known = this.discovered.get(p.id);
    if (known) {
      device = { ...known, ...device, name: device.name || known.name };
    }
    try {
      if (!connectedDirectly) {
        try {
          await waitForBle(p.connectAsync(), 7e3, "\u8FDE\u63A5\u84DD\u7259\u8BBE\u5907\u8D85\u65F6\uFF0C\u8BF7\u786E\u8BA4\u8BBE\u5907\u5728\u7EBF\u4E14\u53EF\u8FDE\u63A5", signal);
        } catch (error) {
          try {
            p.cancelConnect();
          } catch {
          }
          throw error;
        }
      }
      this.peripheral = p;
      this.knownPeripherals.set(device.id, p);
      signal.throwIfAborted();
      const { services, characteristics } = await waitForBle(
        p.discoverAllServicesAndCharacteristicsAsync(),
        4e3,
        "\u8BFB\u53D6\u84DD\u7259\u670D\u52A1\u8D85\u65F6",
        signal
      );
      this._services = (services || []).map((s) => ({
        uuid: normalizeUuid(s.uuid),
        characteristics: (s.characteristics || []).map((c) => ({
          uuid: normalizeUuid(c.uuid),
          properties: [...c.properties || []]
        }))
      }));
      const mtu = Number(p.mtu);
      this._chunkSize = mtu > 0 ? Math.max(20, Math.min(180, mtu - 3)) : 20;
      const { write, notify } = selectChars(this._services, characteristics, {
        service: uuids?.service,
        write: uuids?.write,
        notify: uuids?.notify
      });
      this.writeChar = write.char;
      this.notifyChar = notify ? notify.char : null;
      this._writeInfo = { uuid: write.uuid, properties: write.properties };
      this._notifyInfo = notify ? { uuid: notify.uuid, properties: notify.properties } : null;
      this._uuids = {
        service: write.serviceUuid,
        write: write.uuid,
        notify: notify ? notify.uuid : ""
      };
      console.log(
        `[ble] \u6536\u53D1\u901A\u9053\u5C31\u7EEA \u2192 \u670D\u52A1 ${write.serviceUuid || "?"} | \u5199\u5165 ${write.uuid} [${write.properties.join("/") || "\u65E0\u5C5E\u6027"}] | \u901A\u77E5 ${notify ? `${notify.uuid} [${notify.properties.join("/") || "\u65E0\u5C5E\u6027"}]` : "\u65E0"}`
      );
      if (this.notifyChar) {
        this.onNotify = (data) => {
          this.emit("data", { direction: "RX", data: Array.from(data), timestamp: (/* @__PURE__ */ new Date()).toISOString() });
        };
        this.notifyChar.on("data", this.onNotify);
        await waitForBle(this.notifyChar.subscribeAsync(), 2500, "\u8BA2\u9605\u84DD\u7259\u901A\u77E5\u8D85\u65F6", signal);
      } else {
        console.warn("[ble] \u8BBE\u5907\u6CA1\u6709\u901A\u77E5\u7279\u5F81\uFF1A\u53EA\u80FD\u53D1\u9001\uFF0C\u6536\u4E0D\u5230\u8BBE\u5907\u56DE\u4F20\u6570\u636E");
      }
      this.onDisconnect = () => this.handleDisconnect();
      p.on("disconnect", this.onDisconnect);
      this._isOpen = true;
      this._currentDevice = device;
      this.emit("open", device);
    } catch (err) {
      if (this.peripheral) {
        try {
          await waitForBle(p.disconnectAsync(), 1200, "\u91CA\u653E\u84DD\u7259\u8FDE\u63A5\u8D85\u65F6");
        } catch {
        }
      }
      this.handleDisconnect();
      throw new Error(err.message || String(err));
    }
  }
  /** 断开连接 */
  async disconnect() {
    this.connectionAbort?.abort(new Error("\u84DD\u7259\u8FDE\u63A5\u5DF2\u53D6\u6D88"));
    await this.connectionTask?.catch(() => {
    });
    if (this.peripheral) {
      try {
        await this.peripheral.disconnectAsync();
      } catch {
      }
    }
    this.handleDisconnect();
  }
  handleDisconnect() {
    if (this.notifyChar && this.onNotify) {
      try {
        this.notifyChar.removeListener("data", this.onNotify);
      } catch {
      }
    }
    if (this.peripheral && this.onDisconnect) {
      try {
        this.peripheral.removeListener("disconnect", this.onDisconnect);
      } catch {
      }
    }
    this.peripheral = null;
    this.writeChar = null;
    this.notifyChar = null;
    this.onNotify = null;
    this.onDisconnect = null;
    const wasOpen = this._isOpen;
    this._isOpen = false;
    this._currentDevice = null;
    if (wasOpen) this.emit("close");
  }
  /** 已连接设备的服务/特征树与实际选中的收发通道（诊断用） */
  getDiscovery() {
    return {
      services: this._services,
      write: this._writeInfo,
      notify: this._notifyInfo,
      chunkSize: this._chunkSize
    };
  }
  /**
   * 发送数据。
   *
   * 写入方式与 mac 原生客户端保持一致：特征支持 write（带响应）时一律用带响应写入，
   * 只有仅支持 writeWithoutResponse 时才用无响应写入。无响应写入在 macOS 上是
   * 「投递给控制器即返回」，模块是否真的收到无法确认，透传模块在高负载下还会丢包。
   * 超过 MTU 的数据按 chunkSize 分片，避免被协议栈截断。
   */
  async send(data) {
    if (!this._isOpen || !this.writeChar) {
      this._lastError = "\u84DD\u7259\u672A\u8FDE\u63A5";
      return false;
    }
    if (!data.length) return true;
    const props = this.writeChar.properties || [];
    const withResponse = props.includes("write");
    const chunkSize = Math.max(20, this._chunkSize);
    try {
      for (let i = 0; i < data.length; i += chunkSize) {
        const slice = Buffer.from(data.slice(i, i + chunkSize));
        await this.writeChar.writeAsync(slice, !withResponse);
        if (i + chunkSize < data.length) await new Promise((r) => setTimeout(r, 15));
      }
      return true;
    } catch (e) {
      this._lastError = `\u84DD\u7259\u5199\u5165\u5931\u8D25: ${e.message || e}`;
      return false;
    }
  }
  /** 编译预设指令为字节数组（与串口共用同一实现） */
  compilePayload(payload, mode) {
    return compilePayload(payload, mode);
  }
};

// src/tcp-manager.ts
import { EventEmitter as EventEmitter3 } from "events";
import net from "net";
var TCP_DEFAULTS = {
  clientHost: "127.0.0.1",
  clientPort: 8080,
  bindHost: "0.0.0.0",
  listenPort: 8888,
  reconnect: true,
  reconnectInterval: 3e3
};
function normalizeTcpConfig(input) {
  const mode = input?.mode === "server" ? "server" : "client";
  const port = Number(input?.port);
  const interval = Number(input?.reconnectInterval);
  const host = String(input?.host ?? "").trim();
  if (!host) throw new Error(mode === "server" ? "\u8BF7\u586B\u5199\u76D1\u542C\u5730\u5740" : "\u8BF7\u586B\u5199\u4E3B\u673A\u5730\u5740");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("\u7AEF\u53E3\u5FC5\u987B\u662F 1~65535 \u4E4B\u95F4\u7684\u6574\u6570");
  if (interval < 200 || interval > 6e5) throw new Error("\u91CD\u8FDE\u95F4\u9694\u5FC5\u987B\u5728 200~600000 ms \u4E4B\u95F4");
  return {
    mode,
    host,
    port,
    reconnect: input?.reconnect !== false,
    reconnectInterval: Number.isFinite(interval) ? Math.round(interval) : TCP_DEFAULTS.reconnectInterval
  };
}
var TcpManager = class extends EventEmitter3 {
  socket = null;
  // client 模式：与远端设备的连接
  server = null;
  // server 模式：本地监听器
  clients = /* @__PURE__ */ new Set();
  // server 模式：已接入的客户端
  reconnectTimer = null;
  _isOpen = false;
  _listening = false;
  _currentDevice = null;
  _config = {
    mode: "client",
    host: TCP_DEFAULTS.clientHost,
    port: TCP_DEFAULTS.clientPort,
    reconnect: TCP_DEFAULTS.reconnect,
    reconnectInterval: TCP_DEFAULTS.reconnectInterval
  };
  _lastError = null;
  _intentionalClose = false;
  _reconnecting = false;
  _reconnectAttempts = 0;
  get isOpen() {
    return this._isOpen;
  }
  get currentDevice() {
    return this._currentDevice;
  }
  get currentConfig() {
    return this._config;
  }
  get lastError() {
    return this._lastError;
  }
  getStatus() {
    const addr = this.server?.address();
    return {
      mode: this._config.mode,
      host: this._config.host,
      port: this._config.port,
      listening: this._listening,
      connected: this._config.mode === "client" ? this._isOpen : this.clients.size > 0,
      clientCount: this.clients.size,
      reconnecting: this._reconnecting,
      reconnectAttempts: this._reconnectAttempts,
      localAddress: addr?.address ?? this.socket?.localAddress ?? null,
      localPort: addr?.port ?? this.socket?.localPort ?? null,
      remoteAddress: this.socket?.remoteAddress ?? null,
      remotePort: this.socket?.remotePort ?? null
    };
  }
  emitStatus() {
    this.emit("status", this.getStatus());
  }
  emitData(data) {
    this.emit("data", {
      direction: "RX",
      data: Array.from(data),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
  /** 建立 TCP 连接（client 连接远端 / server 开始监听） */
  async open(input) {
    if (this._isOpen || this._listening || this.server || this.socket) {
      throw new Error("TCP \u5DF2\u8FDE\u63A5\uFF0C\u8BF7\u5148\u65AD\u5F00");
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const cfg = normalizeTcpConfig(input);
    this._config = cfg;
    this._lastError = null;
    this._intentionalClose = false;
    this._reconnecting = false;
    this._reconnectAttempts = 0;
    if (cfg.mode === "server") await this.startServer(cfg);
    else await this.connectClient(cfg);
  }
  // ---- Client 模式 ----
  connectClient(cfg) {
    return new Promise((resolve3, reject) => {
      const socket = net.createConnection({ host: cfg.host, port: cfg.port });
      socket.setNoDelay(true);
      let settled = false;
      const cleanupConnect = () => {
        socket.removeListener("connect", onConnect);
        socket.removeListener("error", onConnectError);
      };
      const onConnect = () => {
        if (settled) return;
        settled = true;
        cleanupConnect();
        this.socket = socket;
        this._isOpen = true;
        this._reconnecting = false;
        this._reconnectAttempts = 0;
        this._lastError = null;
        this._currentDevice = {
          name: `TCP Client ${cfg.host}:${cfg.port}`,
          path: `${cfg.host}:${cfg.port}`,
          mode: "client",
          host: cfg.host,
          port: cfg.port,
          remoteAddress: socket.remoteAddress,
          remotePort: socket.remotePort
        };
        socket.on("data", (data) => this.emitData(data));
        socket.on("error", (err) => {
          this._lastError = `TCP \u8FDE\u63A5\u9519\u8BEF: ${err.message}`;
          this.emit("error", this._lastError);
        });
        socket.on("close", () => this.handleClientClose());
        this.emit("open", this._currentDevice);
        this.emitStatus();
        resolve3();
      };
      const onConnectError = (err) => {
        if (settled) return;
        settled = true;
        cleanupConnect();
        socket.on("error", () => {
        });
        socket.destroy();
        const message = `\u8FDE\u63A5 ${cfg.host}:${cfg.port} \u5931\u8D25: ${err.message}`;
        this._lastError = message;
        this.emit("error", message);
        this.emitStatus();
        reject(new Error(message));
      };
      socket.once("connect", onConnect);
      socket.once("error", onConnectError);
    });
  }
  /** 已建立的连接断开：发 close 事件，并按配置安排自动重连 */
  handleClientClose() {
    const wasOpen = this._isOpen;
    if (this.socket) {
      this.socket.removeAllListeners("data");
      this.socket.removeAllListeners("close");
      this.socket.removeAllListeners("error");
      this.socket.on("error", () => {
      });
    }
    this.socket = null;
    this._isOpen = false;
    this._currentDevice = null;
    if (wasOpen) this.emit("close");
    this.emitStatus();
    if (!this._intentionalClose && this._config.mode === "client" && this._config.reconnect) {
      this.scheduleReconnect();
    }
  }
  scheduleReconnect() {
    if (this._intentionalClose || this.reconnectTimer) return;
    this._reconnectAttempts += 1;
    this._reconnecting = true;
    this.emitStatus();
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this._intentionalClose) {
        this._reconnecting = false;
        this.emitStatus();
        return;
      }
      try {
        await this.connectClient(this._config);
      } catch {
        this.scheduleReconnect();
      }
    }, this._config.reconnectInterval);
  }
  // ---- Server 模式 ----
  startServer(cfg) {
    return new Promise((resolve3, reject) => {
      const server = net.createServer((socket) => {
        this.clients.add(socket);
        socket.setNoDelay(true);
        const peer = `${socket.remoteAddress ?? "unknown"}:${socket.remotePort ?? 0}`;
        socket.on("data", (data) => this.emitData(data));
        socket.on("error", (err) => {
          this._lastError = `TCP \u5BA2\u6237\u7AEF ${peer} \u9519\u8BEF: ${err.message}`;
          this.emit("error", this._lastError);
        });
        socket.on("close", () => {
          this.clients.delete(socket);
          this.emitStatus();
        });
        this.emitStatus();
      });
      let listening = false;
      const onListenError = (err) => {
        const message = `TCP \u76D1\u542C ${cfg.host}:${cfg.port} \u5931\u8D25: ${err.message}`;
        this._lastError = message;
        this.emit("error", message);
        this.emitStatus();
        if (!listening) {
          server.removeListener("error", onListenError);
          reject(new Error(message));
        }
      };
      server.on("error", onListenError);
      server.listen({ host: cfg.host, port: cfg.port, exclusive: true }, () => {
        listening = true;
        server.removeListener("error", onListenError);
        server.on("error", (err) => {
          this._lastError = `TCP \u670D\u52A1\u7AEF\u9519\u8BEF: ${err.message}`;
          this.emit("error", this._lastError);
        });
        this.server = server;
        this._listening = true;
        this._isOpen = true;
        this._lastError = null;
        const addr = server.address();
        this._currentDevice = {
          name: `TCP Server ${cfg.host}:${addr?.port ?? cfg.port}`,
          path: `${cfg.host}:${addr?.port ?? cfg.port}`,
          mode: "server",
          host: cfg.host,
          port: addr?.port ?? cfg.port,
          clientCount: 0
        };
        this.emit("open", this._currentDevice);
        this.emitStatus();
        resolve3();
      });
    });
  }
  // ---- 关闭 ----
  async close() {
    this._intentionalClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._reconnecting = false;
    const socket = this.socket;
    const server = this.server;
    const wasOpen = this._isOpen || this._listening;
    this.socket = null;
    this.server = null;
    this._isOpen = false;
    this._listening = false;
    this._currentDevice = null;
    this._lastError = null;
    for (const client of this.clients) {
      client.removeAllListeners("data");
      client.removeAllListeners("close");
      client.removeAllListeners("error");
      client.on("error", () => {
      });
      client.destroy();
    }
    this.clients.clear();
    if (socket) {
      socket.removeAllListeners("data");
      socket.removeAllListeners("close");
      socket.removeAllListeners("error");
      socket.on("error", () => {
      });
      socket.destroy();
    }
    if (server) {
      await new Promise((resolve3) => {
        try {
          server.close(() => resolve3());
        } catch {
          resolve3();
        }
      });
    }
    if (wasOpen) this.emit("close");
    this.emitStatus();
  }
  // ---- 发送 ----
  async send(data) {
    const buf = Buffer.from(data);
    if (this._config.mode === "server") {
      if (!this._listening || this.clients.size === 0) {
        this._lastError = "TCP \u670D\u52A1\u7AEF\u6682\u65E0\u5BA2\u6237\u7AEF\u8FDE\u63A5";
        return false;
      }
      let ok = false;
      for (const client of this.clients) {
        if (client.destroyed) {
          this.clients.delete(client);
          continue;
        }
        try {
          client.write(buf);
          ok = true;
        } catch (e) {
          this._lastError = `TCP \u53D1\u9001\u5931\u8D25: ${e.message || e}`;
          this.emit("error", this._lastError);
        }
      }
      return ok;
    }
    const socket = this.socket;
    if (!this._isOpen || !socket || socket.destroyed) {
      this._lastError = "TCP \u672A\u8FDE\u63A5";
      return false;
    }
    return new Promise((resolve3) => {
      socket.write(buf, (err) => {
        if (err) {
          this._lastError = `TCP \u53D1\u9001\u5931\u8D25: ${err.message}`;
          this.emit("error", this._lastError);
          resolve3(false);
        } else {
          resolve3(true);
        }
      });
    });
  }
  /** 与串口 / BLE 保持一致的编译接口（便于统一调用） */
  compilePayload(payload, mode) {
    if (mode === "ascii") return Array.from(new TextEncoder().encode(payload));
    const bytes = [];
    for (const tok of payload.split(/[\s,\n\t]+/).filter(Boolean)) {
      const b = parseInt(tok, 16);
      if (isNaN(b) || b < 0 || b > 255) return null;
      bytes.push(b);
    }
    return bytes;
  }
};

// src/index.ts
import { dirname as dirname2, basename as basename2, resolve as resolve2 } from "path";
import { execFile } from "child_process";
import http from "http";
import { readFileSync as readFileSync4 } from "fs";
import { WebSocketServer } from "ws";
import { createInterface } from "readline";
var appConfig = new AppConfig();
var presetStore = new PresetStore();
var sessionStore = new SessionStore();
var bleManager = new BleManager();
var FALLBACK_TAB_ID = "__default__";
var tabs = /* @__PURE__ */ new Map();
var defaultTabId = null;
var bleOwnerTabId = null;
var currentTree = sessionStore.buildTree();
var activeSessionId = null;
var activeSessionPath = null;
var activeFilePath = null;
var GLOBAL_UI_KEYS = ["sessionPanelWidth", "presetPanelWidth", "sessionPanelVisible", "presetPanelVisible"];
function openDirectoryInOS(dir) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  return new Promise((resolve3) => {
    execFile(cmd, [dir], { timeout: 3e3 }, (error) => {
      if (!error) {
        resolve3({ ok: true });
        return;
      }
      const code = error.code;
      const ok = code === 0 || process.platform === "win32" && code === 1;
      resolve3(ok ? { ok: true } : { ok: false, reason: error.message });
    });
  });
}
function uuid3() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : r & 3 | 8;
    return v.toString(16);
  });
}
function withConfig(cfg, fn) {
  const saved = appConfig.data;
  appConfig.data = cfg;
  try {
    return fn();
  } finally {
    appConfig.data = saved;
  }
}
function managerOf(ctx) {
  if (ctx.transport === "ble") return bleManager;
  if (ctx.transport === "tcp") return ctx.tcp;
  return ctx.serial;
}
function connectionState(ctx) {
  const m = managerOf(ctx);
  return {
    serialOpen: m.isOpen,
    serialDevice: m.currentDevice,
    serialError: m.lastError,
    serialConfig: ctx.transport === "serial" ? ctx.serial.currentConfig : null,
    activeTransport: ctx.transport,
    tcpStatus: ctx.tcp.getStatus()
  };
}
function ensureTab(tabId) {
  const existing = tabs.get(tabId);
  if (existing) return existing;
  const ctx = {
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
    tcp: new TcpManager()
  };
  tabs.set(tabId, ctx);
  bindTabEvents(ctx);
  return ctx;
}
function tabOf(p) {
  return ensureTab(p?.tabId || defaultTabId || FALLBACK_TAB_ID);
}
function nodeOf(ctx) {
  if (ctx.filePath) {
    const n = sessionStore.findByFilePath(currentTree, ctx.filePath);
    if (n) return n;
  }
  return sessionStore.findNode(currentTree, ctx.nodeId);
}
function bindTabEvents(ctx) {
  const tabId = ctx.tabId;
  ctx.serial.on("data", (evt) => pushEntry(tabId, evt));
  ctx.serial.on("error", (err) => broadcast({ type: "serial_error", tabId, message: err }));
  ctx.serial.on("close", () => broadcast({ type: "serial_closed", tabId }));
  ctx.serial.on("open", (device) => {
    ctx.transport = "serial";
    broadcast({ type: "serial_opened", tabId, device });
  });
  ctx.tcp.on("data", (evt) => pushEntry(tabId, evt));
  ctx.tcp.on("error", (err) => broadcast({ type: "serial_error", tabId, message: err }));
  ctx.tcp.on("close", () => broadcast({ type: "serial_closed", tabId }));
  ctx.tcp.on("open", (device) => {
    ctx.transport = "tcp";
    broadcast({ type: "serial_opened", tabId, device });
  });
  ctx.tcp.on("status", (status) => broadcast({ type: "tcp_status", tabId, status }));
}
function bleOwner() {
  return bleOwnerTabId ? tabs.get(bleOwnerTabId) ?? null : null;
}
function pushEntry(tabId, evt) {
  const ctx = tabs.get(tabId);
  if (!ctx) return;
  appendEntry(ctx, { id: uuid3(), timestamp: evt.timestamp, direction: evt.direction, data: evt.data });
}
function appendEntry(ctx, entry) {
  ctx.logEntries.push(entry);
  if (ctx.logEntries.length > 5e3) ctx.logEntries = ctx.logEntries.slice(-5e3);
  broadcast({ type: "log_entry", tabId: ctx.tabId, entry });
}
function applySessionSnapshot(ctx, session) {
  const cfg = JSON.parse(JSON.stringify(appConfig.data));
  const groups = [];
  sessionStore.applySession(cfg, groups, session);
  ctx.config = cfg;
  ctx.presets = groups;
  ctx.logEntries = Array.isArray(session?.entries) ? session.entries.slice() : [];
}
function presetStoreFor(ctx) {
  const s = new PresetStore();
  s.groups = ctx.presets;
  return s;
}
function syncPresets(ctx, s) {
  ctx.presets = s.groups;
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
async function connectBle(ctx, device, uuids) {
  if (bleManager.isConnecting) throw new Error("\u84DD\u7259\u8BBE\u5907\u6B63\u5728\u8FDE\u63A5\uFF0C\u8BF7\u7A0D\u5019");
  if (bleManager.isOpen) {
    const owner = bleOwnerTabId ? tabs.get(bleOwnerTabId) : void 0;
    throw new Error(`\u84DD\u7259\u4E3A\u5168\u5C40\u72EC\u5360\u8D44\u6E90\uFF0C\u4F1A\u8BDD\u300C${owner?.name || "\u5176\u5B83\u4F1A\u8BDD"}\u300D\u6B63\u5728\u4F7F\u7528\uFF0C\u8BF7\u5148\u65AD\u5F00\u8BE5\u4F1A\u8BDD`);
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
function bleUuidsFromConfig(cfg) {
  const out = {};
  if (cfg.bleServiceUuid) out.service = cfg.bleServiceUuid;
  if (cfg.bleWriteUuid) out.write = cfg.bleWriteUuid;
  if (cfg.bleNotifyUuid) out.notify = cfg.bleNotifyUuid;
  return out;
}
async function tryAutoConnect(ctx) {
  const cfg = ctx.config;
  if (!cfg.autoConnect) return null;
  try {
    if (cfg.connectionType === "tcp") {
      const tcfg = withConfig(cfg, () => appConfig.toTcpConfig());
      ctx.transport = "tcp";
      await ctx.tcp.open(tcfg);
    } else if (cfg.connectionType === "ble" && cfg.lastBleDevice) {
      await connectBle(ctx, cfg.lastBleDevice, bleUuidsFromConfig(cfg));
    } else if (cfg.lastDevicePath) {
      const scfg = withConfig(cfg, () => appConfig.toSerialConfig());
      await ctx.serial.open({ path: cfg.lastDevicePath }, scfg);
      ctx.transport = "serial";
    }
  } catch (err) {
    const message = err?.message || String(err);
    broadcast({ type: "serial_error", tabId: ctx.tabId, message: `\u81EA\u52A8\u8FDE\u63A5\u5931\u8D25: ${message}` });
    return message;
  }
  return null;
}
async function openTab(nodeId2, tabId) {
  const node = sessionStore.findNode(currentTree, nodeId2);
  if (!node || node.kind !== "session") return { error: "\u4F1A\u8BDD\u4E0D\u5B58\u5728" };
  const ctx = ensureTab(tabId);
  ctx.nodeId = nodeId2;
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
  return {
    tabId,
    nodeId: nodeId2,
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
    autoOpenError
  };
}
async function disposeTab(tabId, notify = true) {
  const ctx = tabs.get(tabId);
  if (!ctx) return;
  try {
    if (ctx.serial.isOpen) await ctx.serial.close();
  } catch {
  }
  try {
    await ctx.tcp.close();
  } catch {
  }
  if (bleOwnerTabId === tabId) {
    try {
      await bleManager.disconnect();
    } catch {
    }
    bleOwnerTabId = null;
  }
  ctx.serial.removeAllListeners();
  ctx.tcp.removeAllListeners();
  tabs.delete(tabId);
  if (defaultTabId === tabId) {
    defaultTabId = null;
    for (const k of tabs.keys()) {
      if (k !== FALLBACK_TAB_ID) {
        defaultTabId = k;
        break;
      }
    }
  }
  if (notify) broadcast({ type: "tab_closed", tabId });
}
function pruneTabs() {
  for (const tabId of Array.from(tabs.keys())) {
    if (tabId === FALLBACK_TAB_ID) continue;
    const ctx = tabs.get(tabId);
    const bySession = ctx.sessionId ? sessionStore.findBySessionId(currentTree, ctx.sessionId) : null;
    const byPath = ctx.filePath ? sessionStore.findByFilePath(currentTree, ctx.filePath) : null;
    if (!bySession && !byPath) void disposeTab(tabId, true);
  }
}
async function handleMessage(ws, msg) {
  const { id, method, params } = msg;
  const p = params || {};
  try {
    let result;
    const ctx = tabOf(p);
    switch (method) {
      // ---- 设备列表 ----
      case "list_devices": {
        const devices = await SerialPortManager.listDevices();
        result = {
          devices,
          serialPortStatus: { available: isSerialPortAvailable(), reason: SerialPortManager.unavailableReason() },
          bleStatus: getBleStatus(),
          tcpStatus: ctx.tcp.getStatus()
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
        result = {
          success: true,
          device: bleManager.currentDevice,
          open: bleManager.isOpen,
          ...bleManager.getDiscovery()
        };
        break;
      }
      case "ble_disconnect": {
        if (bleOwnerTabId && bleOwnerTabId !== ctx.tabId) {
          throw new Error("\u5F53\u524D\u4F1A\u8BDD\u672A\u6301\u6709\u84DD\u7259\u8FDE\u63A5\uFF0C\u65E0\u6CD5\u65AD\u5F00\u5176\u5B83\u4F1A\u8BDD\u7684\u8BBE\u5907");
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
          connectionType: "tcp",
          tcpMode: cfg.mode,
          tcpReconnect: cfg.reconnect,
          tcpReconnectInterval: cfg.reconnectInterval,
          ...isServer ? { tcpBindHost: cfg.host, tcpListenPort: cfg.port } : { tcpHost: cfg.host, tcpPort: cfg.port }
        });
        Object.assign(appConfig.data, {
          connectionType: "tcp",
          tcpMode: cfg.mode,
          tcpReconnect: cfg.reconnect,
          tcpReconnectInterval: cfg.reconnectInterval,
          ...isServer ? { tcpBindHost: cfg.host, tcpListenPort: cfg.port } : { tcpHost: cfg.host, tcpPort: cfg.port }
        });
        appConfig.save();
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
        let bytes;
        if (mode === "hex") {
          const compiled = compilePayload(text, "hex");
          if (!compiled) {
            result = { error: "HEX \u683C\u5F0F\u9519\u8BEF" };
            break;
          }
          bytes = compiled;
          if (appendNewline) bytes.push(13, 10);
        } else {
          bytes = Array.from(new TextEncoder().encode(text));
          if (appendNewline) bytes.push(13, 10);
        }
        if (ctx.transport === "ble" && bleOwnerTabId !== ctx.tabId) {
          result = { success: false, error: "\u5F53\u524D\u4F1A\u8BDD\u672A\u6301\u6709\u84DD\u7259\u8FDE\u63A5" };
          break;
        }
        const mgr = managerOf(ctx);
        const ok = await mgr.send(bytes);
        if (ok && ctx.config.localEcho) {
          appendEntry(ctx, { id: uuid3(), timestamp: (/* @__PURE__ */ new Date()).toISOString(), direction: "TX", data: bytes });
        }
        result = ok ? { success: true } : { success: false, error: mgr.lastError || "\u53D1\u9001\u5931\u8D25\uFF1A\u8BBE\u5907\u672A\u8FDE\u63A5" };
        break;
      }
      case "send_preset": {
        const { command, appendNewline } = p;
        const compiled = compilePayload(command.payload, command.displayMode);
        if (!compiled) {
          result = { error: "HEX \u683C\u5F0F\u9519\u8BEF" };
          break;
        }
        let bytes = compiled;
        if (appendNewline !== void 0 ? appendNewline : command.appendNewline) {
          bytes = [...bytes, 13, 10];
        }
        if (ctx.transport === "ble" && bleOwnerTabId !== ctx.tabId) {
          result = { success: false, error: "\u5F53\u524D\u4F1A\u8BDD\u672A\u6301\u6709\u84DD\u7259\u8FDE\u63A5" };
          break;
        }
        const mgr = managerOf(ctx);
        const ok = await mgr.send(bytes);
        if (ok && ctx.config.localEcho) {
          appendEntry(ctx, { id: uuid3(), timestamp: (/* @__PURE__ */ new Date()).toISOString(), direction: "TX", data: bytes });
        }
        result = ok ? { success: true } : { success: false, error: mgr.lastError || "\u53D1\u9001\u5931\u8D25\uFF1A\u8BBE\u5907\u672A\u8FDE\u63A5" };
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
          if (patch[k] !== void 0) {
            appConfig.data[k] = patch[k];
            globalChanged = true;
          }
        }
        if (globalChanged) appConfig.save();
        if (node && ctx.loaded) sessionStore.saveSession(node, ctx.config, ctx.presets, ctx.logEntries);
        if (node && (patch.connectionType !== void 0 || patch.tcpMode !== void 0)) {
          const ct = ctx.config.connectionType === "ble" || ctx.config.connectionType === "tcp" ? ctx.config.connectionType : "serial";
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
          p.name,
          p.parentId ?? null,
          appConfig.data,
          presetStore.groups,
          currentTree
        );
        currentTree = sessionStore.buildTree();
        result = { node, tree: currentTree, activeSessionId: node.sessionId ?? null };
        broadcast({ type: "tree_updated", tree: currentTree });
        break;
      }
      case "new_folder": {
        const { node, tree } = sessionStore.newFolder(
          p.name,
          p.parentId ?? null,
          currentTree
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
          if (activeSessionPath === node.filePath || !activeSessionPath && activeSessionId === node.sessionId) {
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
        if (!node) throw new Error("\u8282\u70B9\u4E0D\u5B58\u5728\uFF0C\u8BF7\u5237\u65B0\u4F1A\u8BDD\u6811\u540E\u91CD\u8BD5");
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
        const ids = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        const nodes = ids.map((nid) => sessionStore.findNode(currentTree, nid)).filter((n) => !!n);
        if (nodes.length) {
          for (const node of nodes) {
            const prefix = node.filePath + "/";
            if (activeSessionPath === node.filePath || activeSessionPath?.startsWith(prefix)) {
              activeSessionId = null;
              activeSessionPath = null;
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
        const ids = Array.isArray(p.nodeIds) ? p.nodeIds : [];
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
        const ids = Array.isArray(p.nodeIds) ? p.nodeIds : [];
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
        const ids = Array.isArray(p.nodeIds) ? p.nodeIds : [];
        const position = p.position === "before" || p.position === "after" ? p.position : "inside";
        const root = sessionStore.storagePath;
        const target = p.targetId ? sessionStore.findNode(currentTree, p.targetId) : null;
        const targetPath = target?.filePath ?? null;
        const parentPath = position === "inside" ? target && target.kind === "folder" ? target.filePath : root : targetPath ? dirname2(targetPath) : root;
        const parentNode = parentPath === root ? null : sessionStore.findByFilePath(currentTree, parentPath);
        const sourcePaths = ids.map((nid) => sessionStore.findNode(currentTree, nid)?.filePath).filter((pp) => !!pp);
        for (const nid of ids) {
          const node = sessionStore.findNode(currentTree, nid);
          if (!node || dirname2(node.filePath) === parentPath) continue;
          const oldPath = node.filePath;
          currentTree = sessionStore.moveNode(node, parentNode?.id ?? null, currentTree);
          if (activeSessionPath === oldPath) activeSessionPath = node.filePath;
        }
        currentTree = sessionStore.buildTree();
        const siblings = parentPath === root ? currentTree : sessionStore.findByFilePath(currentTree, parentPath)?.children ?? [];
        const movedNames = sourcePaths.map((pp) => basename2(pp));
        let names = siblings.map((c) => basename2(c.filePath)).filter((n) => !movedNames.includes(n));
        if (position === "inside") {
          names.push(...movedNames);
        } else {
          const anchor = targetPath ? basename2(targetPath) : null;
          const idx = anchor ? names.indexOf(anchor) : -1;
          const at = idx < 0 ? names.length : position === "before" ? idx : idx + 1;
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
          result = { error: "\u6587\u4EF6\u4E0D\u5B58\u5728" };
          break;
        }
        activeFilePath = node.filePath;
        const content = sessionStore.readFileContent(node.filePath);
        result = {
          filePath: node.filePath,
          fileName: node.name,
          content,
          activeFilePath,
          activeSessionId
        };
        break;
      }
      case "save_file": {
        if (!activeFilePath) {
          result = { error: "\u6CA1\u6709\u6253\u5F00\u7684\u6587\u4EF6" };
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
          ...attempt.ok ? {} : { reason: attempt.reason || "\u7CFB\u7EDF\u672A\u54CD\u5E94" }
        };
        break;
      }
      default:
        result = { error: `\u672A\u77E5\u65B9\u6CD5: ${method}` };
    }
    if (id !== void 0) {
      ws.send(JSON.stringify({ id, result }));
    }
  } catch (err) {
    if (id !== void 0) {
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
    bleStatus: getBleStatus()
  };
}
var clients = /* @__PURE__ */ new Set();
function broadcast(data) {
  const msg = JSON.stringify(data);
  for (const ws of clients) {
    try {
      ws.send(msg);
    } catch {
    }
  }
}
bleManager.on("scanStopped", (devices) => broadcast({ type: "ble_scan_stopped", devices }));
bleManager.on("data", (evt) => {
  const c = bleOwner();
  if (c) pushEntry(c.tabId, evt);
});
bleManager.on("error", (err) => {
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
bleManager.on("open", (device) => {
  const c = bleOwner();
  if (c) {
    c.transport = "ble";
    broadcast({ type: "serial_opened", tabId: c.tabId, device });
  }
});
var HTML_CONTENT = readFileSync4(new URL("./public/index.html", import.meta.url), "utf-8");
var PORT = Number(process.env.LINKBENCH_PORT || process.env.SERIAL_TOOL_PORT || 8765);
var desktop = process.env.LINKBENCH_DESKTOP === "1";
var desktopHost = "127.0.0.1";
var wss = new WebSocketServer({ noServer: true, path: "/ws" });
function createHttpServer(port) {
  const authorities = /* @__PURE__ */ new Set([`${desktopHost}:${port}`, `localhost:${port}`]);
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
  ws.send(JSON.stringify({ type: "initial_state", ...getFullState() }));
  ws.on("message", async (data) => {
    try {
      const msg = JSON.parse(data.toString());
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
    console.log("\u94FE\u8DEF\u8C03\u8BD5\u53F0 \xB7 LinkBench");
    console.log(`\u5730\u5740 ${address}`);
    console.log("\u6309 Ctrl+C \u9000\u51FA");
    if ((process.env.LINKBENCH_NO_OPEN_BROWSER ?? process.env.SERIAL_TOOL_NO_OPEN_BROWSER) !== "1") {
      const platform = process.platform;
      const openCmd = platform === "darwin" ? "open" : platform === "win32" ? "start" : "xdg-open";
      import("child_process").then(({ exec }) => exec(`${openCmd} ${address}`));
    }
  });
}
function startDesktopServer() {
  let active;
  let pending = false;
  const reply = (message) => console.log(`LINKBENCH ${JSON.stringify(message)}`);
  const listening = (port) => reply({ port, directory: resolve2(appConfig.configDir) });
  function listen(port) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      reply({ error: "\u8BF7\u8F93\u5165 1\u201365535 \u4E4B\u95F4\u7684\u6574\u6570\u7AEF\u53E3" });
      return;
    }
    if (active?.port === port) {
      listening(port);
      return;
    }
    if (pending) {
      reply({ error: "\u6B63\u5728\u66F4\u6362\u7AEF\u53E3\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5" });
      return;
    }
    pending = true;
    const next = createHttpServer(port);
    next.once("error", (error) => {
      pending = false;
      const reason = error.code === "EADDRINUSE" ? "\u5DF2\u88AB\u5360\u7528" : "\u65E0\u6CD5\u76D1\u542C";
      reply({ error: `\u7AEF\u53E3 ${port} ${reason}` });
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
