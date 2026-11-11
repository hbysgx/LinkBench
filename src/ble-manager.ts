/**
 * 蓝牙 BLE 管理 - 基于 noble (动态导入, macOS 走原生 CoreBluetooth)
 *
 * 串口透传默认使用 Nordic UART Service (NUS)，也支持在连接时自定义 UUID：
 *   service: 6e400001-b5a3-f393-e0e9-e50e24dcca9e
 *   write:   6e400002-b5a3-f393-e0e9-e50e24dcca9e  (上位机 → 设备)
 *   notify:  6e400003-b5a3-f393-e0e9-e50e24dcca9e  (设备 → 上位机)
 */

import { EventEmitter } from "events";
import { compilePayload } from "./serial-port";

// ---- 类型定义 ----

export interface BleDevice {
  id: string;            // noble peripheral id
  name: string;
  address?: string;
  rssi?: number;
  connectable?: boolean;
}

export interface BleUuids {
  service: string;
  write: string;
  notify: string;
}

export const NUS_DEFAULTS: BleUuids = {
  service: "6e400001-b5a3-f393-e0e9-e50e24dcca9e",
  write: "6e400002b5a3f393e0e9e50e24dcca9e",
  notify: "6e400003b5a3f393e0e9e50e24dcca9e",
};

export function normalizeUuid(u: string): string {
  return String(u || "").replace(/-/g, "").toLowerCase();
}

export interface BleCharInfo {
  uuid: string;
  properties: string[];
}

export interface BleServiceInfo {
  uuid: string;
  characteristics: BleCharInfo[];
}

export interface BleDiscovery {
  services: BleServiceInfo[];
  write: BleCharInfo | null;
  notify: BleCharInfo | null;
  chunkSize: number;
}

/**
 * 常见 BLE↔UART 透传通道的特征优先级（与 mac 原生客户端 BLELightClient 的
 * preferredWriteUUIDs 对齐）：6E400002 (NUS) / FFE1 / FFF2 / FFF9 / EC01。
 *
 * 设备往往同时暴露多个可写特征（厂商配置 / OTA 通道也会带 write 属性），
 * 只按「第一个可写特征」回退就会写到配置通道上——写入 API 返回成功，
 * 但数据被模块丢弃，表现为「连接正常、发送无反应」。
 */
const WRITE_PREF = ["6e400002", "ffe1", "fff2", "fff9", "ec01", "ff01", "ff02"];
const NOTIFY_PREF = ["6e400003", "ffe1", "fff1", "ffe4", "ec02", "ff01", "ff02"];

function hasWriteProp(props: string[]): boolean {
  return props.includes("write") || props.includes("writeWithoutResponse");
}

function hasNotifyProp(props: string[]): boolean {
  return props.includes("notify") || props.includes("indicate");
}

function prefRank(uuid: string, list: string[]): number {
  for (let i = 0; i < list.length; i++) if (uuid.includes(list[i])) return i;
  return -1;
}

/** 用户输入支持完整 128 位、带连字符形式，也支持 16 位短 UUID（如 fff2） */
function uuidMatches(uuid: string, want: string): boolean {
  const w = normalizeUuid(want);
  if (!w) return false;
  return uuid === w || (w.length >= 4 && uuid.includes(w));
}

function formatServices(services: BleServiceInfo[]): string {
  if (!services.length) return "  （设备未暴露任何服务）";
  const lines: string[] = [];
  for (const s of services.slice(0, 8)) {
    lines.push(`  服务 ${s.uuid}`);
    for (const c of s.characteristics.slice(0, 12)) {
      lines.push(`    ${c.uuid}  [${c.properties.join("/") || "无属性"}]`);
    }
    if (s.characteristics.length > 12) lines.push(`    …共 ${s.characteristics.length} 个特征`);
  }
  if (services.length > 8) lines.push(`  …共 ${services.length} 个服务`);
  return lines.join("\n");
}

interface CharPick {
  char: any;
  uuid: string;
  serviceUuid: string;
  properties: string[];
}

/**
 * 选择写入 / 通知特征。
 *
 * 顺序（三段都是「越靠前越可信」）：
 *   写入：用户指定 → 已知透传 UUID 优先级 → 同服务内存在独立 notify 特征 → 第一个可写特征
 *   通知：用户指定 → 与写入特征同服务的另一个 notify 特征 → 已知通知 UUID 优先级 → 第一个通知特征
 *          → 写入特征自身支持 notify（单特征双向通道）
 */
function selectChars(
  services: BleServiceInfo[],
  characteristics: any[],
  desired: { service?: string; write?: string; notify?: string },
): { write: CharPick; notify: CharPick | null } {
  const list: CharPick[] = (characteristics || []).map((c: any) => ({
    char: c,
    uuid: normalizeUuid(c.uuid),
    serviceUuid: normalizeUuid(c._serviceUuid || c.serviceUuid || ""),
    properties: [...((c.properties as string[]) || [])],
  }));

  if (!list.length) throw new Error("设备未暴露任何服务/特征，无法建立收发通道");

  // 填了 Service 就只在该服务内选择
  let pool = list;
  if (desired.service) {
    const scoped = list.filter((x) => uuidMatches(x.serviceUuid, desired.service!));
    if (!scoped.length) {
      throw new Error(`未找到服务 ${desired.service}。\n设备实际暴露的服务/特征：\n${formatServices(services)}`);
    }
    pool = scoped;
  }

  const writable = pool.filter((x) => hasWriteProp(x.properties));
  const notifiable = pool.filter((x) => hasNotifyProp(x.properties));

  // ---- 写入特征 ----
  let write: CharPick | null = null;
  if (desired.write) {
    const hit = pool.find((x) => uuidMatches(x.uuid, desired.write!));
    if (!hit) throw new Error(`未找到写入特征 ${desired.write}。\n设备实际暴露的服务/特征：\n${formatServices(services)}`);
    if (!hasWriteProp(hit.properties)) {
      throw new Error(`特征 ${hit.uuid} 不支持写入（属性：${hit.properties.join("/") || "无"}）`);
    }
    write = hit;
  } else {
    let bestRank = Infinity;
    for (const x of writable) {
      const r = prefRank(x.uuid, WRITE_PREF);
      if (r >= 0 && r < bestRank) { bestRank = r; write = x; }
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
    throw new Error(`设备没有可写入的特征。\n设备实际暴露的服务/特征：\n${formatServices(services)}\n请在设置中手动指定写入特征`);
  }

  // ---- 通知特征 ----
  let notify: CharPick | null = null;
  if (desired.notify) {
    const hit = pool.find((x) => uuidMatches(x.uuid, desired.notify!));
    if (!hit) throw new Error(`未找到通知特征 ${desired.notify}。\n设备实际暴露的服务/特征：\n${formatServices(services)}`);
    if (!hasNotifyProp(hit.properties)) {
      throw new Error(`特征 ${hit.uuid} 不支持通知（属性：${hit.properties.join("/") || "无"}）`);
    }
    notify = hit;
  } else {
    notify = notifiable.find((x) => x.serviceUuid === write!.serviceUuid && x.uuid !== write!.uuid) || null;
    if (!notify) {
      let bestRank = Infinity;
      for (const x of notifiable) {
        const r = prefRank(x.uuid, NOTIFY_PREF);
        if (r >= 0 && r < bestRank) { bestRank = r; notify = x; }
      }
    }
    if (!notify) notify = notifiable[0] || null;
    if (!notify && hasNotifyProp(write.properties)) notify = write;
  }

  return { write, notify };
}

// ---- 模块加载 (动态导入, 失败时优雅降级) ----

let nobleModule: any = null;
let nobleAvailable = false;
let nobleReason = "";

async function getNoble(): Promise<any> {
  if (nobleModule) return nobleModule;
  if (!nobleAvailable && nobleReason) return null; // 已尝试过且失败

  // macOS 14+：宿主进程若未声明 NSBluetoothAlwaysUsageDescription，
  // 加载 CoreBluetooth 会被 TCC 直接 SIGABRT（原生 abort，try/catch 拦不住）。
  // 提供开关让串口 / TCP 在无蓝牙权限的环境下仍可正常使用。
  if (process.env.SERIAL_TOOL_NO_BLE === "1") {
    nobleReason = "BLE 已通过 SERIAL_TOOL_NO_BLE=1 禁用";
    console.log("[ble] " + nobleReason);
    return null;
  }

  try {
    const mod = await import("@stoprocent/noble");
    nobleModule = mod.default ?? mod;
    nobleAvailable = true;
    console.log("[ble] noble 模块加载成功 (state:", nobleModule.state + ")");
    return nobleModule;
  } catch (e: any) {
    nobleReason = "noble 模块加载失败: " + (e.message || e);
    console.warn("[ble]", nobleReason);
    return null;
  }
}

export function isBleAvailable(): boolean {
  return nobleAvailable;
}

export function getBleStatus(): { available: boolean; reason: string; state: string } {
  return { available: nobleAvailable, reason: nobleReason, state: nobleModule?.state ?? "unknown" };
}

// ---- BLE 管理器 ----

export class BleManager extends EventEmitter {
  private peripheral: any = null;
  private writeChar: any = null;
  private notifyChar: any = null;
  private _isOpen = false;
  private _currentDevice: BleDevice | null = null;
  private _uuids: BleUuids = { ...NUS_DEFAULTS };
  private _lastError: string | null = null;
  private _services: BleServiceInfo[] = [];
  private _writeInfo: BleCharInfo | null = null;
  private _notifyInfo: BleCharInfo | null = null;
  private _chunkSize = 20;

  private scanning = false;
  private discovered = new Map<string, BleDevice>();
  private knownPeripherals = new Map<string, any>();
  private onDiscover: ((p: any) => void) | null = null;
  private onNotify: ((data: any) => void) | null = null;
  private onDisconnect: (() => void) | null = null;

  get isOpen() { return this._isOpen; }
  get isScanning() { return this.scanning; }
  get currentDevice() { return this._currentDevice; }
  get currentUuids() { return this._uuids; }
  get lastError() { return this._lastError; }

  /** 开始扫描，每发现一个设备回调一次 */
  async startScan(onDevice: (d: BleDevice) => void): Promise<void> {
    const noble = await getNoble();
    if (!noble) throw new Error(nobleReason || "BLE 模块不可用，请在 Node.js 环境下运行");
    if (this.scanning) return;
    if (this._isOpen) throw new Error("蓝牙已连接，无法同时搜索");

    // 等待蓝牙适配器就绪 (最多 3 秒)
    if (noble.state !== "poweredOn") {
      const state = await new Promise<string>((resolve) => {
        const onState = (s: string) => {
          if (s === "poweredOn" || s === "unauthorized" || s === "unsupported" || s === "poweredOff") {
            clearTimeout(timer);
            noble.removeListener("stateChange", onState);
            resolve(s);
          }
        };
        const timer = setTimeout(() => { noble.removeListener("stateChange", onState); resolve(noble.state); }, 3000);
        noble.on("stateChange", onState);
      });
      if (state !== "poweredOn") {
        const reason = state === "unauthorized"
          ? "蓝牙未授权：请在 系统设置 → 隐私与安全性 → 蓝牙 中允许终端访问"
          : state === "unsupported"
            ? "本机不支持蓝牙或 noble 无法访问蓝牙适配器"
            : state === "poweredOff"
              ? "蓝牙已关闭，请开启蓝牙后重试"
              : `蓝牙未就绪 (状态: ${state})，请确认蓝牙已开启`;
        throw new Error(reason);
      }
    }

    this.discovered.clear();
    this.onDiscover = (p: any) => {
      const d: BleDevice = {
        id: p.id,
        name: p.advertisement?.localName || p.name || "(未命名设备)",
        address: p.address,
        rssi: p.rssi,
        connectable: p.connectable !== false,
      };
      // 同 id 设备更新 RSSI 即可
      this.discovered.set(d.id, d);
      this.knownPeripherals.set(d.id, p);
      onDevice(d);
    };
    noble.on("discover", this.onDiscover);
    await noble.startScanningAsync([], true);
    this.scanning = true;
  }

  /** 停止扫描并返回已发现的设备列表 */
  async stopScan(): Promise<BleDevice[]> {
    if (this.scanning) {
      const noble = await getNoble();
      if (noble) {
        if (this.onDiscover) noble.removeListener("discover", this.onDiscover);
        try { await noble.stopScanningAsync(); } catch { }
      }
      this.scanning = false;
      this.onDiscover = null;
    }
    return this.getDiscovered();
  }

  getDiscovered(): BleDevice[] {
    return [...this.discovered.values()];
  }

  /** 连接设备：连接 → 发现服务/特征 → 订阅 notify 特征 */
  async connect(device: BleDevice, uuids?: Partial<BleUuids>): Promise<void> {
    const noble = await getNoble();
    if (!noble) throw new Error(nobleReason || "BLE 模块不可用，请在 Node.js 环境下运行");
    if (this._isOpen) throw new Error("已有蓝牙设备处于连接状态，请先断开");
    this._lastError = null;
    if (uuids?.service || uuids?.write || uuids?.notify) {
      this._uuids = {
        service: normalizeUuid(uuids.service || NUS_DEFAULTS.service),
        write: normalizeUuid(uuids.write || NUS_DEFAULTS.write),
        notify: normalizeUuid(uuids.notify || NUS_DEFAULTS.notify),
      };
    } else {
      this._uuids = { ...NUS_DEFAULTS };
    }

    const p = this.knownPeripherals.get(device.id);
    if (!p) throw new Error("设备不在缓存中，请重新搜索后再连接");

    if (this.scanning) await this.stopScan();

    try {
      await p.connectAsync();
      this.peripheral = p;

      const { services, characteristics } = await p.discoverAllServicesAndCharacteristicsAsync();

      // 记录完整服务/特征树：用于诊断展示与特征选择
      this._services = ((services as any[]) || []).map((s: any) => ({
        uuid: normalizeUuid(s.uuid),
        characteristics: ((s.characteristics as any[]) || []).map((c: any) => ({
          uuid: normalizeUuid(c.uuid),
          properties: [...((c.properties as string[]) || [])],
        })),
      }));
      const mtu = Number(p.mtu);
      this._chunkSize = mtu > 0 ? Math.max(20, Math.min(180, mtu - 3)) : 20;

      const { write, notify } = selectChars(this._services, characteristics as any[], {
        service: uuids?.service,
        write: uuids?.write,
        notify: uuids?.notify,
      });

      this.writeChar = write.char;
      this.notifyChar = notify ? notify.char : null;
      this._writeInfo = { uuid: write.uuid, properties: write.properties };
      this._notifyInfo = notify ? { uuid: notify.uuid, properties: notify.properties } : null;
      this._uuids = {
        service: write.serviceUuid,
        write: write.uuid,
        notify: notify ? notify.uuid : "",
      };

      console.log(
        `[ble] 收发通道就绪 → 服务 ${write.serviceUuid || "?"}` +
        ` | 写入 ${write.uuid} [${write.properties.join("/") || "无属性"}]` +
        ` | 通知 ${notify ? `${notify.uuid} [${notify.properties.join("/") || "无属性"}]` : "无"}`
      );

      // 订阅数据通知 (notify / indicate)
      if (this.notifyChar) {
        this.onNotify = (data: Buffer) => {
          this.emit("data", { direction: "RX" as const, data: Array.from(data), timestamp: new Date().toISOString() });
        };
        this.notifyChar.on("data", this.onNotify);
        await this.notifyChar.subscribeAsync();
      } else {
        console.warn("[ble] 设备没有通知特征：只能发送，收不到设备回传数据");
      }

      this.onDisconnect = () => this.handleDisconnect();
      p.on("disconnect", this.onDisconnect);

      this._isOpen = true;
      this._currentDevice = device;
      this.emit("open", device);
    } catch (err: any) {
      // 连接中途失败，清理
      try { if (p?.disconnectAsync) await p.disconnectAsync(); } catch { }
      this.handleDisconnect();
      throw new Error(err.message || String(err));
    }
  }

  /** 断开连接 */
  async disconnect(): Promise<void> {
    if (this.peripheral) {
      try { await this.peripheral.disconnectAsync(); } catch { }
    }
    this.handleDisconnect();
  }

  private handleDisconnect(): void {
    if (this.notifyChar && this.onNotify) {
      try { this.notifyChar.removeListener("data", this.onNotify); } catch { }
    }
    if (this.peripheral && this.onDisconnect) {
      try { this.peripheral.removeListener("disconnect", this.onDisconnect); } catch { }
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
  getDiscovery(): BleDiscovery {
    return {
      services: this._services,
      write: this._writeInfo,
      notify: this._notifyInfo,
      chunkSize: this._chunkSize,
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
  async send(data: number[]): Promise<boolean> {
    if (!this._isOpen || !this.writeChar) { this._lastError = "蓝牙未连接"; return false; }
    if (!data.length) return true;

    const props: string[] = this.writeChar.properties || [];
    const withResponse = props.includes("write");
    const chunkSize = Math.max(20, this._chunkSize);

    try {
      for (let i = 0; i < data.length; i += chunkSize) {
        const slice = Buffer.from(data.slice(i, i + chunkSize));
        await this.writeChar.writeAsync(slice, !withResponse);
        if (i + chunkSize < data.length) await new Promise((r) => setTimeout(r, 15));
      }
      return true;
    } catch (e: any) {
      this._lastError = `蓝牙写入失败: ${e.message || e}`;
      return false;
    }
  }

  /** 编译预设指令为字节数组（与串口共用同一实现） */
  compilePayload(payload: string, mode: "ascii" | "hex"): number[] | null {
    return compilePayload(payload, mode);
  }
}
