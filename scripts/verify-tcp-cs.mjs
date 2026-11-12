/**
 * TCP 客户端 ↔ 服务端 双端收发 e2e（纯软件，不需要真实硬件）
 *
 * 与 tests/tcp.spec.ts 的区别：那里是「App ↔ 裸 Node socket」，
 * 这里跑的是用户真实用法——**同一个应用里两个 tab**，一个做服务端监听、一个做客户端连接，
 * 数据在两个 tab 之间真实穿越，逐步截图并生成 HTML 报告。
 *
 * 隔离：自起一个实例（独立端口 8770 + 临时数据目录），不碰 ~/.serial_tool 与用户的 8765。
 *
 * 运行：node scripts/verify-tcp-cs.mjs
 * 环境变量：TCP_CS_PORT（默认 8770）、TCP_CS_OUT（默认 /tmp/serial_tcp_cs_e2e）
 */

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.TCP_CS_PORT || 8770);
const OUT = process.env.TCP_CS_OUT || "/tmp/serial_tcp_cs_e2e";
const URL = `http://127.0.0.1:${PORT}/`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "tcp-cs-e2e-"));

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) {
  if (f.endsWith(".png") || f === "steps.json" || f === "report.html") fs.unlinkSync(path.join(OUT, f));
}

const stamp = Date.now();
const short = String(stamp).slice(-6);

// ---------- 独立实例 ----------
function waitHttp(timeout = 25000) {
  const deadline = Date.now() + timeout;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: "127.0.0.1", port: PORT, path: "/" }, (res) => { res.resume(); resolve(); });
      req.on("error", () => (Date.now() > deadline ? reject(new Error("实例未启动")) : setTimeout(tick, 250)));
    };
    tick();
  });
}

const server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    SERIAL_TOOL_PORT: String(PORT),
    SERIAL_TOOL_DATA_DIR: DATA_DIR,
    SERIAL_TOOL_NO_OPEN_BROWSER: "1",
    HTTP_PROXY: "", HTTPS_PROXY: "", http_proxy: "", https_proxy: "",
  },
  stdio: "ignore",
});

const cleanup = () => {
  try { server.kill("SIGKILL"); } catch { /* ignore */ }
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
};
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(130); });

// ---------- 步骤记录 ----------
const results = [];
let idx = 0;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

async function step(slug, label, fn) {
  idx += 1;
  const shot = `${String(idx).padStart(2, "0")}-${slug}.png`;
  try {
    const detail = await fn();
    await page.waitForTimeout(260);
    await page.screenshot({ path: path.join(OUT, shot) });
    results.push({ slug, label, ok: true, shot, detail: detail === undefined ? "" : String(detail).slice(0, 220) });
    console.log(`PASS  ${label}${detail ? "  | " + detail : ""}`);
  } catch (e) {
    try { await page.screenshot({ path: path.join(OUT, shot) }); } catch { /* ignore */ }
    results.push({ slug, label, ok: false, shot, error: String(e?.message || e) });
    console.log(`FAIL  ${label}  | ${e?.message || e}`);
  }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

// ---------- 页面工具 ----------
const rpc = (method, params) => page.evaluate(([m, p]) => rpc(m, p), [method, params || {}]);
const tabState = (tabId) => page.evaluate((id) => {
  const t = getTab(id);
  if (!t) return null;
  // 必须用 TextDecoder 解码：String.fromCharCode 会把 UTF-8 多字节字符（如 →）拆成乱码
  const text = (dir) => (t.logEntries || []).filter(e => e.direction === dir)
    .map(e => new TextDecoder().decode(new Uint8Array(e.data || []))).join("");
  return {
    serialOpen: !!t.serialOpen,
    tcp: t.tcpStatus || {},
    tx: text("TX"), rx: text("RX"),
    logCount: (t.logEntries || []).length,
  };
}, tabId);

async function openTcpTab(name, mode, port) {
  const created = await rpc("new_session", { name });
  const id = created?.node?.id;
  assert(id, "创建会话失败: " + name);
  await page.evaluate((nid) => openTab(findNode(nid)), id);
  await page.waitForFunction((nid) => !!getTab(nid), id, { timeout: 8000 });
  await rpc("update_config", { tabId: id, connectionType: "tcp", tcpMode: mode, localEcho: true });
  await rpc("tcp_connect", {
    tabId: id,
    config: { mode, host: "127.0.0.1", port, reconnect: false, reconnectInterval: 1000 },
  });
  return id;
}

async function waitListening(tabId) {
  await page.waitForFunction((id) => {
    const t = getTab(id);
    return !!(t && t.tcpStatus && t.tcpStatus.listening);
  }, tabId, { timeout: 10000 });
}
async function waitConnected(tabId) {
  await page.waitForFunction((id) => {
    const t = getTab(id);
    return !!(t && t.tcpStatus && t.tcpStatus.connected);
  }, tabId, { timeout: 10000 });
}
async function activate(tabId) {
  await page.locator(`#tab-bar .tab-item[data-tab-id="${tabId}"]`).click();
  await page.waitForTimeout(200);
}
async function sendText(tabId, text) {
  await activate(tabId);
  const r = await rpc("send_data", { tabId, text, mode: "ascii", appendNewline: false, localEcho: true });
  assert(r && r.success !== false && !r.error, "发送失败: " + JSON.stringify(r));
  return r;
}
/** 轮询等待某 tab 的 RX 文本包含目标串（跨 tab 真实到达，不是本地回显） */
async function waitRx(tabId, text, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const s = await tabState(tabId);
    if (s && s.rx.includes(text)) return true;
    await page.waitForTimeout(120);
  }
  return false;
}

let serverTab = null, clientTab = null;

try {
  await waitHttp();
  await step("boot", "启动独立实例并加载页面", async () => {
    await page.goto(URL, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof rpc === "function" && Array.isArray(state.tree), { timeout: 15000 });
    return `${URL} · 数据目录 ${path.basename(DATA_DIR)}`;
  });

  await step("create-tabs", "创建 TCP 服务端 / 客户端两个会话并各自打开 tab", async () => {
    // 端口由 Node 侧探测（页面里没有 net 模块）
    const netMod = await import("node:net");
    const port = await new Promise((resolve, reject) => {
      const s = netMod.createServer();
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
    serverTab = await openTcpTab(`E2E_TCPSRV_${short}`, "server", port);
    clientTab = await openTcpTab(`E2E_TCPCLI_${short}`, "client", port);
    globalThis.__listenPort = port;
    return `监听 127.0.0.1:${port}`;
  });

  await step("connected", "服务端监听 + 客户端连上（服务端显示 1 个客户端）", async () => {
    await waitListening(serverTab);
    await waitConnected(clientTab);
    await page.waitForFunction((id) => {
      const t = getTab(id);
      return !!(t && t.tcpStatus && t.tcpStatus.clientCount >= 1);
    }, serverTab, { timeout: 8000 });
    const st = await tabState(serverTab);
    const ct = await tabState(clientTab);
    assert(st.tcp.listening && st.tcp.clientCount === 1, "服务端未显示 1 个客户端: " + JSON.stringify(st.tcp));
    assert(ct.tcp.connected, "客户端未连接: " + JSON.stringify(ct.tcp));
    return `服务端 clientCount=${st.tcp.clientCount} · 客户端 connected=${ct.tcp.connected}`;
  });

  await step("srv-to-cli", "服务端 tab 发数据 → 客户端 tab 真实收到 RX", async () => {
    const msg = `SRV→CLI_${short}`;
    await sendText(serverTab, msg);
    const got = await waitRx(clientTab, msg);
    const st = await tabState(serverTab);
    assert(st.tx.includes(msg), "服务端 TX 日志缺失");
    assert(got, `客户端没有收到 ${msg}，实际 RX：「${(await tabState(clientTab)).rx.slice(-80)}」`);
    return `${msg} · 客户端 RX 命中`;
  });

  await step("cli-to-srv", "客户端 tab 发数据 → 服务端 tab 真实收到 RX", async () => {
    const msg = `CLI→SRV_${short}`;
    await sendText(clientTab, msg);
    const got = await waitRx(serverTab, msg);
    const ct = await tabState(clientTab);
    assert(ct.tx.includes(msg), "客户端 TX 日志缺失");
    assert(got, `服务端没有收到 ${msg}，实际 RX：「${(await tabState(serverTab)).rx.slice(-80)}」`);
    return `${msg} · 服务端 RX 命中`;
  });

  await step("background-tab-rx", "后台 tab 收数据：日志与绿灯闪烁都要生效", async () => {
    // 让服务端变成后台 tab（激活客户端），再从客户端发数据
    await activate(clientTab);
    const msg = `BG_${short}`;
    await rpc("send_data", { tabId: clientTab, text: msg, mode: "ascii", appendNewline: false, localEcho: true });
    const got = await waitRx(serverTab, msg);
    assert(got, "后台的服务端 tab 没有记录 RX");
    const flashed = await page.evaluate((id) =>
      !!document.querySelector(`#session-tree .tree-row[data-id="${id}"] .tree-badge.tree-live.rx-flash`), serverTab);
    assert(flashed, "后台 tab 收到数据时，会话树绿灯没有闪烁（rx-flash 缺失）");
    return `${msg} · 后台 RX + 树绿点闪烁`;
  });

  await step("binary-bytes", "HEX 模式发字节：0x00/0xFF 等非文本字节不被截断", async () => {
    await activate(clientTab);
    const hex = "00 FF 10 7F 41";
    const r = await rpc("send_data", { tabId: clientTab, text: hex, mode: "hex", appendNewline: false, localEcho: true });
    assert(r && r.success !== false && !r.error, "HEX 发送失败: " + JSON.stringify(r));
    const ok = await page.waitForFunction((id) => {
      const t = getTab(id);
      return (t.logEntries || []).some((e) => e.direction === "RX" &&
        e.data.length === 5 && e.data[0] === 0x00 && e.data[1] === 0xff && e.data[4] === 0x41);
    }, serverTab, { timeout: 8000 }).then(() => true).catch(() => false);
    assert(ok, "服务端没有按原样收到 5 个字节（00 FF 10 7F 41）");
    return "00 FF 10 7F 41 → 5 字节原样到达";
  });

  await step("burst", "连续 20 条快速发送：全部按序到达，不丢包", async () => {
    await activate(clientTab);
    const total = 20;
    for (let i = 0; i < total; i++) {
      await rpc("send_data", { tabId: clientTab, text: `B${i};`, mode: "ascii", appendNewline: false, localEcho: true });
    }
    const ok = await page.waitForFunction((id, n) => {
      const t = getTab(id);
      const rx = (t.logEntries || []).filter(e => e.direction === "RX")
        .map(e => String.fromCharCode(...(e.data || []))).join("");
      for (let i = 0; i < n; i++) if (!rx.includes(`B${i};`)) return false;
      return true;
    }, serverTab, total, { timeout: 12000 }).then(() => true).catch(() => false);
    assert(ok, `20 条里仍有未到达的（实际 RX 尾部：${(await tabState(serverTab)).rx.slice(-100)}）`);
    return `${total}/20 全部到达`;
  });

  await step("ui-state", "界面状态与后端一致：连接栏文案、树绿点、客户端计数", async () => {
    await activate(serverTab);
    const ui = await page.evaluate(([srv, cli]) => ({
      status: document.getElementById("conn-status")?.textContent?.trim() || "",
      tcpStatus: document.getElementById("tcp-status")?.textContent?.trim() || "",
      srvDot: !!document.querySelector(`#session-tree .tree-row[data-id="${srv}"] .tree-badge.tree-live`),
      cliDot: !!document.querySelector(`#session-tree .tree-row[data-id="${cli}"] .tree-badge.tree-live`),
      tabDots: document.querySelectorAll("#tab-bar .tab-dot").length,
    }), [serverTab, clientTab]);
    assert(ui.status.includes("监听中"), "连接栏未显示监听中: " + ui.status);
    assert(ui.tcpStatus.includes("1 个客户端"), "TCP 状态未显示客户端数: " + ui.tcpStatus);
    assert(ui.srvDot && ui.cliDot, "会话树应有两条绿点");
    assert(ui.tabDots === 2, "页签应有 2 个绿点，实际 " + ui.tabDots);
    return `${ui.status} · ${ui.tcpStatus} · 树 2 点 · 页签 2 点`;
  });

  await step("client-disconnect", "客户端断开 → 服务端客户端数归零、客户端状态复位", async () => {
    await rpc("tcp_disconnect", { tabId: clientTab });
    const ok = await page.waitForFunction((id) => {
      const t = getTab(id);
      return !!(t && t.tcpStatus && !t.tcpStatus.connected && t.tcpStatus.clientCount === 0);
    }, serverTab, { timeout: 8000 }).then(() => true).catch(() => false);
    assert(ok, "服务端没有感知到客户端断开: " + JSON.stringify((await tabState(serverTab)).tcp));
    const ct = await tabState(clientTab);
    assert(!ct.tcp.connected, "客户端仍显示已连接");
    return "服务端 clientCount=0 · 客户端已断开";
  });

  await step("no-page-errors", "全程无 JS 运行时错误", async () => {
    assert(pageErrors.length === 0, "页面报错: " + pageErrors.join(" | "));
    return "0 errors";
  });

  await step("cleanup", "断开连接并删除两个测试会话", async () => {
    for (const id of [serverTab, clientTab].filter(Boolean)) {
      try { await rpc("tcp_disconnect", { tabId: id }); } catch { /* ignore */ }
      try { await rpc("close_tab", { tabId: id }); } catch { /* ignore */ }
    }
    try { await rpc("delete_nodes", { nodeIds: [serverTab, clientTab].filter(Boolean) }); } catch { /* ignore */ }
    return "2 个 tab 已关闭，会话已删除";
  });
} catch (e) {
  results.push({ slug: "fatal", label: "执行异常", ok: false, shot: "", error: String(e?.message || e) });
  console.log("FATAL", e?.message || e);
}

// ---------- 报告 ----------
fs.writeFileSync(path.join(OUT, "steps.json"), JSON.stringify(results, null, 2));
const pass = results.filter((r) => r.ok).length;
const img = (f) => "data:image/png;base64," + fs.readFileSync(path.join(OUT, f)).toString("base64");
const cards = results.map((r, i) => `
  <div class="card ${r.ok ? "ok" : "fail"}">
    <div class="hd"><span class="n">${String(i + 1).padStart(2, "0")}</span>
      <span class="lbl">${r.label}</span><span class="badge">${r.ok ? "PASS" : "FAIL"}</span></div>
    ${r.detail ? `<div class="detail">${r.detail.replace(/</g, "&lt;")}</div>` : ""}
    ${r.error ? `<div class="err">${r.error.replace(/</g, "&lt;")}</div>` : ""}
    ${r.shot ? `<img src="${img(r.shot)}" alt="${r.slug}">` : ""}
  </div>`).join("");

fs.writeFileSync(path.join(OUT, "report.html"), `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>TCP 双端收发 e2e</title><style>
body{margin:0;padding:28px;background:#f5f7fb;color:#1c2333;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
h1{margin:0 0 6px;font-size:22px}.sub{color:#68738a;margin-bottom:20px}
.kpi{display:flex;gap:12px;margin-bottom:22px;flex-wrap:wrap}.kpi div{background:#fff;border:1px solid #dfe4ee;border-radius:10px;padding:12px 20px}
.kpi b{display:block;font-size:24px;color:#3b5db5}
.card{background:#fff;border:1px solid #dfe4ee;border-radius:12px;margin-bottom:18px;overflow:hidden}
.card.fail{border-color:#e2a3a3}.hd{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid #eef1f6}
.n{color:#8a94a8}.lbl{flex:1;font-weight:600}.badge{font-size:12px;padding:2px 10px;border-radius:20px;background:#e6f2ea;color:#2a734e}
.fail .badge{background:#fdeaea;color:#b23c3c}
.detail{padding:8px 16px;color:#3b5db5;font-family:monospace;font-size:12px;background:#f7f9ff}
.err{padding:10px 16px;color:#b23c3c;background:#fff6f6;font-family:monospace;font-size:12px}
img{display:block;width:100%;height:auto}
</style></head><body>
<h1>TCP 客户端 ↔ 服务端 双端收发</h1>
<div class="sub">同一应用内两个 tab 真实互发 · 独立实例 127.0.0.1:${PORT} · 临时数据目录 · 每步截图</div>
<div class="kpi"><div><b>${results.length}</b>总步骤</div><div><b>${pass}</b>通过</div>
<div><b>${results.length - pass}</b>失败</div><div><b>${results.length ? Math.round(pass / results.length * 100) : 0}%</b>通过率</div></div>
${cards}</body></html>`);

console.log(`\nRESULT ${pass}/${results.length}`);
console.log(`REPORT ${path.join(OUT, "report.html")}`);

await browser.close();
cleanup();
process.exit(pass === results.length ? 0 : 1);
