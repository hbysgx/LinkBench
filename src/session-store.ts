/**
 * 会话存储
 * 会话保存到 ~/.linkbench/sessions/<id>.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, renameSync, rmSync, copyFileSync, cpSync, unlinkSync } from "fs";
import { join, basename, dirname, extname, sep } from "path";
import { createHash } from "crypto";
import { dataDir as CONFIG_DIR, defaultDataDir, legacyDataDir } from "./data-directory";
import type { AppConfigData } from "./app-config";
import { createDefaultPresetGroups, type PresetGroup } from "./preset-store";

// ---- 树节点模型 ----

export type NodeKind = "folder" | "session" | "file";

export interface TreeNode {
  id: string;
  name: string;
  kind: NodeKind;
  sessionId?: string;       // only for sessions
  filePath: string;          // absolute path on disk
  children: TreeNode[];
  expanded: boolean;
  /** 会话保存的传输层类型 — 前端会话树据此显示图标（仅 kind === 'session'） */
  connectionType?: "serial" | "ble" | "tcp";
  /** TCP 模式，用于图标提示「客户端 / 服务端」 */
  tcpMode?: "client" | "server";
}

/** 兼容旧会话文件：缺失或非法值一律按串口处理 */
function nodeConnectionType(value: unknown): "serial" | "ble" | "tcp" {
  return value === "ble" || value === "tcp" ? value : "serial";
}

function nodeTcpMode(value: unknown): "client" | "server" {
  return value === "server" ? "server" : "client";
}

/**
 * 移动文件/目录：优先用原子 rename；某些受管文件系统会禁止 rename
 * （EPERM / 文件策略 prompt 拒绝），此时退化为「复制 + 删除」，语义等价。
 * 回退过程中任一步失败都会移除新副本回滚，绝不静默留下半完成的重命名。
 */
function movePath(from: string, to: string): void {
  const isDir = statSync(from).isDirectory();
  try {
    renameSync(from, to);
    return;
  } catch (renameErr) {
    const reason = (renameErr as Error).message;
    // 先探测删除权限：若连临时文件都删不掉，复制后必然删不掉原文件，
    // 会在会话树里留下重复节点。此时直接报错，绝不复制。
    const probe = join(dirname(from), `.__move_probe_${process.pid}_${Date.now()}`);
    try {
      writeFileSync(probe, "");
      unlinkSync(probe);
    } catch {
      throw new Error(`文件操作失败: ${reason}（当前环境禁止移动/删除文件，请在系统终端启动 linkbench）`);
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
      } catch { /* 回滚失败时保留副本，避免丢数据 */ }
      throw new Error(`文件操作失败: ${reason}；复制回退也失败: ${(copyErr as Error).message}`);
    }
  }
}

export interface LogEntry {
  id: string;
  timestamp: string;  // ISO string
  direction: "RX" | "TX" | "--";
  data: number[];     // byte array for JSON
}

export interface SessionConfigSnapshot {
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: string;
  flowControl: string;
  lastDevicePath: string | null;
  connectionType: string;
  lastBleDevice: { id: string; name: string } | null;
  bleServiceUuid: string;
  bleWriteUuid: string;
  bleNotifyUuid: string;
  tcpMode: string;
  tcpHost: string;
  tcpPort: number;
  tcpBindHost: string;
  tcpListenPort: number;
  tcpReconnect: boolean;
  tcpReconnectInterval: number;
  presetPanelVisible: boolean;
  sessionPanelVisible: boolean;
  receiveDisplayMode: string;
  receiveShowMixed: boolean;
  receiveShowTimestamp: boolean;
  receiveAutoScroll: boolean;
  sendMode: string;
  sendAppendCRLF: boolean;
  localEcho: boolean;
  sendInputText: string;
  autoConnect: boolean;
}

export interface SessionData {
  version: string;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  config: SessionConfigSnapshot;
  presetGroups: PresetGroup[];
  entries: LogEntry[];
  __serial_session?: string;
}

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * 树节点 id 由磁盘路径确定性派生。
 * buildTree() 每次都会重建整棵树，若使用随机 id，前端在广播到达前持有的 id
 * 会立刻失效（例如单击会话触发 load_session 后马上按 Ctrl+C/Ctrl+V/Delete）。
 * 固定 id 让节点在任何一次重建前后保持同一标识。
 */
function nodeId(filePath: string): string {
  return "n-" + createHash("sha1").update(filePath).digest("hex").slice(0, 20);
}

const TEMPLATE_FILE = join(CONFIG_DIR, "template.json");
/** 自定义同级排序：{ 父目录绝对路径: [子项磁盘名(含扩展名)的有序列表] } */
const ORDER_FILE = join(CONFIG_DIR, "tree-order.json");
/** 删除撤销用的回收站：被删节点先移入此处，Ctrl+Z 可原路恢复 */
const TRASH_DIR = join(CONFIG_DIR, ".trash");

/** 一次删除操作的撤销记录 */
export interface UndoEntry {
  token: string;
  label: string;
  items: Array<{ trashPath: string; originalPath: string }>;
}

export class SessionStore {
  private baseURL: string;
  /** 删除撤销栈，最近一次在末尾 */
  private undoHistory: UndoEntry[] = [];

  constructor() {
    this.baseURL = join(CONFIG_DIR, "sessions");
    if (!existsSync(this.baseURL)) {
      mkdirSync(this.baseURL, { recursive: true });
    }
  }

  get storagePath(): string {
    return this.baseURL;
  }

  private ensureDir(): void {
    if (!existsSync(CONFIG_DIR)) {
      mkdirSync(CONFIG_DIR, { recursive: true });
    }
    if (!existsSync(this.baseURL)) {
      mkdirSync(this.baseURL, { recursive: true });
    }
  }

  /** 递归扫描构建树 */
  buildTree(): TreeNode[] {
    return this._buildTree(this.baseURL, this._readOrder());
  }

  private _buildTree(dir: string, order: Record<string, string[]>): TreeNode[] {
    const nodes: TreeNode[] = [];
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return nodes;
    }

    for (const name of entries) {
      const fullPath = join(dir, name);
      let st;
      try {
        st = statSync(fullPath);
      } catch {
        continue;
      }

      if (st.isDirectory()) {
        const folder: TreeNode = {
          id: nodeId(fullPath),
          name,
          kind: "folder",
          filePath: fullPath,
          children: this._buildTree(fullPath, order),
          expanded: true,
        };
        nodes.push(folder);
      } else {
        // 尝试解析为会话
        const parsed = this._parseFile(fullPath);
        if (parsed) {
          const session: TreeNode = {
            id: nodeId(fullPath),
            name: basename(name, extname(name)),
            kind: "session",
            sessionId: parsed.id,
            filePath: fullPath,
            children: [],
            expanded: true,
            connectionType: nodeConnectionType(parsed.config?.connectionType),
            tcpMode: nodeTcpMode(parsed.config?.tcpMode),
          };
          nodes.push(session);
        } else {
          // 普通文件
          const file: TreeNode = {
            id: nodeId(fullPath),
            name,
            kind: "file",
            filePath: fullPath,
            children: [],
            expanded: true,
          };
          nodes.push(file);
        }
      }
    }
    return this._applyOrder(dir, this.sortTree(nodes), order);
  }

  // ---- 自定义同级排序 ----

  private _readOrder(): Record<string, string[]> {
    try {
      const raw = JSON.parse(readFileSync(ORDER_FILE, "utf-8"));
      if (CONFIG_DIR === defaultDataDir && raw && typeof raw === "object" && !Array.isArray(raw)) {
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
    } catch {}
    return {};
  }

  private _writeOrder(order: Record<string, string[]>): void {
    try {
      this.ensureDir();
      writeFileSync(ORDER_FILE, JSON.stringify(order, null, 2), "utf-8");
    } catch (e) {
      console.error("[SessionStore] save tree order failed:", e);
    }
  }

  /** 用自定义顺序覆盖默认排序；未记录的项保持默认相对位置并排在末尾 */
  private _applyOrder(dir: string, nodes: TreeNode[], order: Record<string, string[]>): TreeNode[] {
    const names = order[dir];
    if (!Array.isArray(names) || names.length === 0) return nodes;
    const rank = new Map<string, number>();
    names.forEach((n, i) => { if (!rank.has(n)) rank.set(n, i); });
    return [...nodes].sort((a, b) => {
      const ra = rank.get(basename(a.filePath)) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(basename(b.filePath)) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }

  /** 保存某个父目录下子项的显示顺序（传磁盘名，含扩展名） */
  setTreeOrder(parentDir: string | null, names: string[]): void {
    const dir = parentDir || this.baseURL;
    if (!dir.startsWith(this.baseURL)) return;
    const order = this._readOrder();
    order[dir] = names;
    this._writeOrder(order);
  }

  /** 排序方法：删除/重命名节点后同步清理 order 中的陈旧项 */
  private _syncOrder(): void {
    const order = this._readOrder();
    let changed = false;
    for (const dir of Object.keys(order)) {
      if (!existsSync(dir)) { delete order[dir]; changed = true; continue; }
      let existing: string[];
      try { existing = readdirSync(dir); } catch { continue; }
      const kept = order[dir].filter((n) => existing.includes(n));
      if (kept.length !== order[dir].length) { order[dir] = kept; changed = true; }
    }
    if (changed) this._writeOrder(order);
  }

  /** 按类型排序在目录内的索引（用于拖放插入位置计算，前端可覆盖） */
  sortTree(tree: TreeNode[]): TreeNode[] {
    const kindOrder: Record<NodeKind, number> = { folder: 0, session: 1, file: 2 };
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
  findNode(tree: TreeNode[], id: string): TreeNode | null {
    for (const n of tree) {
      if (n.id === id) return n;
      const r = this.findNode(n.children, id);
      if (r) return r;
    }
    return null;
  }

  /** 在树中查找会话节点 */
  findBySessionId(tree: TreeNode[], sid: string): TreeNode | null {
    for (const n of tree) {
      if (n.kind === "session" && n.sessionId === sid) return n;
      const r = this.findBySessionId(n.children, sid);
      if (r) return r;
    }
    return null;
  }

  /** 按文件路径查找节点 */
  findByFilePath(tree: TreeNode[], filePath: string): TreeNode | null {
    for (const n of tree) {
      if (n.filePath === filePath) return n;
      const r = this.findByFilePath(n.children, filePath);
      if (r) return r;
    }
    return null;
  }

  /** 查找父节点 */
  findParent(tree: TreeNode[], id: string): TreeNode | null {
    for (const n of tree) {
      if (n.children.some((c) => c.id === id)) return n;
      const r = this.findParent(n.children, id);
      if (r) return r;
    }
    return null;
  }

  // ---- 新建 ----

  /** 新建会话 */
  newSession(name: string, parentId: string | null, config: AppConfigData,
             _presetGroups: PresetGroup[], tree: TreeNode[]): { node: TreeNode; tree: TreeNode[] } {
    const parentDir = parentId ? this.findNode(tree, parentId)?.filePath ?? this.baseURL : this.baseURL;
    const sessionId = uuid();
    const fileName = `${name}.json`;
    let filePath = join(parentDir, fileName);

    // 防重名
    if (existsSync(filePath)) {
      let idx = 2;
      while (true) {
        filePath = join(parentDir, `${name} ${idx}.json`);
        if (!existsSync(filePath)) break;
        idx++;
      }
    }
    const displayName = basename(filePath, extname(filePath));
    const template = this._loadTemplate(config);

    const data: SessionData = {
      version: "2.0",
      id: sessionId,
      name: displayName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      config: JSON.parse(JSON.stringify(template.config)),
      presetGroups: JSON.parse(JSON.stringify(template.presetGroups)),
      entries: JSON.parse(JSON.stringify(template.entries)),
      __serial_session: new Date().toISOString(),
    };
    this._writeFile(filePath, data);

    const node: TreeNode = {
      id: nodeId(filePath),
      name: displayName,
      kind: "session",
      sessionId,
      filePath,
      children: [],
      expanded: true,
      connectionType: nodeConnectionType(config.connectionType),
      tcpMode: nodeTcpMode(config.tcpMode),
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
  newFolder(name: string, parentId: string | null, tree: TreeNode[]): { node: TreeNode; tree: TreeNode[] } {
    const parentDir = parentId ? this.findNode(tree, parentId)?.filePath ?? this.baseURL : this.baseURL;
    let dirPath = join(parentDir, name);
    if (existsSync(dirPath)) {
      let idx = 2;
      while (true) {
        dirPath = join(parentDir, `${name} ${idx}`);
        if (!existsSync(dirPath)) break;
        idx++;
      }
    }
    mkdirSync(dirPath, { recursive: true });

    const node: TreeNode = {
      id: nodeId(dirPath),
      name: basename(dirPath),
      kind: "folder",
      filePath: dirPath,
      children: [],
      expanded: true,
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

  loadSession(node: TreeNode): { session: SessionData } | null {
    if (node.kind !== "session") return null;
    const data = this._readFile(node.filePath);
    if (!data) return null;
    return { session: data };
  }

  /** 从会话数据恢复配置和预设 */
  applySession(config: AppConfigData, presetGroups: PresetGroup[], session: SessionData): void {
    // 恢复配置
    const s = session.config;
    config.baudRate = (s.baudRate as any) ?? config.baudRate;
    config.dataBits = (s.dataBits as any) ?? config.dataBits;
    config.stopBits = (s.stopBits as any) ?? config.stopBits;
    config.parity = (s.parity as any) ?? config.parity;
    config.flowControl = (s.flowControl as any) ?? config.flowControl;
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
    config.tcpReconnectInterval = s.tcpReconnectInterval ?? 3000;
    config.presetPanelVisible = s.presetPanelVisible ?? true;
    config.sessionPanelVisible = s.sessionPanelVisible ?? true;
    config.receiveDisplayMode = (s.receiveDisplayMode as any) ?? "text";
    config.receiveShowMixed = s.receiveShowMixed ?? true;
    config.receiveShowTimestamp = s.receiveShowTimestamp ?? true;
    config.receiveAutoScroll = s.receiveAutoScroll ?? true;
    config.sendMode = (s.sendMode as any) ?? "ascii";
    config.sendAppendCRLF = s.sendAppendCRLF ?? true;
    config.localEcho = s.localEcho ?? true;
    config.sendInputText = s.sendInputText ?? "";
    config.autoConnect = s.autoConnect ?? false;

    // 恢复预设
    presetGroups.length = 0;
    for (const g of session.presetGroups) {
      presetGroups.push(JSON.parse(JSON.stringify(g)));
    }
  }

  // ---- 保存 ----

  saveSession(node: TreeNode, config: AppConfigData, presetGroups: PresetGroup[],
              entries?: LogEntry[]): boolean {
    if (node.kind !== "session" || !node.sessionId) return false;
    const existing = this._readFile(node.filePath);
    const data: SessionData = {
      version: "2.0",
      id: node.sessionId,
      name: node.name,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      config: this._captureConfig(config),
      presetGroups: JSON.parse(JSON.stringify(presetGroups)),
      entries: entries ?? existing?.entries ?? [],
      __serial_session: existing?.__serial_session ?? new Date().toISOString(),
    };
    this._writeFile(node.filePath, data);
    return true;
  }

  // ---- 删除 ----

  /** 删除单个节点（保留给旧调用方；实际走回收站以便撤销） */
  deleteNode(node: TreeNode, tree: TreeNode[]): TreeNode[] {
    return this.deleteNodes([node], tree).tree;
  }

  /**
   * 批量删除：把节点移入回收站而不是直接抹掉，支持 Ctrl+Z 原路恢复。
   * 若同时选中了一个目录及其后代，只保留最外层目录。
   */
  deleteNodes(nodes: TreeNode[], tree: TreeNode[]): { tree: TreeNode[]; undoToken: string | null } {
    const valid = this._topLevelNodes(nodes).filter((n) => n.filePath.startsWith(this.baseURL));
    if (valid.length === 0) return { tree, undoToken: null };

    const token = `${Date.now()}-${uuid().slice(0, 8)}`;
    const items: UndoEntry["items"] = [];
    for (const node of valid) {
      const relative = node.filePath.slice(this.baseURL.length).replace(/^[/\\]+/, "");
      const trashPath = join(TRASH_DIR, token, relative);
      try {
        mkdirSync(dirname(trashPath), { recursive: true });
        movePath(node.filePath, trashPath);
        items.push({ trashPath, originalPath: node.filePath });
      } catch (e) {
        console.error("[SessionStore] move to trash failed:", e);
      }
    }
    if (items.length === 0) return { tree, undoToken: null };

    const label = valid.length === 1 ? `删除「${valid[0].name}」` : `删除 ${valid.length} 项`;
    this.undoHistory.push({ token, label, items });
    if (this.undoHistory.length > 20) this.undoHistory.shift();

    let next = tree;
    for (const node of valid) next = this._removeFromTree(next, node.id);
    this._syncOrder();
    return { tree: this.sortTree(next), undoToken: token };
  }

  private _topLevelNodes(nodes: TreeNode[]): TreeNode[] {
    const folders = nodes.filter((n) => n.kind === "folder");
    return nodes.filter((n) => !folders.some((f) => f !== n && n.filePath.startsWith(f.filePath + sep)));
  }

  get undoLabel(): string | null {
    return this.undoHistory.length ? this.undoHistory[this.undoHistory.length - 1].label : null;
  }

  /** 撤销最近一次删除，返回是否成功 */
  undoLastDelete(): boolean {
    const entry = this.undoHistory.pop();
    if (!entry) return false;
    // 路径短的先恢复，保证父目录先于子项
    const sorted = [...entry.items].sort((a, b) => a.originalPath.length - b.originalPath.length);
    let ok = true;
    for (const item of sorted) {
      try {
        mkdirSync(dirname(item.originalPath), { recursive: true });
        movePath(item.trashPath, item.originalPath);
      } catch (e) {
        console.error("[SessionStore] undo delete failed:", e);
        ok = false;
      }
    }
    try { rmSync(join(TRASH_DIR, entry.token), { recursive: true, force: true }); } catch {}
    return ok;
  }

  /** 复制节点到目标目录（同目录自动加「副本」）；复制会话会生成全新 id */
  copyNode(node: TreeNode, targetId: string | null, tree: TreeNode[]): { node: TreeNode | null; tree: TreeNode[] } {
    const target = targetId ? this.findNode(tree, targetId) : null;
    const destDir = target && target.kind === "folder" ? target.filePath : this.baseURL;
    const destPath = this._uniquePath(destDir, basename(node.filePath));

    try {
      mkdirSync(destDir, { recursive: true });
      if (node.kind === "folder") {
        cpSync(node.filePath, destPath, { recursive: true });
        this._rewriteCopiedSessions(destPath);
      } else {
        copyFileSync(node.filePath, destPath);
        if (node.kind === "session") {
          const data = this._readFile(destPath);
          if (data) {
            data.id = uuid();
            data.name = basename(destPath, extname(destPath));
            data.createdAt = new Date().toISOString();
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
    const newNode: TreeNode = {
      id: nodeId(destPath),
      name: node.kind === "folder" || node.kind === "file" ? diskName : basename(diskName, extname(diskName)),
      kind: node.kind,
      filePath: destPath,
      children: [],
      expanded: true,
      connectionType: node.connectionType,
      tcpMode: node.tcpMode,
    };
    return { node: newNode, tree };
  }

  private _uniquePath(dir: string, diskName: string): string {
    const first = join(dir, diskName);
    if (!existsSync(first)) return first;
    const ext = extname(diskName);
    const stem = ext ? diskName.slice(0, -ext.length) : diskName;
    let i = 2;
    const build = (n: number) => `${stem} 副本${n > 2 ? " " + n : ""}${ext}`;
    while (existsSync(join(dir, build(i)))) i++;
    return join(dir, build(i));
  }

  /** 目录复制后，递归重写其中所有会话文件的 id / name，避免与源会话冲突 */
  private _rewriteCopiedSessions(dir: string): void {
    let entries: string[];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      const p = join(dir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { this._rewriteCopiedSessions(p); continue; }
      if (!name.endsWith(".json")) continue;
      const data = this._readFile(p);
      if (!data) continue;
      data.id = uuid();
      data.name = basename(name, ".json");
      data.createdAt = new Date().toISOString();
      data.updatedAt = data.createdAt;
      this._writeFile(p, data);
    }
  }

  // ---- 重命名 ----

  renameNode(node: TreeNode, newName: string, tree: TreeNode[]): TreeNode[] {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error("名称不能为空");

    const parentDir = dirname(node.filePath);
    let newPath: string;
    if (node.kind === "folder") {
      newPath = join(parentDir, trimmed);
    } else {
      const ext = extname(node.filePath);
      newPath = join(parentDir, ext ? `${trimmed}${ext}` : trimmed);
    }

    if (newPath === node.filePath) return tree;
    // renameSync 在目标已存在时会静默覆盖，必须先拦下，避免丢掉另一个会话/目录
    if (existsSync(newPath)) throw new Error(`名称「${trimmed}」已被占用，请换一个名称`);

    // 失败一律冒泡到 RPC 层，避免前端把失败误当成「无效果」
    movePath(node.filePath, newPath);

    // 更新 JSON 中的 name
    if (node.kind === "session") {
      const data = this._readFile(newPath);
      if (data) {
        data.name = trimmed;
        data.updatedAt = new Date().toISOString();
        this._writeFile(newPath, data);
      }
    }

    // 更新子节点的路径
    if (node.kind === "folder") {
      this._updateChildPaths(node, node.filePath, newPath);
    }

    node.name = trimmed;
    node.filePath = newPath;
    this._syncOrder();
    return this.sortTree(tree);
  }

  // ---- 移动(拖拽) ----

  moveNode(node: TreeNode, targetId: string | null, tree: TreeNode[]): TreeNode[] {
    const target = targetId ? this.findNode(tree, targetId) : null;
    if (target && target.kind !== "folder") return tree;
    if (target && target.id === node.id) return tree;
    if (target && node.kind === "folder" && this._containsNode(node, target.id)) return tree;

    const destDir = target?.filePath ?? this.baseURL;
    const destPath = join(destDir, basename(node.filePath));

    try { movePath(node.filePath, destPath); } catch (e) {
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

  readFileContent(filePath: string): string {
    try {
      return readFileSync(filePath, "utf-8");
    } catch {
      return "";
    }
  }

  writeFileContent(filePath: string, content: string): void {
    try {
      writeFileSync(filePath, content, "utf-8");
    } catch (e) {
      console.error("[SessionStore] write file failed:", e);
    }
  }

  // ---- 内部方法 ----

  private _captureConfig(config: AppConfigData): SessionConfigSnapshot {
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
      autoConnect: config.autoConnect,
    };
  }

  private _loadTemplate(config: AppConfigData): { config: SessionConfigSnapshot; presetGroups: PresetGroup[]; entries: LogEntry[] } {
    const defaults = {
      version: "2.0",
      config: this._captureConfig(config),
      presetGroups: createDefaultPresetGroups(),
      entries: [],
    };

    this.ensureDir();
    if (!existsSync(TEMPLATE_FILE)) {
      try {
        writeFileSync(TEMPLATE_FILE, JSON.stringify(defaults, null, 2), "utf-8");
      } catch (e) {
        console.error("[SessionStore] template save failed:", e);
      }
      return defaults;
    }

    try {
      const raw = readFileSync(TEMPLATE_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      return {
        config: { ...defaults.config, ...(parsed.config ?? {}) },
        presetGroups: Array.isArray(parsed.presetGroups) ? parsed.presetGroups : defaults.presetGroups,
        entries: Array.isArray(parsed.entries) ? parsed.entries : defaults.entries,
      };
    } catch (e) {
      console.error("[SessionStore] template load failed:", e);
      return defaults;
    }
  }

  private _readFile(path: string): SessionData | null {
    try {
      const raw = readFileSync(path, "utf-8");
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  private _writeFile(path: string, data: SessionData): void {
    try {
      writeFileSync(path, JSON.stringify(data, null, 2), "utf-8");
    } catch (e) {
      console.error("[SessionStore] write failed:", e);
    }
  }

  private _parseFile(path: string): SessionData | null {
    try {
      const raw = readFileSync(path, "utf-8");
      const data = JSON.parse(raw);
      // 验证是否为有效的会话文件
      if (data && data.version && data.id && data.config) {
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }

  private _removeFromTree(tree: TreeNode[], id: string): TreeNode[] {
    return tree.filter((n) => {
      if (n.id === id) return false;
      n.children = this._removeFromTree(n.children, id);
      return true;
    });
  }

  private _updateChildPaths(node: TreeNode, oldParent: string, newParent: string): void {
    for (const child of node.children) {
      const relative = child.filePath.slice(oldParent.length);
      child.filePath = newParent + relative;
      if (child.kind === "folder") {
        this._updateChildPaths(child, oldParent, newParent);
      }
    }
  }

  private _containsNode(node: TreeNode, id: string): boolean {
    for (const child of node.children) {
      if (child.id === id || this._containsNode(child, id)) return true;
    }
    return false;
  }
}
