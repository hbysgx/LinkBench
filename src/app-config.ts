/**
 * 应用配置管理
 * 持久化到 ~/.serial_tool/config.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { SerialConfig, BaudRate, DataBits, StopBits, Parity, FlowControl, LineEnding } from "./serial-port";
import type { TcpMode, TcpConfig } from "./tcp-manager";

export type ConnectionType = "serial" | "ble" | "tcp";

export interface AppConfigData {
  // 串口参数
  baudRate: BaudRate;
  dataBits: DataBits;
  stopBits: StopBits;
  parity: Parity;
  flowControl: FlowControl;
  lastDevicePath: string | null;

  // 蓝牙 BLE
  connectionType: ConnectionType;
  lastBleDevice: { id: string; name: string } | null;
  bleServiceUuid: string;
  bleWriteUuid: string;
  bleNotifyUuid: string;

  // TCP/IP
  tcpMode: TcpMode;
  tcpHost: string;              // client: 远端主机
  tcpPort: number;              // client: 远端端口
  tcpBindHost: string;          // server: 监听地址
  tcpListenPort: number;        // server: 监听端口
  tcpReconnect: boolean;        // client: 断线自动重连
  tcpReconnectInterval: number; // client: 重连间隔 ms

  // 视图设置
  presetPanelVisible: boolean;
  sessionPanelVisible: boolean;
  receiveDisplayMode: "text" | "hex";
  receiveShowMixed: boolean;
  receiveShowTimestamp: boolean;
  receiveAutoScroll: boolean;
  sendMode: "ascii" | "hex";
  sendAppendCRLF: boolean;
  localEcho: boolean;
  sendInputText: string;

  // 行为
  autoConnect: boolean;
}

const DEFAULT_CONFIG: AppConfigData = {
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
  tcpReconnectInterval: 3000,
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
  autoConnect: false,
};

/**
 * 数据目录：默认 ~/.serial_tool；可用 SERIAL_TOOL_DATA_DIR 指向别处
 * （自动化测试必须指向临时目录，避免把测试会话 / 测试参数写进用户真实数据）
 */
const CONFIG_DIR = process.env.SERIAL_TOOL_DATA_DIR || join(homedir(), ".serial_tool");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

export class AppConfig {
  data: AppConfigData;

  constructor() {
    this.data = { ...DEFAULT_CONFIG };
    this.load();
  }

  private load(): void {
    try {
      if (existsSync(CONFIG_FILE)) {
        const raw = readFileSync(CONFIG_FILE, "utf-8");
        const saved = JSON.parse(raw);
        this.data = { ...DEFAULT_CONFIG, ...saved };
      }
    } catch {
      // 使用默认值
    }
    this.ensureDir();
  }

  save(): void {
    this.ensureDir();
    try {
      writeFileSync(CONFIG_FILE, JSON.stringify(this.data, null, 2), "utf-8");
    } catch (e) {
      console.error("[AppConfig] save failed:", e);
    }
  }

  private ensureDir(): void {
    if (!existsSync(CONFIG_DIR)) {
      mkdirSync(CONFIG_DIR, { recursive: true });
    }
  }

  /** 转换为 SerialConfig */
  toSerialConfig(): SerialConfig {
    return {
      baudRate: this.data.baudRate,
      dataBits: this.data.dataBits,
      stopBits: this.data.stopBits,
      parity: this.data.parity,
      flowControl: this.data.flowControl,
      lineEnding: this.data.sendAppendCRLF ? "crlf" : "none",
      localEcho: this.data.localEcho,
      showTimestamp: this.data.receiveShowTimestamp,
    };
  }

  /** 从 SerialConfig 更新 */
  updateFromSerialConfig(cfg: SerialConfig): void {
    this.data.baudRate = cfg.baudRate;
    this.data.dataBits = cfg.dataBits;
    this.data.stopBits = cfg.stopBits;
    this.data.parity = cfg.parity;
    this.data.flowControl = cfg.flowControl;
  }

  /** 根据当前模式生成 TCP 连接配置 */
  toTcpConfig(): TcpConfig {
    const server = this.data.tcpMode === "server";
    return {
      mode: this.data.tcpMode,
      host: server ? this.data.tcpBindHost : this.data.tcpHost,
      port: server ? this.data.tcpListenPort : this.data.tcpPort,
      reconnect: this.data.tcpReconnect,
      reconnectInterval: this.data.tcpReconnectInterval,
    };
  }

  /** 重置为默认值 */
  resetAll(): void {
    this.data = { ...DEFAULT_CONFIG };
    this.save();
  }

  /** 获取存储目录路径 */
  get configDir(): string {
    return CONFIG_DIR;
  }

  /** 获取会话存储目录 */
  get sessionsDir(): string {
    return join(CONFIG_DIR, "sessions");
  }
}
