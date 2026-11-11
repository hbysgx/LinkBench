/**
 * TCP 传输层管理 - 基于 Node.js 内置 net 模块（无需额外依赖）
 *
 * 两种模式：
 *   client : 主动连接远端 TCP 设备 / 串口服务器 (host:port)，支持断线自动重连
 *   server : 监听本地端口，等待设备接入，可同时接受多个客户端，发送时广播
 *
 * 对外接口与 SerialPortManager / BleManager 保持一致：
 *   isOpen / currentDevice / lastError / open() / close() / send()
 *   events: data / error / close / open / status
 */

import { EventEmitter } from "events";
import net, { type Socket, type Server, type AddressInfo } from "net";

// ---- 类型定义 ----

export type TcpMode = "client" | "server";

export interface TcpConfig {
  mode: TcpMode;
  host: string;
  port: number;
  reconnect: boolean;
  reconnectInterval: number;
}

export interface TcpDevice {
  /** 前端 conn-device 显示用 */
  name: string;
  path: string;
  mode: TcpMode;
  host: string;
  port: number;
  remoteAddress?: string;
  remotePort?: number;
  clientCount?: number;
}

export interface TcpStatus {
  mode: TcpMode;
  host: string;
  port: number;
  listening: boolean;
  connected: boolean;
  clientCount: number;
  reconnecting: boolean;
  reconnectAttempts: number;
  localAddress: string | null;
  localPort: number | null;
  remoteAddress: string | null;
  remotePort: number | null;
}

export const TCP_DEFAULTS = {
  clientHost: "127.0.0.1",
  clientPort: 8080,
  bindHost: "0.0.0.0",
  listenPort: 8888,
  reconnect: true,
  reconnectInterval: 3000,
};

/** 归一化并校验前端传来的 TCP 配置 */
export function normalizeTcpConfig(input: Partial<TcpConfig> | undefined): TcpConfig {
  const mode: TcpMode = input?.mode === "server" ? "server" : "client";
  const port = Number(input?.port);
  const interval = Number(input?.reconnectInterval);
  const host = String(input?.host ?? "").trim();
  if (!host) throw new Error(mode === "server" ? "请填写监听地址" : "请填写主机地址");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("端口必须是 1~65535 之间的整数");
  if (interval < 200 || interval > 600000) throw new Error("重连间隔必须在 200~600000 ms 之间");
  return {
    mode,
    host,
    port,
    reconnect: input?.reconnect !== false,
    reconnectInterval: Number.isFinite(interval) ? Math.round(interval) : TCP_DEFAULTS.reconnectInterval,
  };
}

// ---- TCP 管理器 ----

export class TcpManager extends EventEmitter {
  private socket: Socket | null = null;      // client 模式：与远端设备的连接
  private server: Server | null = null;      // server 模式：本地监听器
  private clients = new Set<Socket>();       // server 模式：已接入的客户端
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private _isOpen = false;
  private _listening = false;
  private _currentDevice: TcpDevice | null = null;
  private _config: TcpConfig = {
    mode: "client",
    host: TCP_DEFAULTS.clientHost,
    port: TCP_DEFAULTS.clientPort,
    reconnect: TCP_DEFAULTS.reconnect,
    reconnectInterval: TCP_DEFAULTS.reconnectInterval,
  };
  private _lastError: string | null = null;
  private _intentionalClose = false;
  private _reconnecting = false;
  private _reconnectAttempts = 0;

  get isOpen() { return this._isOpen; }
  get currentDevice() { return this._currentDevice; }
  get currentConfig() { return this._config; }
  get lastError() { return this._lastError; }

  getStatus(): TcpStatus {
    const addr = this.server?.address() as AddressInfo | null;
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
      remotePort: this.socket?.remotePort ?? null,
    };
  }

  private emitStatus(): void {
    this.emit("status", this.getStatus());
  }

  private emitData(data: Buffer): void {
    this.emit("data", {
      direction: "RX" as const,
      data: Array.from(data),
      timestamp: new Date().toISOString(),
    });
  }

  /** 建立 TCP 连接（client 连接远端 / server 开始监听） */
  async open(input: Partial<TcpConfig>): Promise<void> {
    if (this._isOpen || this._listening || this.server || this.socket) {
      throw new Error("TCP 已连接，请先断开");
    }
    // 允许在"等待重连"期间用新的地址/端口重新发起连接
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

  private connectClient(cfg: TcpConfig): Promise<void> {
    return new Promise((resolve, reject) => {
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
          remotePort: socket.remotePort,
        };
        socket.on("data", (data: Buffer) => this.emitData(data));
        socket.on("error", (err: Error) => {
          this._lastError = `TCP 连接错误: ${err.message}`;
          this.emit("error", this._lastError);
        });
        socket.on("close", () => this.handleClientClose());
        this.emit("open", this._currentDevice);
        this.emitStatus();
        resolve();
      };

      const onConnectError = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanupConnect();
        // destroy 期间仍可能再触发 error，保留空监听避免未处理异常导致进程退出
        socket.on("error", () => { });
        socket.destroy();
        const message = `连接 ${cfg.host}:${cfg.port} 失败: ${err.message}`;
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
  private handleClientClose(): void {
    const wasOpen = this._isOpen;
    if (this.socket) {
      this.socket.removeAllListeners("data");
      this.socket.removeAllListeners("close");
      this.socket.removeAllListeners("error");
      this.socket.on("error", () => { });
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

  private scheduleReconnect(): void {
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
        // connectClient 已发出 error 事件，继续下一轮重试
        this.scheduleReconnect();
      }
    }, this._config.reconnectInterval);
  }

  // ---- Server 模式 ----

  private startServer(cfg: TcpConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        this.clients.add(socket);
        socket.setNoDelay(true);
        const peer = `${socket.remoteAddress ?? "unknown"}:${socket.remotePort ?? 0}`;
        socket.on("data", (data: Buffer) => this.emitData(data));
        socket.on("error", (err: Error) => {
          this._lastError = `TCP 客户端 ${peer} 错误: ${err.message}`;
          this.emit("error", this._lastError);
        });
        socket.on("close", () => {
          this.clients.delete(socket);
          this.emitStatus();
        });
        this.emitStatus();
      });

      let listening = false;
      const onListenError = (err: Error) => {
        const message = `TCP 监听 ${cfg.host}:${cfg.port} 失败: ${err.message}`;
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
        // 监听期间持续监听 error（如后续异常），但不影响已建立状态
        server.on("error", (err: Error) => {
          this._lastError = `TCP 服务端错误: ${err.message}`;
          this.emit("error", this._lastError);
        });
        this.server = server;
        this._listening = true;
        this._isOpen = true;
        this._lastError = null;
        const addr = server.address() as AddressInfo | null;
        this._currentDevice = {
          name: `TCP Server ${cfg.host}:${addr?.port ?? cfg.port}`,
          path: `${cfg.host}:${addr?.port ?? cfg.port}`,
          mode: "server",
          host: cfg.host,
          port: addr?.port ?? cfg.port,
          clientCount: 0,
        };
        this.emit("open", this._currentDevice);
        this.emitStatus();
        resolve();
      });
    });
  }

  // ---- 关闭 ----

  async close(): Promise<void> {
    this._intentionalClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this._reconnecting = false;

    const socket = this.socket;
    const server = this.server;
    const wasOpen = this._isOpen || this._listening;

    // 先清状态，避免 socket/server 的 close 回调重复发事件或触发重连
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
      client.on("error", () => { });
      client.destroy();
    }
    this.clients.clear();
    if (socket) {
      socket.removeAllListeners("data");
      socket.removeAllListeners("close");
      socket.removeAllListeners("error");
      socket.on("error", () => { });
      socket.destroy();
    }
    if (server) {
      await new Promise<void>((resolve) => {
        try { server.close(() => resolve()); } catch { resolve(); }
      });
    }

    if (wasOpen) this.emit("close");
    this.emitStatus();
  }

  // ---- 发送 ----

  async send(data: number[]): Promise<boolean> {
    const buf = Buffer.from(data);
    if (this._config.mode === "server") {
      if (!this._listening || this.clients.size === 0) {
        this._lastError = "TCP 服务端暂无客户端连接";
        return false;
      }
      let ok = false;
      for (const client of this.clients) {
        if (client.destroyed) { this.clients.delete(client); continue; }
        try {
          client.write(buf);
          ok = true;
        } catch (e: any) {
          this._lastError = `TCP 发送失败: ${e.message || e}`;
          this.emit("error", this._lastError);
        }
      }
      return ok;
    }

    const socket = this.socket;
    if (!this._isOpen || !socket || socket.destroyed) {
      this._lastError = "TCP 未连接";
      return false;
    }
    return new Promise((resolve) => {
      socket.write(buf, (err?: Error | null) => {
        if (err) {
          this._lastError = `TCP 发送失败: ${err.message}`;
          this.emit("error", this._lastError);
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });
  }

  /** 与串口 / BLE 保持一致的编译接口（便于统一调用） */
  compilePayload(payload: string, mode: "ascii" | "hex"): number[] | null {
    if (mode === "ascii") return Array.from(new TextEncoder().encode(payload));
    const bytes: number[] = [];
    for (const tok of payload.split(/[\s,\n\t]+/).filter(Boolean)) {
      const b = parseInt(tok, 16);
      if (isNaN(b) || b < 0 || b > 255) return null;
      bytes.push(b);
    }
    return bytes;
  }
}
