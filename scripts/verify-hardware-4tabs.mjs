/**
 * 4-tab 真实硬件端到端测试（真实串口 / 真实 BLE / 真实 TCP C-S）+ 逐步截图
 *
 * 前置：服务必须由「系统终端」启动（macOS TCC 蓝牙权限归因），且已加载 tabs 新代码。
 *   cd /Users/guoxin/Documents/workspace/serial_tool
 *   node --import tsx src/index.ts          # 默认 8765
 * 运行：node scripts/verify-hardware-4tabs.mjs
 *
 * 环境变量：
 *   HW_URL       服务地址，默认 http://127.0.0.1:8765
 *   HW_WS        可选，默认同主机 /ws
 *   HW_SERIAL    串口路径关键字，默认 21320
 *   HW_BLE_PREFIX BLE 设备名前缀，默认 NB
 *   HW_TCP_PORT  TCP 服务端监听端口，默认 18831
 *
 * 覆盖：
 *   1) 串口 tab：真实打开 /dev/*21320，发送 text
 *   2) BLE  tab：真实扫描 + 连接 NB 开头设备，发送 text
 *   3) TCP 服务端 tab：监听端口，发送 text
 *   4) TCP 客户端 tab：连服务端，发送 text；与服务端双向收发
 *   5) 4 个 tab 全部保持连接，轮转切换验证不断开，切换后再各发一次 text
 */

import { chromium } from "playwright";
import net from "net";
import fs from "fs";
import path from "path";
import os from "os";

const URL = process.env.HW_URL || "http://127.0.0.1:8765/";
const SERIAL_KEY = process.env.HW_SERIAL || "21320";
const BLE_PREFIX = process.env.HW_BLE_PREFIX || "NB";
const TCP_PORT = Number(process.env.HW_TCP_PORT || 18831);
const OUT = process.env.HW_OUT || "/tmp/serial_hw_e2e";
const CFG_PATH = path.join(os.homedir(), ".serial_tool", "config.json");

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) {
  if (f.endsWith(".png") || f === "steps.json" || f === "report.html") fs.unlinkSync(path.join(OUT, f));
}

// 连接类 RPC 会把 lastDevicePath / connectionType 写进全局 config.json，测完恢复
let configBackup = null;
try { configBackup = fs.readFileSync(CFG_PATH, "utf8"); } catch { /* 无配置文件 */ }

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

const results = [];
let idx = 0;

async function step(slug, label, fn) {
  idx += 1;
  const shot = String(idx).padStart(2, "0") + "-" + slug + ".png";
  try {
    const detail = await fn();
    await page.waitForTimeout(280);
    await page.screenshot({ path: path.join(OUT, shot) });
    results.push({ slug, label, ok: true, shot, detail: detail === undefined ? "" : String(detail).slice(0, 180) });
  } catch (e) {
    try { await page.screenshot({ path: path.join(OUT, shot) }); } catch { /* ignore */ }
    results.push({ slug, label, ok: false, shot, error: String(e?.message || e) });
  }
}
function assert(c, m) { if (!c) throw new Error(m); }

/** 页面内 RPC（走应用自己的 rpc()，自动带 tabId） */
const call = (method, params) => page.evaluate(([m, p]) => rpc(m, p), [method, params || {}]);

const tabIds = {};
const nodeIds = [];
const stamp = Date.now();
const short = String(stamp).slice(-5);
const NAMES = {
  serial: `E2E_HW_COM_${short}`,
  ble: `E2E_HW_BLE_${short}`,
  server: `E2E_HW_SRV_${short}`,
  client: `E2E_HW_CLI_${short}`,
};

function probe(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => { s.destroy(); resolve(true); });
    s.on("error", () => resolve(false));
    s.setTimeout(1000, () => { s.destroy(); resolve(false); });
  });
}

/** 等某个 tab 进入已连接状态（serial_opened / tcp listening / connected 均算） */
async function waitConnected(tabId) {
  await page.waitForFunction((id) => {
    const t = getTab(id);
    if (!t) return false;
    return t.serialOpen === true || !!(t.tcpStatus && (t.tcpStatus.listening || t.tcpStatus.connected));
  }, tabId, { timeout: 12000 });
}

async function sendText(tabId, text) {
  const r = await call("send_data", { tabId, text, mode: "ascii", appendNewline: true, localEcho: true });
  assert(r && r.success !== false && !r.error, "发送失败: " + JSON.stringify(r));
  await page.waitForTimeout(220);
  return r;
}

async function tabHasTx(tabId, text) {
  return page.evaluate(([id, s]) => {
    const t = getTab(id);
    if (!t) return false;
    return (t.logEntries || []).some((e) => e.direction === "TX" &&
      String.fromCharCode(...(e.data || [])).includes(s));
  }, [tabId, text]);
}

async function tabHasRx(tabId, text) {
  return page.evaluate(([id, s]) => {
    const t = getTab(id);
    if (!t) return false;
    return (t.logEntries || []).some((e) => e.direction === "RX" &&
      String.fromCharCode(...(e.data || [])).includes(s));
  }, [tabId, text]);
}

/** 轮询等待设备回传指定内容（真实的端到端证据，而不是本地 TX 回声） */
async function waitRx(tabId, text, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await tabHasRx(tabId, text)) return true;
    await page.waitForTimeout(150);
  }
  return false;
}

async function rxCount(tabId) {
  return page.evaluate((id) => {
    const t = getTab(id);
    if (!t) return 0;
    return (t.logEntries || []).filter((e) => e.direction === "RX").length;
  }, tabId);
}

/** 等待 RX 条数增长：证明设备在这次发送之后确实回了数据 */
async function waitRxGrow(tabId, before, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await rxCount(tabId)) > before) return true;
    await page.waitForTimeout(150);
  }
  return false;
}

async function main() {
  await step("boot", "连接真实服务并确认 4-tab 新代码可用", async () => {
    await page.goto(URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#tab-bar", { state: "attached", timeout: 12000 });
    await page.waitForFunction(() => typeof openTab === "function" && state.tree, { timeout: 12000 });
    const ver = await call("set_active_tab", { tabId: "__e2e_probe__" });
    assert(ver && ver.success, "服务不支持 set_active_tab，请确认已重启为 tabs 新代码");
    const st = await call("list_devices");
    assert(st && st.bleStatus, "无法获取设备状态");
    const hit = (st.devices || []).filter((d) => d.path.includes(SERIAL_KEY));
    return `串口=${hit.map((d) => d.path).join(", ") || "未找到"} · BLE 由后续真实扫描验证`;
  });

  await step("create-4-sessions", "创建 4 个隔离测试会话（避免污染真实会话）", async () => {
    for (const [key, name] of Object.entries(NAMES)) {
      const r = await call("new_session", { name });
      assert(r && r.node && r.node.id, "创建会话失败: " + key);
      nodeIds.push(r.node.id);
      tabIds[key] = r.node.id;
    }
    await page.waitForFunction((ids) => ids.every((id) => !!findNode(id)), nodeIds, { timeout: 8000 });
    // 清掉启动时自动打开的那个 tab（未连接，纯前端清理，不发断连 RPC）
    await page.evaluate(() => {
      state.tabs = [];
      state.activeTabId = null;
      document.getElementById("receive-log").innerHTML = "";
      renderTabBar();
      updateWorkspaceVisibility();
    });
    return nodeIds.length + " 个会话已建";
  });

  async function openTabFor(key) {
    const node = await page.evaluate((id) => findNode(id), tabIds[key]);
    assert(node, "找不到会话节点 " + key);
    await page.evaluate((n) => openTab(n), node);
    await page.waitForFunction((id) => !!getTab(id), tabIds[key], { timeout: 8000 });
    await call("update_config", {
      tabId: tabIds[key],
      localEcho: true,
      autoConnect: false,
      connectionType: key === "serial" ? "serial" : key === "ble" ? "ble" : "tcp",
    });
  }

  // ---------- tab 1：真实串口 ----------
  await step("tab1-serial-connect", `串口 tab 连接 *${SERIAL_KEY}`, async () => {
    await openTabFor("serial");
    const devs = await call("list_devices");
    const pathHit = (devs.devices || []).find((d) => d.path.includes(SERIAL_KEY));
    assert(pathHit, "未找到名称含 " + SERIAL_KEY + " 的串口");
    const r = await call("open_port", {
      tabId: tabIds.serial,
      device: { path: pathHit.path },
      config: {
        baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none",
        flowControl: "none", lineEnding: "crlf", localEcho: true, showTimestamp: true,
      },
    });
    assert(r && r.success !== false && !r.error, "串口打开失败: " + JSON.stringify(r));
    await waitConnected(tabIds.serial);
    return pathHit.path;
  });

  await step("tab1-serial-send", "串口 tab 发送 text", async () => {
    const text = "HW_SERIAL_" + stamp;
    await sendText(tabIds.serial, text);
    assert(await tabHasTx(tabIds.serial, text), "串口 TX 日志缺失");
    // 板子每秒发 seq=N\r\n；收到即证明串口是真双向的（不同板子可能没有该心跳，仅作参考）
    const heartbeat = await waitRx(tabIds.serial, "seq=", 2500);
    return text + (heartbeat ? " · 已收到设备心跳 seq=" : " · 未收到设备心跳（仅作参考）");
  });

  // ---------- tab 2：真实 BLE ----------
  let bleDevice = null;
  await step("tab2-ble-scan", `BLE 扫描发现 ${BLE_PREFIX} 开头设备`, async () => {
    await openTabFor("ble");
    await page.evaluate(() => { state.bleScanning = true; });
    const r = await call("ble_scan_start");
    assert(r && r.success !== false && !r.error, "扫描启动失败: " + JSON.stringify(r));
    await page.waitForFunction((prefix) =>
      (state.bleDevices || []).some((d) => d.name && d.name.startsWith(prefix)),
      BLE_PREFIX, { timeout: 20000 });
    bleDevice = await page.evaluate((prefix) =>
      (state.bleDevices || []).find((d) => d.name && d.name.startsWith(prefix)), BLE_PREFIX);
    assert(bleDevice, "未发现 " + BLE_PREFIX + " 设备");
    await call("ble_scan_stop");
    return `${bleDevice.name} · id=${bleDevice.id} · RSSI=${bleDevice.rssi}`;
  });

  await step("tab2-ble-connect", `BLE tab 连接 ${BLE_PREFIX} 设备`, async () => {
    assert(bleDevice, "上一步未拿到 BLE 设备");
    const r = await call("ble_connect", {
      tabId: tabIds.ble,
      device: { id: bleDevice.id, name: bleDevice.name },
      // 与前端 getBleUuids() 在三个输入框为空时的返回值一致：
      // userSpecified=false，BleManager 会按特征属性自动回退（该 NB 设备不是 Nordic NUS）
      uuids: { service: "", write: "", notify: "" },
    });
    assert(r && r.success !== false && !r.error, "BLE 连接失败: " + JSON.stringify(r));
    await waitConnected(tabIds.ble);
    const d = r.discovery || {};
    assert(d.write && d.write.uuid,
      "连接结果缺少收发通道信息，请确认服务已重启到最新代码（旧版只按第一个可写特征回退）");
    assert(d.notify && d.notify.uuid, "未找到通知特征，收不到设备回传数据");
    return `${bleDevice.name} · 写入 ${d.write.uuid} / 通知 ${d.notify.uuid}`;
  });

  // 真实收发：固件协议 NRRGGBB + CRLF，成功回 ok\r\n。
  // 只断言本地 TX 日志是不够的——写错特征时写入 API 依然返回成功，数据却被模块丢弃。
  await step("tab2-ble-send", "BLE 发送 NRRGGBB 指令 → 设备真实回传 ok", async () => {
    const cmd = "0FF0000"; // 0 号灯设为红色
    await sendText(tabIds.ble, cmd);
    assert(await tabHasTx(tabIds.ble, cmd), "BLE TX 日志缺失");
    const ok = await waitRx(tabIds.ble, "ok");
    assert(ok, "BLE 已写入但设备没有回传 ok：写入特征很可能不是模块的串口透传通道，请用工具栏「特征」核对后再重试");
    return cmd + " → ok";
  });

  // ---------- tab 3 / 4：真实 TCP 服务端 + 客户端 ----------
  await step("tab3-tcp-server", `TCP 服务端 tab 监听 ${TCP_PORT}`, async () => {
    await openTabFor("server");
    const r = await call("tcp_connect", {
      tabId: tabIds.server,
      config: { mode: "server", host: "127.0.0.1", port: TCP_PORT, reconnect: false, reconnectInterval: 1000 },
    });
    assert(r && r.success !== false && !r.error, "TCP 服务端启动失败: " + JSON.stringify(r));
    await waitConnected(tabIds.server);
    assert(await probe(TCP_PORT), "服务端端口未真实监听");
    return `127.0.0.1:${TCP_PORT}`;
  });

  await step("tab4-tcp-client", "TCP 客户端 tab 连接服务端", async () => {
    await openTabFor("client");
    const r = await call("tcp_connect", {
      tabId: tabIds.client,
      config: { mode: "client", host: "127.0.0.1", port: TCP_PORT, reconnect: false, reconnectInterval: 1000 },
    });
    assert(r && r.success !== false && !r.error, "TCP 客户端连接失败: " + JSON.stringify(r));
    await waitConnected(tabIds.client);
    await page.waitForTimeout(400);
    const count = await page.evaluate((id) => getTab(id).tcpStatus.clientCount, tabIds.server);
    return `服务端客户端数=${count}`;
  });

  await step("tcp-server-to-client", "服务端发 text → 客户端真实收到 RX", async () => {
    const text = "HW_S2C_" + stamp;
    await sendText(tabIds.server, text);
    await page.waitForFunction(([id, s]) => {
      const t = getTab(id);
      return t && (t.logEntries || []).some((e) => e.direction === "RX" &&
        String.fromCharCode(...(e.data || [])).includes(s));
    }, [tabIds.client, text], { timeout: 8000 });
    return text;
  });

  await step("tcp-client-to-server", "客户端发 text → 服务端真实收到 RX", async () => {
    const text = "HW_C2S_" + stamp;
    await sendText(tabIds.client, text);
    await page.waitForFunction(([id, s]) => {
      const t = getTab(id);
      return t && (t.logEntries || []).some((e) => e.direction === "RX" &&
        String.fromCharCode(...(e.data || [])).includes(s));
    }, [tabIds.server, text], { timeout: 8000 });
    return text;
  });

  // ---------- 切换验证 ----------
  const connectedMap = () => page.evaluate((ids) => ids.map((id) => {
    const t = getTab(id);
    return { id, connected: !!(t && (t.serialOpen === true ||
      (t.tcpStatus && (t.tcpStatus.listening || t.tcpStatus.connected)))) };
  }), Object.values(tabIds));

  await step("switch-round-1", "轮转切换 4 个 tab：连接状态全部保持", async () => {
    assert(await page.locator("#tab-bar .tab-item").count() === 4, "应恰好 4 个 tab");
    for (const id of Object.values(tabIds)) {
      await page.locator(`#tab-bar .tab-item[data-tab-id="${id}"]`).click();
      await page.waitForTimeout(120);
    }
    const m = await connectedMap();
    assert(m.every((x) => x.connected), "切换后有连接丢失: " + JSON.stringify(m));
    return m.map((x) => x.connected ? "✓" : "✗").join("");
  });

  await step("switch-round-2", "再切一轮：真实端口与句柄仍有效", async () => {
    for (let i = Object.values(tabIds).length - 1; i >= 0; i--) {
      await page.locator(`#tab-bar .tab-item[data-tab-id="${Object.values(tabIds)[i]}"]`).click();
      await page.waitForTimeout(120);
    }
    assert(await probe(TCP_PORT), "TCP 服务端端口在切换后失效");
    const m = await connectedMap();
    assert(m.every((x) => x.connected), "第二轮切换后连接丢失: " + JSON.stringify(m));
    return "端口可连 + 4/4 已连接";
  });

  await step("resend-after-switch", "切换后 4 个 tab 各再发一次，BLE 需设备回传", async () => {
    const sent = [];
    const rxBefore = {};
    for (const [key, id] of Object.entries(tabIds)) {
      await page.locator(`#tab-bar .tab-item[data-tab-id="${id}"]`).click();
      rxBefore[key] = await rxCount(id);
      // BLE 必须发符合固件协议的指令（NRRGGBB），否则只能证明「本机写了字节」而非真的通到设备
      const text = key === "ble" ? "100FF00" : `RESEND_${key}_${stamp}`;
      await sendText(id, text);
      assert(await tabHasTx(id, text), key + " 切换后发送无 TX 日志");
      sent.push(key);
    }
    assert(await waitRxGrow(tabIds.ble, rxBefore.ble), "切换后 BLE 收发失效：设备没有回传数据");
    assert(await tabHasRx(tabIds.client, `RESEND_server_${stamp}`), "切换后服务端→客户端收发失效");
    assert(await tabHasRx(tabIds.server, `RESEND_client_${stamp}`), "切换后客户端→服务端收发失效");
    return sent.join(", ");
  });

  await step("no-page-errors", "全程无 JS 运行时错误", async () => {
    assert(pageErrors.length === 0, "页面报错: " + pageErrors.join(" | "));
    return "0 errors";
  });

  await step("cleanup", "断开连接并删除 4 个测试会话", async () => {
    for (const id of Object.values(tabIds)) {
      try { await call("close_tab", { tabId: id }); } catch { /* ignore */ }
    }
    try { await call("delete_nodes", { nodeIds }); } catch { /* ignore */ }
    await page.waitForTimeout(300);
    assert(!(await probe(TCP_PORT)), "清理后 TCP 端口仍被占用");
    return "4 个 tab 已关闭，测试会话已删除";
  });
}

await main().catch((e) => {
  results.push({ slug: "fatal", label: "执行异常", ok: false, shot: "", error: String(e?.message || e) });
});

// 无论成功失败都尽量清理，避免遗留连接和测试会话
try {
  const cleanup = await browser.newPage();
  await cleanup.goto(URL, { waitUntil: "domcontentloaded" });
  await cleanup.waitForFunction(() => typeof rpc === "function", { timeout: 8000 });
  for (const id of nodeIds) {
    try { await cleanup.evaluate((i) => rpc("close_tab", { tabId: i }), id); } catch { /* ignore */ }
  }
  if (nodeIds.length) {
    try { await cleanup.evaluate((ids) => rpc("delete_nodes", { nodeIds: ids }), nodeIds); } catch { /* ignore */ }
  }
  await cleanup.close();
} catch { /* 清理失败不影响报告 */ }

if (configBackup !== null) {
  try { fs.writeFileSync(CFG_PATH, configBackup, "utf8"); } catch { /* ignore */ }
}

// delete_nodes 是「进回收站」而不是真删，测试会话会一直躺在 ~/.serial_tool/.trash 里。
// 回收站是给用户误删兜底的，不该囤自动化脚本的产婆；这里把本次运行自己产生的条目抹掉。
// 判定条件收紧到「目录里每个文件都以 E2E_HW_ 开头且带本次时间戳」，绝不误删用户内容。
let purgedTrash = 0;
try {
  const trashDir = path.join(path.dirname(CFG_PATH), ".trash");
  if (fs.existsSync(trashDir)) {
    for (const token of fs.readdirSync(trashDir)) {
      const dir = path.join(trashDir, token);
      if (!fs.statSync(dir).isDirectory()) continue;
      let names = [];
      try { names = fs.readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith(".json")); } catch { continue; }
      if (!names.length) continue;
      const allMine = names.every((n) => /E2E_HW_/.test(n) && n.includes(short));
      if (allMine) {
        try { fs.rmSync(dir, { recursive: true, force: true }); purgedTrash += 1; } catch { /* ignore */ }
      }
    }
  }
} catch { /* ignore */ }

fs.writeFileSync(path.join(OUT, "steps.json"), JSON.stringify(results, null, 2));
const pass = results.filter((r) => r.ok).length;
const imgData = (f) => "data:image/png;base64," + fs.readFileSync(path.join(OUT, f)).toString("base64");
const cards = results.map((r, i) => `
  <div class="card ${r.ok ? "ok" : "fail"}">
    <div class="hd"><span class="n">${String(i + 1).padStart(2, "0")}</span>
      <span class="lbl">${r.label}</span><span class="badge">${r.ok ? "PASS" : "FAIL"}</span></div>
    ${r.detail ? `<div class="detail">${r.detail.replace(/</g, "&lt;")}</div>` : ""}
    ${r.error ? `<div class="err">${r.error.replace(/</g, "&lt;")}</div>` : ""}
    ${r.shot ? `<img src="${imgData(r.shot)}" alt="${r.slug}">` : ""}
  </div>`).join("");
fs.writeFileSync(path.join(OUT, "report.html"), `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>4-tab 真实硬件 e2e</title><style>
body{margin:0;padding:28px;background:#f5f7fb;color:#1c2333;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
h1{margin:0 0 6px;font-size:22px}.sub{color:#68738a;margin-bottom:20px}
.kpi{display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap}.kpi div{background:#fff;border:1px solid #dfe4ee;border-radius:10px;padding:12px 20px}
.kpi b{display:block;font-size:24px;color:#3b5db5}
.card{background:#fff;border:1px solid #dfe4ee;border-radius:12px;margin-bottom:18px;overflow:hidden}
.card.fail{border-color:#e2a3a3}.hd{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid #eef1f6}
.n{color:#8a94a8;font-variant-numeric:tabular-nums}.lbl{flex:1;font-weight:600}
.badge{font-size:12px;padding:2px 10px;border-radius:20px;background:#e6f2ea;color:#2a734e}
.fail .badge{background:#fdeaea;color:#b23c3c}.detail{padding:8px 16px;color:#3b5db5;font-family:monospace;font-size:12px;background:#f7f9ff}
.err{padding:10px 16px;color:#b23c3c;background:#fff6f6;font-family:monospace;font-size:12px}
img{display:block;width:100%;height:auto}
</style></head><body><h1>4-tab 真实硬件 · 端到端回归</h1>
<div class="sub">真实串口 *${SERIAL_KEY} · 真实 BLE ${BLE_PREFIX}* · TCP 服务端/客户端 ${TCP_PORT} · 每步截图</div>
<div class="kpi"><div><b>${results.length}</b>总步骤</div><div><b>${pass}</b>通过</div>
<div><b>${results.length - pass}</b>失败</div><div><b>${results.length ? Math.round(pass / results.length * 100) : 0}%</b>通过率</div>
<div><b>4</b>并行 tab</div></div>${cards}</body></html>`);

for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.detail ? "  | " + r.detail : ""}${r.error ? "  | " + r.error : ""}`);
}
console.log(`\nRESULT ${pass}/${results.length}`);
console.log(`REPORT ${path.join(OUT, "report.html")}`);
if (purgedTrash) console.log(`CLEAN  已抹掉本次测试在回收站留下的 ${purgedTrash} 个条目`);
if (configBackup !== null) {
  console.log("NOTE   config.json 已按测试前的快照还原；若服务仍在运行，内存里的连接栏设置还是测试值，重启服务后一致");
}

await browser.close();
process.exit(pass === results.length ? 0 : 1);
