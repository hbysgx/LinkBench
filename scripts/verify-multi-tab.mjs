/**
 * 多会话 tabs 后端集成验证（真实 WebSocket RPC，不依赖浏览器）
 *
 * 用法：
 *   SERIAL_TOOL_NO_BLE=1 SERIAL_TOOL_PORT=8766 SERIAL_TOOL_NO_OPEN_BROWSER=1 \
 *     node --import tsx src/index.ts &
 *   node scripts/verify-multi-tab.mjs
 *
 * 验证目标：
 *  - open_tab / close_tab / set_active_tab 协议可用
 *  - 两个 tab 能同时各自建立 TCP server 连接（真实端口连通性）
 *  - 切换 tab 不会关闭任何连接
 *  - close_tab 只关闭目标 tab 的连接
 *  - 所有会话级广播都带 tabId，且 update_config 不会把 tabId 混进配置
 */

import WebSocket from "ws";
import net from "net";

const PORT = Number(process.env.TEST_PORT || 8766);
const PORT_A = 18811;
const PORT_B = 18812;

let seq = 0;
let initialState = null;
let events = [];
const pending = new Map();
const results = [];

const ws = new WebSocket(`ws://localhost:${PORT}/ws`);

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

function rpc(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(`timeout: ${method}`)); }
    }, 6000);
  });
}

ws.on("message", (buf) => {
  const msg = JSON.parse(buf.toString());
  if (msg.id !== undefined) {
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
    }
  } else {
    events.push(msg);
    if (msg.type === "initial_state") initialState = msg;
  }
});

function check(name, ok, extra = "") {
  results.push({ name, ok: !!ok, extra: extra ? String(extra).slice(0, 220) : "" });
}

/** 端口能否连上 = 该 tab 的 TCP server 是否仍在监听 */
function probe(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port }, () => { s.destroy(); resolve(true); });
    s.on("error", () => resolve(false));
    s.setTimeout(900, () => { s.destroy(); resolve(false); });
  });
}

function flatten(tree) {
  const out = [];
  const walk = (nodes) => {
    for (const n of nodes || []) {
      out.push(n);
      if (n.children) walk(n.children);
    }
  };
  walk(tree);
  return out;
}

const tcpCfg = (port) => ({
  mode: "server", host: "127.0.0.1", port,
  reconnect: false, reconnectInterval: 1000,
});

async function main() {
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  await wait(350);

  check("收到 initial_state", !!initialState);

  let sessions = flatten((await rpc("get_tree")).tree).filter((n) => n.kind === "session");
  const created = [];
  while (sessions.length < 2) {
    const r = await rpc("new_session", { name: `E2E_TABS_${Date.now()}_${sessions.length}` });
    if (r && r.node) created.push(r.node.id);
    sessions = flatten((await rpc("get_tree")).tree).filter((n) => n.kind === "session");
  }
  const A = sessions[0];
  const B = sessions[1];
  check("找到两个会话节点", !!A && !!B, `${A?.name} / ${B?.name}`);

  const rA = await rpc("open_tab", { tabId: A.id, nodeId: A.id });
  const rB = await rpc("open_tab", { tabId: B.id, nodeId: B.id });
  check("open_tab A 返回平铺字段", rA && !rA.error && Array.isArray(rA.logEntries) &&
    !!rA.config && Array.isArray(rA.presets) && typeof rA.transport === "string", JSON.stringify(rA?.error || ""));
  check("open_tab B 返回平铺字段", rB && !rB.error && Array.isArray(rB.logEntries) &&
    !!rB.config && Array.isArray(rB.presets) && typeof rB.transport === "string", JSON.stringify(rB?.error || ""));
  check("open_tab 幂等（重复打开不报错）", !!(await rpc("open_tab", { tabId: A.id, nodeId: A.id }))?.config);

  // --- 核心：两个 tab 各自建立独立 TCP server 连接 ---
  const cA = await rpc("tcp_connect", { tabId: A.id, config: tcpCfg(PORT_A) });
  const cB = await rpc("tcp_connect", { tabId: B.id, config: tcpCfg(PORT_B) });
  check("tab A 建立 TCP server", cA && cA.success !== false && !cA.error, JSON.stringify(cA || ""));
  check("tab B 建立 TCP server", cB && cB.success !== false && !cB.error, JSON.stringify(cB || ""));
  await wait(450);
  check("A 端口真实可连", await probe(PORT_A));
  check("B 端口真实可连", await probe(PORT_B));

  // --- 核心：切 tab 不断连 ---
  await rpc("set_active_tab", { tabId: B.id });
  await rpc("set_active_tab", { tabId: A.id });
  await rpc("set_active_tab", { tabId: B.id });
  await wait(300);
  check("切换 tab 后 A 仍监听", await probe(PORT_A));
  check("切换 tab 后 B 仍监听", await probe(PORT_B));
  check("get_state 在切 tab 后可用", !!(await rpc("get_state"))?.tree);

  // --- 广播协议 ---
  const SESSION_EVENTS = ["log_entry", "logs_cleared", "config_updated", "presets_updated",
    "session_loaded", "serial_opened", "serial_closed", "serial_error", "tcp_status", "tab_closed"];
  const sessionEvents = events.filter((e) => SESSION_EVENTS.includes(e.type));
  check("会话级广播全部带 tabId", sessionEvents.every((e) => !!e.tabId),
    `共 ${sessionEvents.length} 条，缺失 ${sessionEvents.filter((e) => !e.tabId).length} 条`);
  check("serial_opened 归属正确 tab", sessionEvents.filter((e) => e.type === "serial_opened")
    .every((e) => e.tabId === A.id || e.tabId === B.id));

  events = [];
  await rpc("update_config", { tabId: A.id, baudRate: 115200 });
  await wait(180);
  const cu = events.find((e) => e.type === "config_updated");
  check("config_updated 带 tabId=A", !!cu && cu.tabId === A.id);
  check("tabId 未混入 config", !!cu && cu.config && cu.config.tabId === undefined);
  check("config 修改生效", !!cu && cu.config.baudRate === 115200);

  events = [];
  await rpc("clear_logs", { tabId: A.id });
  await wait(150);
  check("logs_cleared 带 tabId=A", events.some((e) => e.type === "logs_cleared" && e.tabId === A.id));

  const sd = await rpc("send_data", { tabId: A.id, text: "AT", mode: "ascii", appendNewline: true });
  check("send_data 有明确结果不崩溃", !!sd && typeof sd === "object", JSON.stringify(sd || ""));
  const ex = await rpc("export_logs", { tabId: A.id });
  check("export_logs 按 tab 返回", !!ex && Array.isArray(ex.entries));

  // --- 核心：close_tab 只关目标 tab ---
  events = [];
  const closed = await rpc("close_tab", { tabId: A.id });
  await wait(500);
  check("close_tab 成功", !!closed && closed.success === true, JSON.stringify(closed || ""));
  check("close_tab 后 A 端口已释放", !(await probe(PORT_A)));
  check("close_tab 后 B 仍监听", await probe(PORT_B));
  check("close_tab 不广播 tab_closed（避免前端双触发）", !events.some((e) => e.type === "tab_closed"));

  // --- 清理 ---
  await rpc("close_tab", { tabId: B.id });
  for (const id of created) {
    try { await rpc("delete_nodes", { nodeIds: [id] }); } catch { /* 忽略清理失败 */ }
  }
}

main()
  .catch((e) => check("执行异常", false, e?.message || String(e)))
  .finally(() => {
    const pass = results.filter((r) => r.ok).length;
    for (const r of results) {
      console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.extra ? "  | " + r.extra : ""}`);
    }
    console.log(`\nRESULT ${pass}/${results.length}`);
    ws.close();
    process.exit(pass === results.length ? 0 : 1);
  });
